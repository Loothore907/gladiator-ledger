"""Copy Gladiator's sealed records into this repository's data folder (the shipped store's sources), and check them.

  runs/<run_id>/record.json         -> data/records/<run_id>/record.json     the public half, sealed
  runs/<run_id>/operator.json       -> data/records/<run_id>/operator.json   the private half (see below)
  validations/**/<name>@<ver>.json  -> data/validations/<namespace>/<name>@<ver>.json

The private half of a match holds the answer key of every generated world: the right decision for each item and
which items were traps. It is published with a FINISHED match so anyone can check the result, under two rules:
  - only when every test in the match generates a fresh world per attempt (`instances: generator`), so the answers
    cannot help anyone on a later match. A match that includes a fixed test is published without its private half;
  - only when it matches the fingerprint its public record carries (`operator_sha256`). A private half that does
    not match is refused together with its record.
A record whose own seal does not match is refused. Copying the same file again changes nothing.

A record's run id names the folder it is copied to, and a test's id and version name its validation file. A seal
says a record was not changed after it was sealed, not who sealed it, so these names are checked for their shape
before they reach a path or an address: a run id is Gladiator's own (date, time, six hex digits), and a record
or validation named any other way is refused.
"""

import json
import shutil
from pathlib import Path

from ledger.bridges.gladiator import (
    CHALLENGE_ID,
    CHALLENGE_VERSION,
    fresh_worlds_only,
    private_half_matches,
    run_id_ok,
    seal_ok,
)


def _sealed(path: Path) -> dict | None:
    try:
        record = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    return record if isinstance(record, dict) and seal_ok(record) else None


def _copy(src: Path, target: Path) -> bool:
    """Copy unless the target already holds the same bytes. True when something was written."""
    if target.exists() and target.read_bytes() == src.read_bytes():
        return False
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, target)
    return True


def import_records(src: Path, dest: Path, private: bool = True) -> dict:
    copied, unchanged, refused, private_copied, private_withheld = [], 0, [], [], []
    for path in sorted(Path(src).rglob("record.json")):
        record = _sealed(path)
        if record is None:
            refused.append(str(path))
            continue
        run_id = record["body"].get("run_id")
        if not run_id_ok(run_id):
            refused.append(f"{path} (its run id is not in Gladiator's form)")
            continue
        private_src = path.with_name("operator.json")
        publish_private = private and private_src.exists()
        if publish_private and not fresh_worlds_only(record):
            private_withheld.append(run_id)  # a fixed test's answers stay private
            publish_private = False
        if publish_private and not private_half_matches(record, private_src):
            refused.append(f"{private_src} (does not match the fingerprint in its record)")
            continue
        if _copy(path, Path(dest) / run_id / "record.json"):
            copied.append(run_id)
        else:
            unchanged += 1
        if publish_private and _copy(private_src, Path(dest) / run_id / "operator.json"):
            private_copied.append(run_id)
        # the charges looked up for this record's calls, if any: only when the file says it belongs to this record
        billed_src = path.with_name("billed.json")
        if (
            billed_src.exists()
            and json.loads(billed_src.read_text(encoding="utf-8")).get("record_sha256") == record["sha256"]
        ):
            _copy(billed_src, Path(dest) / run_id / "billed.json")
    return {
        "copied": copied,
        "unchanged": unchanged,
        "refused": refused,
        "private_copied": private_copied,
        "private_withheld": private_withheld,
    }


def fetch_live(runner: str, into: Path) -> dict:
    """Download the sealed public records of the live races and batches a Gladiator runner has on file, into
    `into/<run_id>/record.json`, ready for import_records. Batches of one model against itself come too: the
    loader keeps them apart as consistency checks, never as matches. Each finished race's answer key comes with
    it where the runner hands one out (`/records/<run_id>/operator`: fresh worlds only; owner, 2026-11-27), into
    `into/<run_id>/operator.json`; import_records then applies its own two rules to it like to any other.
    A run id on the runner's list that is not in Gladiator's form is not fetched, and is listed as refused."""
    import urllib.error
    import urllib.request

    def get(path: str):
        request = urllib.request.Request(f"{runner.rstrip('/')}{path}", headers={"User-Agent": "gladiator-ledger"})
        with urllib.request.urlopen(request, timeout=60) as reply:
            return json.loads(reply.read().decode("utf-8"))

    listed = get("/races")
    named = [x.get("run_id") for x in [*(listed.get("races") or []), *(listed.get("batches") or [])]]
    wanted = [run_id for run_id in named if run_id_ok(run_id)]
    refused = [str(run_id)[:40] for run_id in named if not run_id_ok(run_id)]
    fetched, keys = [], []
    for run_id in wanted:
        target = Path(into) / run_id / "record.json"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(get(f"/records/{run_id}"), indent=1, ensure_ascii=False), encoding="utf-8")
        fetched.append(run_id)
        try:
            key = get(f"/records/{run_id}/operator")
        except (urllib.error.URLError, OSError, ValueError):
            continue  # not handed out (a fixed test, or a runner from before 2026-11-27): the record stands alone
        target.with_name("operator.json").write_text(json.dumps(key, indent=1, ensure_ascii=False), encoding="utf-8")
        keys.append(run_id)
    return {"fetched": fetched, "answer_keys": keys, "refused": refused}


def verify(dest: Path) -> dict:
    """Check every shipped match: the public record's seal, and the private half against the record's fingerprint.
    Returns counts and a list of problems (empty when everything checks out)."""
    records = private = 0
    problems = []
    for path in sorted(Path(dest).rglob("record.json")):
        records += 1
        record = _sealed(path)
        if record is None:
            problems.append(f"{path}: the record does not match its seal")
            continue
        private_path = path.with_name("operator.json")
        if not private_path.exists():
            continue
        private += 1
        if not fresh_worlds_only(record):
            problems.append(f"{private_path}: a private half is published for a match that includes a fixed test")
        elif not private_half_matches(record, private_path):
            problems.append(f"{private_path}: does not match the fingerprint in its record")
    for stray in sorted(Path(dest).rglob("operator.json")):
        if not stray.with_name("record.json").exists():
            problems.append(f"{stray}: a private half with no record beside it")
    return {"records": records, "private_halves": private, "problems": problems}


def import_validations(src: Path, dest: Path) -> dict:
    copied, unchanged, refused = [], 0, []
    for path in sorted(Path(src).rglob("*.json")):
        record = _sealed(path)
        if record is None or record["body"].get("kind") != "validation":
            refused.append(str(path))
            continue
        ch = record["body"].get("challenge")
        named = isinstance(ch, dict) and isinstance(ch.get("id"), str) and isinstance(ch.get("version"), str)
        if not named or not CHALLENGE_ID.fullmatch(ch["id"]) or not CHALLENGE_VERSION.fullmatch(ch["version"]):
            refused.append(f"{path} (its test id or version is not a name)")
            continue
        target = Path(dest) / f"{ch['id']}@{ch['version']}.json"
        if _copy(path, target):
            copied.append(f"{ch['id']}@{ch['version']}")
        else:
            unchanged += 1
    return {"copied": copied, "unchanged": unchanged, "refused": refused}
