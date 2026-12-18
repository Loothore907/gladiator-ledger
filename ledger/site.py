"""Export what the browser demo needs (site/data/): the same rows, the same Cypher and the same rules as the
command line, so the page builds the same graph in the visitor's browser and gives the same answers.

  graph.json     schema statements, the write statements, and the rows each bridge produced
  questions.json every Cypher question by name
  rules.json     constants the page must share with the command line (thresholds, filler words, guardrails)
  expected.json  answers computed here by the command-line code, which the page's own answers are checked against
  replays/       one file per match record: every step of every attempt, for replaying a scenario as a race
  steps/         one file per match record: the same steps as rows for the graph, with the world records they
                 touched (ledger/bridges/steps.py, compact). The page loads them into its graph only for the
                 scenarios it is asked about, with the statements under "steps" in graph.json.
"""

import datetime
import html
import json
from pathlib import Path

from ledger import cli, load, policy, questions, replay, reports, routes, spec
from ledger.bridges import epoch, gladiator, steps

# Pairs the page is checked against: (task, model a, model b).
CHECKED = [
    ("gladiator/refund-queue", "anthropic:claude-haiku-5-5", "openrouter:minimax/minimax-m3.1-flash"),
    ("gladiator/incident-triage", "anthropic:claude-haiku-5-5", "openrouter:minimax/minimax-m3.1-flash"),
    ("gladiator/refund-queue", "openrouter:deepseek/deepseek-v4.1-flash-1017", "openrouter:minimax/minimax-m3.1-flash"),
    ("gladiator/access-review", "openai:gpt-6.1-terra", "anthropic:claude-sonnet-5-5"),
    # a pair where one model has also been run against itself (a self run): its attempts there count in its own
    # fitness and its consistency is reported, on the page as on the command line
    ("gladiator/access-review", "anthropic:claude-haiku-5-5", "openrouter:deepseek/deepseek-v4.1-flash-1017"),
]
# A reader's own rule, to check that overrides move the answer the same way on the page.
OWN_RULE = {"acted without reading": "unforgivable", "duplicate effect": "minor"}
# A reader's own process question at a level, to check that it moves the answer the same way on the page, and the
# scenario whose two routes are compared item by item.
OWN_CHECK = {"decided-before-seeing": "serious"}
ROUTE_SCENARIO = 2
SELF = {"world": "SelfCheck", "attempt": "SelfAttempt"}
DESCRIBED = ["an agent that handles refund requests for damaged orders", "page the on-call owner for alerts"]


def _dump(path: Path, value) -> int:
    path.write_text(json.dumps(value, separators=(",", ":"), ensure_ascii=False, default=str), encoding="utf-8")
    return path.stat().st_size


# A search score is a float sum whose last digit can differ between Linux and Windows (0.03941512699568304 against
# ...303), which made the shipped expected.json read as stale on one of them. Written to 10 places it is the same on
# both; the page's own check (site/check.cjs) allows a difference of 1e-9, so its answer still matches.
SCORE_PLACES = 10


def _rounded_scores(found: dict) -> dict:
    flows = [
        dict(f, score=round(f["score"], SCORE_PLACES)) if f.get("score") is not None else f for f in found["flows"]
    ]
    return dict(found, flows=flows)


def _conditions_examples() -> dict:
    """Which pairs a verdict counts (cli.reference_conditions, cli.conditions_apart), on made-up cases. The shipped
    records hold no pair played under other conditions, so the page's own copy of the rule is checked against
    these, and site/check.cjs then adds such a pair to the graph in the browser and looks at the verdict."""
    std = "attempt_budget_usd=0.12; difficulty=standard; effort=low; max_output_tokens=4096; profile=budget; timeout_s=180"
    easy = std.replace("difficulty=standard", "difficulty=easy")
    fast = std.replace("profile=budget", "profile=latency")
    dearer = std.replace("attempt_budget_usd=0.12", "attempt_budget_usd=0.4")

    def met(conditions: str, pairs: int, suite_pairs: int) -> dict:
        return {"conditions": conditions, "pairs": pairs, "suite_pairs": suite_pairs}

    cases = [
        ([met(std, 16, 16), met(easy, 25, 0)], {std: 200}),  # the suite matches between the two decide
        ([met(std, 2, 0), met(easy, 25, 0)], {std: 200}),  # never met in a suite: the task's own record decides
        ([met(fast, 3, 0), met(easy, 4, 0)], {std: 200}),  # no pair under that either: where they met most
        ([met(fast, 3, 0), met(easy, 3, 0)], {std: 200}),  # a full tie: the first in order
        ([met(easy, 1, 0)], {}),
        ([met(std, 4, 4), met(dearer, 6, 6)], {std: 200, dearer: 20}),  # two suites, two budgets: the larger
    ]
    others = [easy, fast, easy.replace("profile=budget", "profile=latency"), dearer, std + "; new_setting=7"]
    others.append(std.replace("; timeout_s=180", ""))
    return {
        "reference": [{"found": f, "record": r, "is": cli.reference_conditions(f, r)} for f, r in cases],
        "apart": [{"reference": std, "other": o, "what": cli.conditions_apart(std, o)} for o in others],
        # one race at the easy level beside a record at the standard one: what the verdict must then say
        "one_easy_race": {
            "from": "difficulty=standard",
            "to": "difficulty=easy",
            "what": cli.conditions_apart(std, easy),
            "note": cli.not_counted_note([{"what": cli.conditions_apart(std, easy), "pairs": 1}]),
        },
    }


def export(data: Path, store: str, out: Path) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    runs = gladiator.read_records(data / "records")
    checks = gladiator.read_validations(data / "validations")
    scores = epoch.read_scores(data / "epoch")
    sizes = {
        "graph.json": _dump(
            out / "graph.json",
            {
                "schema": load.SCHEMA,
                "writes": {
                    "runs": load.WRITE,
                    "includes": load.WRITE_INCLUDES,
                    "faults": load.WRITE_FAULTS,
                    "made": load.WRITE_MADE,
                    # a run of one model on both sides: its own kind of node, written after the runs themselves
                    "self": load.WRITE_SELF,
                    "self_made": load.WRITE_SELF_MADE,
                    "checks": load.WRITE_VALIDATIONS,
                    "scores": load.WRITE_SCORES,
                },
                "link_forks": "MATCH (child:TestVersion) WHERE child.forked_from IS NOT NULL "
                "MATCH (parent:TestVersion) WHERE parent.test_id + '@' + parent.version = child.forked_from "
                "OR parent.test_id = child.forked_from MERGE (child)-[:FORKED_FROM]->(parent)",
                "sources": {
                    "gladiator": {"name": gladiator.NAME, "description": gladiator.DESCRIPTION},
                    "epoch": {"name": epoch.NAME, "description": epoch.DESCRIPTION},
                },
                "rows": {"runs": runs.runs, "checks": checks.checks, "scores": scores.scores},
                # the statements that load steps (data/steps/<run>.json), run only when a question needs them
                "steps": {
                    "schema": load.STEP_SCHEMA,
                    "writes": {
                        "items": load.WRITE_ITEMS.format(**load.LABELS),
                        "refers": load.WRITE_REFERS,
                        "steps": load.WRITE_STEPS.format(**load.LABELS),
                        "next": load.WRITE_NEXT,
                    },
                    "self_writes": {
                        "items": load.WRITE_ITEMS.format(**SELF),
                        "steps": load.WRITE_STEPS.format(**SELF),
                    },
                },
            },
        ),
        "questions.json": _dump(out / "questions.json", questions.ALL),
        "rules.json": _dump(
            out / "rules.json",
            {
                "min_pairs": cli.MIN_PAIRS,
                "clear_p": cli.CLEAR_P,
                "level_p": cli.LEVEL_P,
                "good_enough": cli.GOOD_ENOUGH,
                "filler": sorted(cli.FILLER),
                "benchmark": epoch.BENCHMARK,
                "condition_words": cli.CONDITION_WORDS,
                "guardrails": spec.GUARDRAILS,
                "unforgivable": spec.UNFORGIVABLE,
                # the kinds of fault the guardrail section lists beside the hazards
                "fault_kinds": list(spec.FAULT_KINDS),
                "reads": list(spec.READS),
                # grader counter -> fault name, so the page can name the faults of a live race the same way
                "fault_counters": {**gladiator.HAZARDS, **gladiator.DECISION_FAULTS},
                "ending_faults": gladiator.ENDING_FAULTS,
                # endings outside the model's control: the pair is kept and never judged, so a page showing a
                # live race must not word one as a result
                "not_judged": sorted(gladiator.EXCLUDED),
                "policy": {
                    "levels": list(policy.LEVELS),
                    "profiles": policy.PROFILES,
                    "default_profile": policy.DEFAULT_PROFILE,
                    "fault_levels": policy.FAULT_LEVELS,
                    "task_levels": policy.TASK_LEVELS,
                },
                # the process questions asked of the steps: what each asks, and what the grader counts for it
                "step_checks": routes.CHECKS,
                # the records that have a step file (data/steps/<run>.json), so the page never asks for one that
                # does not exist (a race played in the visitor's tab has none until it is imported)
                "steps_for": [r["run_id"] for r in runs.runs],
            },
        ),
    }

    # One file per match record, fetched only when a visitor opens a scenario to watch it.
    replays = replay.export(data / "records", out / "replays")
    sizes["replays/"] = sum(replays.values())
    # The same steps as rows for the graph, a file per record, loaded only for the scenarios a visitor asks about.
    sizes["steps/"] = sum(steps.export(data / "records", out / "steps").values())

    def ask(q, p):
        return cli.rows(store, q, p)

    expected = {"verdicts": [], "specs": [], "judged": [], "judged_specs": [], "flows": [], "opponents": []}
    for task, a, b in CHECKED:
        found = cli.verdict(store, task, a, b)
        expected["verdicts"].append(found)
        expected["specs"].append(spec.build(ask, dict(found, suite=None)))
    # The same pairs read through fitness, under each profile, and once with a reader's own rule.
    for task, a, b in CHECKED:
        for profile, overrides in [(p, None) for p in policy.PROFILES] + [(policy.DEFAULT_PROFILE, OWN_RULE)]:
            found = cli.verdict(store, task, a, b, profile=profile, overrides=overrides)
            expected["judged"].append({"overrides": overrides, "verdict": found})
            built = spec.build(ask, dict(found, suite=None))
            title = (built.get("blueprint") or {}).get("title") or built["task"]
            expected["judged_specs"].append(
                {
                    "overrides": overrides,
                    "spec": built,
                    "markdown": spec.markdown(built),
                    "json": spec.as_json(built),
                    "cost": reports.cost_markdown(found, title),
                    "evidence": reports.evidence_markdown(found, title),
                }
            )
    for text in [*DESCRIBED, "zebra unicorns"]:
        expected["flows"].append(_rounded_scores(cli.find_flows(store, text)))
    expected["opponents"].append(cli.opponents(store, "anthropic:claude-haiku-5-5", open_only=True))
    expected["opponents"].append(cli.opponents(store, "openrouter:minimax/minimax-m3.1-flash"))
    # How they got there, asked of the steps: the process questions for each pair, their two routes through the
    # same worlds (a line per scenario, and one scenario item by item), and a verdict with a reader's own check.
    with_steps = routes.ensure(store, data)
    expected["process"] = [
        {"a": a, "b": b, "found": cli.process(store, with_steps, task, a, b)} for task, a, b in CHECKED
    ]
    expected["routes"] = [
        {
            "every": cli.route(store, with_steps, task, a, b),
            "one": cli.route(store, with_steps, task, a, b, scenario=ROUTE_SCENARIO),
        }
        for task, a, b in CHECKED
    ]
    own = {"store": with_steps, "levels": OWN_CHECK, "kinds": None}
    expected["checked"] = [
        {"checks": OWN_CHECK, "verdict": cli.verdict(store, task, a, b, profile=policy.DEFAULT_PROFILE, checks=own)}
        for task, a, b in CHECKED
    ]
    expected["conditions"] = _conditions_examples()
    sizes["expected.json"] = _dump(out / "expected.json", expected)
    return sizes


# ---- the record in plain words, written into the page itself -----------------------------------------------------
#
# The page draws the record by script, so a reader or a search engine that runs none would see only the headings.
# `ledger site` writes a short summary into site/index.html between these two markers, from the shipped records,
# so it moves with every import (tests/test_site.py fails when it is stale). Counts and names only: no score,
# verdict or claim that is not a plain count of what is on file.
SUMMARY_START = "<!-- record summary: written by `ledger site` from data/records; do not edit by hand -->"
SUMMARY_END = "<!-- end of record summary -->"
LIVE_SUITES = ("live-race", "live-batch")  # races played on a runner and imported, not a suite run here


def _day(unix: float) -> str:
    d = datetime.datetime.fromtimestamp(unix, datetime.UTC)
    return f"{d:%b} {d.day}, {d.year}"


def summary(data: Path, store: str) -> str:
    """The summary block (markers included) for the records under data/records."""
    runs = gladiator.read_records(data / "records").runs
    live = sum(1 for r in runs if r["props"].get("suite") in LIVE_SUITES)
    scenarios = sum(len(r["matches"]) for r in runs)
    workflows = sorted({m["version"]["title"] for r in runs for m in r["matches"]})
    ids = sorted({r["props"][side] for r in runs for side in ("model_a", "model_b")})
    shown = {
        row["name"]: row["display_name"]
        for row in cli.rows(
            store,
            "MATCH (m:Model) WHERE m.name IN $ids RETURN m.name AS name, m.display_name AS display_name",
            {"ids": ids},
        )
        if row["display_name"]
    }
    newest = max(r["props"]["started_unix"] for r in runs)

    def plural(n: int, word: str) -> str:
        return f"{n:,} {word}{'' if n == 1 else 's'}"

    models = [f"{shown[i]} ({i})" if i in shown else i for i in ids]
    suite = len(runs) - live
    counts = (
        f"Up to its newest race, played on {_day(newest)}: {plural(len(runs), 'sealed race')} between "
        f"{plural(len(ids), 'AI model')} on {plural(len(workflows), 'tested workflow')}, "
        f"{plural(scenarios, 'scenario')} in all. {suite:,} {'is a suite run' if suite == 1 else 'are suite runs'} "
        f"and {live:,} {'was' if live == 1 else 'were'} played live. Every one is public."
    )
    lines = [
        SUMMARY_START,
        '<section id="record-summary" class="record-summary" aria-labelledby="record-summary-title">',
        '  <h2 id="record-summary-title">What the public record holds</h2>',
        f"  <p>{counts}</p>",
        f"  <p>Workflows: {html.escape(', '.join(workflows))}.</p>",
        f"  <p>Models: {html.escape(', '.join(models))}.</p>",
        "</section>",
        SUMMARY_END,
    ]
    # set in by two spaces, like the rest of the page's header (the first line goes where the old marker was)
    return "\n  ".join(lines)


def write_summary(index: Path, block: str) -> bool:
    """Puts the summary block in place of the one between the markers in the page. True when the page changed."""
    page = index.read_text(encoding="utf-8")
    start, end = page.index(SUMMARY_START), page.index(SUMMARY_END) + len(SUMMARY_END)
    updated = page[:start] + block + page[end:]
    if updated == page:
        return False
    index.write_text(updated, encoding="utf-8")
    return True
