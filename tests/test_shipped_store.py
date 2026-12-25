"""The shipped store must match the records shipped beside it: a judge's clean clone gives the same answers."""

import itertools
import re
from pathlib import Path

import pytest
import relate

from ledger import cli, publish, reports

DATA = Path(__file__).resolve().parent.parent / "data"
STORE = DATA / "ledger.rl"


@pytest.mark.skipif(not STORE.exists(), reason="no shipped store in this checkout")
def test_shipped_store_matches_shipped_records(tmp_path):
    records = sorted(p.parent.name for p in (DATA / "records").rglob("record.json"))
    # Private halves are shipped only for finished matches on fresh-world tests, and each must match the
    # fingerprint its public record carries.
    checked = publish.verify(DATA / "records")
    assert checked["problems"] == [] and checked["records"] == len(records)
    with relate.connect(str(STORE), read_only=True) as conn:
        runs = sorted(r["id"] for r in conn.execute("MATCH (r:Run) RETURN r.run_id AS id"))
    assert runs == records, "data/ledger.rl is stale: rebuild it with `ledger build` (see README)"
    # the graph says of each record whether its answer key is published beside it: exactly the ones that are
    with relate.connect(str(STORE), read_only=True) as conn:
        keyed = sorted(r["id"] for r in conn.execute("MATCH (r:Run) WHERE r.answer_key RETURN r.run_id AS id"))
    on_file = sorted(p.parent.name for p in (DATA / "records").rglob("operator.json"))
    assert keyed == on_file and len(keyed) == checked["private_halves"], "data/ledger.rl is stale (answer keys)"

    rebuilt = str(tmp_path / "rebuilt.rl")
    cli.main(
        [
            "--store",
            rebuilt,
            "build",
            "--records",
            str(DATA / "records"),
            "--validations",
            str(DATA / "validations"),
            "--scores",
            str(DATA / "epoch"),
        ]
    )
    count = "MATCH (n) RETURN labels(n)[0] AS kind, count(*) AS n ORDER BY kind"
    assert cli.rows(rebuilt, count) == cli.rows(str(STORE), count)


@pytest.mark.skipif(not STORE.exists(), reason="no shipped store in this checkout")
def test_the_graph_is_as_large_as_the_documents_say():
    """The README and the submission text count the kinds of node and of relationship in the shipped store. A
    judge will count them too, so the sentence is held to the store."""
    kinds = len(cli.rows(str(STORE), "MATCH (n) UNWIND labels(n) AS kind RETURN DISTINCT kind"))
    links = len(cli.rows(str(STORE), "MATCH ()-[r]->() RETURN DISTINCT type(r) AS kind"))
    said = f"{kinds} kinds of node and {links} kinds of relationship in the shipped store"
    root = DATA.parent
    for name in ("README.md", "docs/DEVPOST.md"):
        text = " ".join((root / name).read_text(encoding="utf-8").split())
        assert said in text, f"{name} no longer says what the store holds: {said}"


@pytest.mark.skipif(not STORE.exists(), reason="no shipped store in this checkout")
def test_a_split_two_equal_models_would_usually_produce_names_nobody_ahead(capsys):
    """20 scenarios to 19 is not a lead (a review on 2026-11-27 found it called one). At the README's date the
    two demo models stood at 20-19 on inventory transfer and 19-22 on access review: neither is "ahead"."""
    assert cli.sign_test_p(20, 19) >= cli.LEVEL_P and cli.sign_test_p(19, 22) >= cli.LEVEL_P
    assert cli.CLEAR_P <= cli.sign_test_p(11, 5) < cli.LEVEL_P  # a lead that could still be chance: a lean
    assert cli.sign_test_p(37, 6) < cli.CLEAR_P  # settled
    a, b = "anthropic:claude-haiku-5-5", "openrouter:deepseek/deepseek-v4.1-flash-1017"
    until = cli.parse_until("2026-11-26T05:00")
    for task, split in (("inventory-transfer", (20, 19)), ("access-review", (19, 22))):
        v = cli.verdict(str(STORE), task, a, b, profile="personal", until=until)
        assert (v["wins"][a], v["wins"][b]) == split
        assert v["verdict"] == "no real difference shown" and v["better"] is None
        assert "ahead" not in v["headline"] and "neither is ahead" in " ".join(v["notes"])
    assert cli.verdict(str(STORE), "refund-queue", a, b, profile="personal", until=until)["verdict"] == "better"
    # the README goes on to where the two stood on Dec 23
    later = cli.parse_until("2026-12-23")
    access = cli.verdict(str(STORE), "access-review", a, b, profile="personal", until=later)
    assert (access["wins"][a], access["wins"][b], access["verdict"]) == (20, 24, "no real difference shown")
    stock = cli.verdict(str(STORE), "inventory-transfer", a, b, profile="personal", until=later)
    assert (stock["wins"][a], stock["wins"][b], stock["ties"], stock["verdict"]) == (34, 25, 3, "leaning")
    assert f"{stock['p_value']:.0%}" == "30%" and f"{cli.sign_test_p(11, 5):.0%}" == "21%"
    cli.print_verdict(stock)
    split = "34 to 25: a split at least that uneven happens by chance 30% of the time between equal models"
    assert f"Head to head: Leaning {a}, not settled ({split})\n" in capsys.readouterr().out
    # the printed verdict says which conditions it was played under, before any count
    cli.print_verdict(cli.verdict(str(STORE), "inventory-transfer", a, b, profile="personal", until=until))
    shown = capsys.readouterr().out
    assert "Played under: standard difficulty, budget scoring, low effort, a $0.12 limit per attempt" in shown
    assert "Head to head: No real difference shown" in shown


@pytest.mark.skipif(not STORE.exists(), reason="no shipped store in this checkout")
def test_the_store_can_be_asked_directly_and_a_question_says_what_it_needs(capsys):
    store = str(STORE)
    # any read-only statement, from the command line
    assert cli.main(["cypher", "MATCH (r:Run) RETURN count(r) AS records", "--store", store, "--json"]) == 0
    assert '"records"' in capsys.readouterr().out
    assert cli.main(["cypher", "CREATE (x:Nope)", "--store", store]) == 1  # opened read-only: nothing is written
    assert "read-only" in capsys.readouterr().err.lower()
    assert (
        cli.main(["cypher", "MATCH (", "--store", store]) == 1
    )  # a statement the engine cannot read: said, no traceback
    capsys.readouterr()
    # a named question that needs a pair says so and prints the line to run, instead of failing inside the engine
    assert cli.main(["ask", "head_to_head", "--store", store]) == 2
    said = capsys.readouterr().err
    assert "`head_to_head` needs a, b" in said and "--param a=" in said
    pair = ["--param", "a=haiku 5.5", "--param", "b=deepseek-v4.1"]
    assert cli.main(["ask", "head_to_head", *pair, "--store", store]) == 0
    assert "claude-haiku-5-5" in capsys.readouterr().out  # a model may be given by part of its name
    for name in sorted(cli.questions.ALL):
        if name not in cli.STEP_QUESTIONS:
            assert cli.main(["ask", name, "--store", store]) in (0, 2), name  # an answer, or what it needs
    capsys.readouterr()
    # a slip in a task or a model is said as that, never as "these two never met"
    for wrong in (
        ["refund-que", "--a", "haiku 5.5", "--b", "deepseek-v4.1"],
        ["refund-queue", "--a", "haiku 9", "--b", "deepseek-v4.1"],
    ):
        with pytest.raises(SystemExit):
            cli.main(["verdict", *wrong, "--store", store])
        assert "never met" not in capsys.readouterr().err


@pytest.mark.skipif(not STORE.exists(), reason="no shipped store in this checkout")
def test_recommend_runs_on_the_shipped_store():
    rec = cli.recommend(str(STORE), None, budget=0.05, suite="small-tier")
    said = {"pick", "leaning", "no real difference shown", "not enough evidence", cli.ONLY_ONE}
    assert rec["models"] and rec["verdict"] in said | {"the ranking and the head to head disagree"}
    # what it answers on each workflow, from a small budget up: a winner is named on one of the four
    haiku, luna = "anthropic:claude-haiku-5-5", "openai:gpt-6-luna"
    for task, budget, want in (
        ("refund-queue", 0.004, (cli.ONLY_ONE, None, luna)),
        ("refund-queue", 0.006, ("no real difference shown", None, None)),
        ("refund-queue", 0.02, ("no real difference shown", None, None)),
        ("refund-queue", 0.1, ("not enough evidence", None, None)),
        ("access-review", 0.004, ("not enough evidence", None, None)),
        ("access-review", 0.02, ("no real difference shown", None, None)),
        ("incident-triage", 0.0025, (cli.ONLY_ONE, None, luna)),
        ("incident-triage", 0.02, ("pick", haiku, None)),
        ("inventory-transfer", 0.006, ("leaning", haiku, None)),
        ("inventory-transfer", 0.02, ("leaning", haiku, None)),
        ("inventory-transfer", 0.035, ("not enough evidence", None, None)),
        ("inventory-transfer", 0.1, ("not enough evidence", None, None)),
    ):
        got = cli.recommend(str(STORE), task, budget=budget)
        assert (got["verdict"], got["pick"], got.get("only")) == want, (task, budget)


@pytest.mark.skipif(not STORE.exists(), reason="no shipped store in this checkout")
def test_every_headline_on_record_says_a_lead_only_as_far_as_its_chance_allows():
    """Every pair that has met, at a loose and a strict tolerance: a lead that is not settled is said with its own
    chance, and from an even chance up nobody is said to be ahead."""
    met = cli.rows(str(STORE), "MATCH (t:Test) RETURN t.id AS t ORDER BY t")
    models = [r["m"] for r in cli.rows(str(STORE), "MATCH (m:Model) RETURN m.name AS m ORDER BY m")]
    seen = {"leaning": 0, "no real difference shown": 0, "better": 0}
    said = 0
    for task in [r["t"] for r in met]:
        for a, b in itertools.combinations([m for m in models if not m.startswith("epoch:")], 2):
            if cli.verdict(str(STORE), task, a, b)["verdict"] not in seen:
                continue  # never met, or too few scenarios: no lead is said
            for profile in ("personal", "enterprise"):
                v = cli.verdict(str(STORE), task, a, b, profile=profile)
                line, chance = v["headline"], reports.lean_chance(v["p_value"])
                seen[v["verdict"]] += 1
                where = (task, a, b, profile, line)
                if v["verdict"] == "leaning":
                    # (one model not fit and the other still open: the sentence is about fitness alone)
                    assert cli.CLEAR_P <= v["p_value"] < cli.LEVEL_P and "did it better" not in line, where
                    said += f"not settled: {chance}." in line
                    assert (f"not settled: {chance}." in line) == ("ahead" in line), where
                else:
                    assert "ahead" not in line and "by chance" not in line, where
                if v["verdict"] == "no real difference shown":
                    assert v["better"] is None and "did it better" not in line, where
    assert all(seen.values()) and said, (seen, said)


def test_what_every_chance_leaves_out_is_said_alike_in_the_readme_and_on_the_page():
    said = (
        "Each chance is worked out as if the number of scenarios had been fixed beforehand. In fact, scenarios were "
        "added over time, and many pairs were compared, so a result near the 5% line is less certain than its figure "
        "suggests."
    )
    root = DATA.parent
    readme = (root / "README.md").read_text(encoding="utf-8")
    assert said in [" ".join(p.split()) for p in readme.split("\n\n")]  # a paragraph of its own
    page = (root / "site" / "app.js").read_text(encoding="utf-8")
    assert said in "".join(re.findall(r"'([^'\n]*)'", page.split("const CHANCE_NOTE =")[1].split(";")[0]))
