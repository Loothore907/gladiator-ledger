"""The test library the page lists beside the record (site/data/library.json, written by `ledger library`)."""

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIBRARY = ROOT / "site" / "data" / "library.json"
APP = ROOT / "site" / "app.js"


class LibraryFileTests(unittest.TestCase):
    def setUp(self):
        self.library = json.loads(LIBRARY.read_text(encoding="utf-8"))
        self.tests = self.library["tests"]

    def test_every_test_is_named_once_with_what_the_page_shows(self):
        self.assertTrue(self.tests)
        self.assertEqual(len({t["test"] for t in self.tests}), len(self.tests), "a test is listed twice")
        self.assertEqual(len({t["task"] for t in self.tests}), len(self.tests), "two tests share a runner task")
        for t in self.tests:
            for field in ("test", "version", "task", "title", "brief"):
                self.assertTrue(t.get(field), f"{t.get('test')}: no {field}")
            self.assertEqual(t["test_type"], "workflow@1", t["test"])
            self.assertRegex(t["version"], r"^\d+\.\d+\.\d+$")

    def test_it_says_where_it_was_read_from(self):
        source = self.library["from"]
        self.assertEqual(source["repository"], "gladiator-core")
        self.assertRegex(source["commit"] or "", r"^[0-9a-f]{40}$")
        self.assertTrue(source["suite"].startswith("suites/"))

    def test_no_test_is_offered_under_a_name_the_runner_shares_with_another(self):
        # two tests can share a last name (gladiator/refund-queue and gladiator-bench/refund-queue): the page finds
        # the runner's task by the test's own id, never by its last name alone
        names = [t["test"].split("/")[-1] for t in self.tests]
        if len(set(names)) < len(names):
            self.assertIn("function runnerTask", APP.read_text(encoding="utf-8"))

    def test_the_page_reads_it_and_lists_the_tests_with_no_record(self):
        app = APP.read_text(encoding="utf-8")
        self.assertIn("getJson('./data/library.json')", app)
        self.assertIn("no match on file yet", app)


if __name__ == "__main__":
    unittest.main()
