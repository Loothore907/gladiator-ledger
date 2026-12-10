import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from ledger import cli, publish
from ledger.bridges.gladiator import canonical_sha256
from tests.test_load import attempt, write_record

# Run ids in Gladiator's own form (date, time, six hex digits), in the order the tests list them.
R1, R2 = "20261122-010101-0000a1", "20261122-010102-0000a2"
FIXED, FRESH, KEPT, SWAPPED = (
    "20261122-020101-0000b1",
    "20261122-020102-0000b2",
    "20261122-020103-0000b3",
    "20261122-020104-0000b4",
)


def reseal(path, change):
    rec = json.loads(path.read_text())
    change(rec["body"])
    rec["sha256"] = canonical_sha256(rec["body"])
    path.write_text(json.dumps(rec))


def with_private(folder, run_id, instances="generator", private=None):
    """A sealed match record whose tests are all `instances`, plus a private half its record fingerprints."""
    write_record(folder, run_id, [attempt("x", True, 0.01)], [attempt("x", False, 0.01)])
    private = private or {"A": [{"expected": {"REQ-1": "approve"}}], "B": [{"expected": {"REQ-1": "approve"}}]}

    def change(body):
        body["operator_sha256"] = canonical_sha256(private)
        for side in body["contestants"].values():
            for res in side["results"]:
                res["challenge"]["instances"] = instances

    reseal(folder / run_id / "record.json", change)
    (folder / run_id / "operator.json").write_text(json.dumps(private))


def files(dest):
    return sorted(p.relative_to(dest).as_posix() for p in dest.rglob("*") if p.is_file())


def test_import_refuses_a_tampered_record_and_can_copy_public_halves_only(tmp_path):
    src = tmp_path / "runs"
    with_private(src, R1)
    write_record(src, R2, [attempt("x", True, 0.01)], [attempt("x", False, 0.01)])
    bad = src / R2 / "record.json"
    rec = json.loads(bad.read_text())
    rec["body"]["run_id"] = "tampered"
    bad.write_text(json.dumps(rec))

    dest = tmp_path / "data" / "records"
    out = publish.import_records(src, dest, private=False)
    assert out["copied"] == [R1] and len(out["refused"]) == 1
    assert files(dest) == [f"{R1}/record.json"]  # no private half, nothing tampered
    again = publish.import_records(src, dest, private=False)
    assert again["copied"] == [] and again["unchanged"] == 1


def test_private_half_is_published_only_for_fresh_world_tests_and_only_when_it_matches(tmp_path):
    src = tmp_path / "runs"
    with_private(src, FRESH)  # every test generates a fresh world: answers are spent, publish both halves
    with_private(src, FIXED, instances="fixed")  # a fixed test: its answers stay private
    with_private(src, SWAPPED)  # the private half was replaced after the match
    (src / SWAPPED / "operator.json").write_text(json.dumps({"A": [], "B": []}))

    dest = tmp_path / "data" / "records"
    out = publish.import_records(src, dest)
    assert out["private_copied"] == [FRESH] and out["private_withheld"] == [FIXED]
    assert len(out["refused"]) == 1 and SWAPPED in out["refused"][0]
    assert files(dest) == [f"{FIXED}/record.json", f"{FRESH}/operator.json", f"{FRESH}/record.json"]
    assert publish.import_records(src, dest)["private_copied"] == []  # copying again changes nothing


def test_verify_checks_seals_and_private_halves(tmp_path, capsys):
    src = tmp_path / "runs"
    with_private(src, R1)
    with_private(src, R2)
    data = tmp_path / "data"
    publish.import_records(src, data / "records")
    assert publish.verify(data / "records") == {"records": 2, "private_halves": 2, "problems": []}
    assert cli.main(["verify", "--data", str(data)]) == 0
    assert "All match." in capsys.readouterr().out

    (data / "records" / R2 / "operator.json").write_text(json.dumps({"A": ["edited"], "B": []}))
    result = publish.verify(data / "records")
    assert len(result["problems"]) == 1 and R2 in result["problems"][0]
    assert cli.main(["verify", "--data", str(data)]) == 1


def test_an_import_from_a_runner_brings_each_answer_key_the_runner_hands_out(tmp_path):
    """A live race's answer key is published once the race is over (owner, 2026-11-27): the runner hands it out for
    fresh worlds only, and the import applies its own two rules to it like to any other private half."""
    filed = tmp_path / "runner"
    with_private(filed, FRESH)  # the runner hands its key out
    with_private(filed, KEPT)  # ... and this one's not (a runner from before that day, or a fixed test)
    with_private(filed, SWAPPED)  # ... and for this one hands out a key that is not the one sealed
    served = {FRESH: FRESH, SWAPPED: FRESH}  # run id -> whose operator.json is sent
    asked = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            return

        def do_GET(self):
            asked.append(self.path)
            name = self.path[len("/records/") :] if self.path.startswith("/records/") else ""
            if self.path == "/races":
                body = json.dumps(
                    {
                        # two names that are not run ids: neither is asked for, and nothing is written for them
                        "races": [{"run_id": FRESH}, {"run_id": KEPT}, {"run_id": "../../escaped"}, {}],
                        "batches": [{"run_id": SWAPPED}, {"run_id": f"{FRESH}/../../escaped"}],
                    }
                )
            elif name.endswith("/operator") and name[: -len("/operator")] in served:
                body = (filed / served[name[: -len("/operator")]] / "operator.json").read_text()
            elif (filed / name / "record.json").is_file() and "/" not in name:
                body = (filed / name / "record.json").read_text()
            else:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(body.encode())

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        # the swapped key is a different private half: give it different content, so its fingerprint differs
        (filed / FRESH / "operator.json").write_text(json.dumps({"A": ["another world"], "B": []}))
        reseal(
            filed / FRESH / "record.json",
            lambda body: body.update(operator_sha256=canonical_sha256({"A": ["another world"], "B": []})),
        )
        into = tmp_path / "fetched"
        got = publish.fetch_live(f"http://127.0.0.1:{server.server_address[1]}", into)
    finally:
        server.shutdown()
        server.server_close()
    assert got["fetched"] == [FRESH, KEPT, SWAPPED] and got["answer_keys"] == [FRESH, SWAPPED]
    assert got["refused"] == ["../../escaped", "None", f"{FRESH}/../../escaped"]
    assert not [path for path in asked if "escaped" in path or "None" in path]
    assert not list(tmp_path.rglob("escaped*"))
    assert f"/records/{KEPT}/operator" in asked  # asked for, and not handed out: the record stands alone
    assert files(into) == [
        f"{FRESH}/operator.json",
        f"{FRESH}/record.json",
        f"{KEPT}/record.json",
        f"{SWAPPED}/operator.json",
        f"{SWAPPED}/record.json",
    ]
    dest = tmp_path / "data" / "records"
    out = publish.import_records(into, dest)
    # the key that is not the one its record was sealed with is refused together with that record
    assert out["private_copied"] == [FRESH] and out["copied"] == [FRESH, KEPT] and len(out["refused"]) == 1
    assert files(dest) == [f"{FRESH}/operator.json", f"{FRESH}/record.json", f"{KEPT}/record.json"]
    assert publish.verify(dest) == {"records": 2, "private_halves": 1, "problems": []}
    # and the graph is told which record a reader can re-grade
    from ledger.bridges import gladiator

    keyed = {run["run_id"]: run["props"]["answer_key"] for run in gladiator.read_records(dest).runs}
    assert keyed == {FRESH: True, KEPT: False}


def test_a_record_named_anything_but_a_run_id_is_refused_and_written_nowhere(tmp_path):
    """A seal says a record was not changed after it was sealed, not who sealed it. Its run id names the folder it
    is copied to, so a correctly sealed record with any other kind of name is refused."""
    src = tmp_path / "runs"
    with_private(src, R1)
    names = ["../../escaped", "..", "", "a/b", "C:\\escaped", R1 + "/../x", R1 + "\n", None, 7, ["x"]]
    for n, name in enumerate(names):
        folder = f"20261122-0301{n:02d}-0000c{n}"
        with_private(src, folder)
        reseal(src / folder / "record.json", lambda body, name=name: body.update(run_id=name))
    with_private(src, R2)
    reseal(src / R2 / "record.json", lambda body: body.pop("run_id"))

    dest = tmp_path / "data" / "records"
    out = publish.import_records(src, dest)
    assert out["copied"] == [R1] and out["private_copied"] == [R1]
    assert len(out["refused"]) == len(names) + 1 and all("run id" in said for said in out["refused"])
    assert files(dest) == [f"{R1}/operator.json", f"{R1}/record.json"]
    assert files(tmp_path / "data") == [f"records/{R1}/operator.json", f"records/{R1}/record.json"]
    assert not list(tmp_path.rglob("escaped*")) and not (tmp_path / "x").exists()


def test_a_validation_whose_test_is_not_named_like_one_is_refused(tmp_path):
    src, dest = tmp_path / "validations", tmp_path / "data" / "validations"
    src.mkdir()

    def validation(name, test_id, version):
        body = {"kind": "validation", "challenge": {"id": test_id, "version": version}}
        (src / name).write_text(json.dumps({"sha256": canonical_sha256(body), "body": body}))

    validation("good.json", "gladiator/refund-queue", "2.2.0")
    validation("up.json", "../../escaped", "1.0.0")
    validation("deep.json", "gladiator/../../escaped", "1.0.0")
    validation("version.json", "gladiator/refund-queue", "1.0.0/../../../escaped")
    validation("bare.json", "refund-queue", "1.0.0")
    validation("number.json", "gladiator/refund-queue", 2)
    out = publish.import_validations(src, dest)
    assert out["copied"] == ["gladiator/refund-queue@2.2.0"] and len(out["refused"]) == 5
    assert files(tmp_path / "data") == ["validations/gladiator/refund-queue@2.2.0.json"]
    assert not list(tmp_path.rglob("escaped*"))
