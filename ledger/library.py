"""The test library: every test a Gladiator race runner offers, whether or not Ledger has a match of it yet.

Ledger's graph holds the tests that have been played (from the sealed records). The page lists the rest of the
library beside them, so a test nobody has raced yet can be chosen and raced live: a record informs a choice and
never limits one. This file says which tests those are and what each is, read from a Gladiator checkout:

  ledger library --core ../gladiator-core       writes site/data/library.json

It reads, with Gladiator's own Python (YAML is read there, so Ledger needs no YAML reader), the suite the hosted
runner offers (`suites/library_small.yaml` in Gladiator: every test of the library
that generates a fresh world for each attempt) and each test's own sealed package (`challenge.yaml`) for its name
and description. Nothing here is a result, and nothing is added to the graph: a test with no record stays one with
no record until a race of it is filed.
"""

import json
import subprocess
from pathlib import Path

SUITE = "suites/library_small.yaml"
OUT = Path("site/data/library.json")


# Run in the Gladiator checkout: the suite and each package it names, as JSON.
READ_YAML = """
import json, sys, yaml
from pathlib import Path
plan = yaml.safe_load(Path(sys.argv[1]).read_text(encoding="utf-8"))
out = []
for node in plan.get("nodes") or []:
    ref = node.get("challenge")
    if ref:
        test, version = ref.split("@")
        path = Path("challenges") / test / version / "challenge.yaml"
        out.append({"node": node, "package": yaml.safe_load(path.read_text(encoding="utf-8"))})
print(json.dumps(out, default=str))
"""


def read_packages(core: Path, suite: str) -> list[dict]:
    done = subprocess.run(
        ["uv", "run", "--quiet", "python", "-c", READ_YAML, suite],
        cwd=core,
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(done.stdout)


def read(core: Path, suite: str = SUITE) -> dict:
    """Every test in the runner's suite, in its order: id, version, the runner's name for it, and what its
    package says of itself."""
    core = Path(core)
    tests = []
    for found in read_packages(core, suite):
        node, package = found["node"], found["package"]
        ref = node["challenge"]
        test, version = ref.split("@")
        if package.get("id") != test or str(package.get("version")) != version:
            raise SystemExit(f"{ref}: its package names itself {package.get('id')}@{package.get('version')}")
        if package.get("instances") != "generator":
            raise SystemExit(f"{ref}: a fixed test is never raced with a visitor's own key, so it is not listed")
        tests.append(
            {
                "test": test,
                "version": version,
                "task": node["id"],
                "title": package.get("name") or test,
                "brief": " ".join(str(package.get("description") or "").split()),
                "emulates": package.get("emulates"),
                "tags": list(package.get("tags") or []),
                "test_type": package.get("test_type"),
            }
        )
    try:
        commit = subprocess.run(
            ["git", "-C", str(core), "rev-parse", "HEAD"], capture_output=True, text=True, check=True
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        commit = None
    return {"from": {"repository": "gladiator-core", "commit": commit, "suite": suite}, "tests": tests}


def write(core: Path, out: Path = OUT) -> dict:
    library = read(core)
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(library, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return library
