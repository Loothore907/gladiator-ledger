"""What the build pulls in from outside is named exactly: every action a workflow uses is pinned to a full commit id
(a tag such as @v7 can be moved to other code; the commit id cannot), and the Dockerfile's base images are pinned by
digest. Dependabot (.github/dependabot.yml) proposes the updates, as pull requests that go through review."""

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"


class SupplyChain(unittest.TestCase):
    def test_every_action_is_pinned_to_a_full_commit_with_its_tag_as_a_comment(self):
        seen = 0
        for path in sorted(WORKFLOWS.glob("*.yml")):
            for line in path.read_text(encoding="utf-8").splitlines():
                found = re.match(r"^\s*(?:- )?uses:\s*(\S+)(.*)$", line)
                if not found:
                    continue
                seen += 1
                action, rest = found.groups()
                self.assertRegex(action, r"^[\w.-]+/[\w./-]+@[0-9a-f]{40}$", f"{path.name}: {action}")
                self.assertRegex(rest, r"^\s+# \S+", f"{path.name}: {action} should keep its tag as a comment")
        self.assertGreater(seen, 0, "no action found: has the way they are named changed?")

    def test_the_dockerfile_pulls_every_image_by_digest(self):
        text = (ROOT / "Dockerfile").read_text(encoding="utf-8")
        stages = set(re.findall(r"^FROM\s+\S+\s+AS\s+(\S+)$", text, flags=re.MULTILINE))
        images = re.findall(r"^FROM\s+(\S+)", text, flags=re.MULTILINE)
        images += re.findall(r"--from=(\S+)", text)
        self.assertTrue(images)
        for image in images:
            if image in stages or image == "${BASE}":
                continue
            self.assertRegex(image, r"@sha256:[0-9a-f]{64}$", f"{image} is not pinned by digest")
        # BASE defaults to the pinned stage; --build-arg BASE= can still swap in an approved image
        self.assertIn("ARG BASE=python-base", text)
        self.assertIn("python-base", stages)

    def test_dependabot_watches_the_lock_the_actions_and_the_dockerfile_with_a_cooldown(self):
        # read as text: the project has no YAML parser among its dependencies, and needs none
        text = (ROOT / ".github" / "dependabot.yml").read_text(encoding="utf-8")
        blocks = re.split(r"^  - package-ecosystem: ", text, flags=re.MULTILINE)[1:]
        ecosystems = {block.split()[0].strip('"'): block for block in blocks}
        self.assertEqual(set(ecosystems), {"uv", "github-actions", "docker"})
        for ecosystem, block in ecosystems.items():
            self.assertIn('directory: "/"', block, ecosystem)
            self.assertRegex(block, r"cooldown:\s+default-days: 7\b", ecosystem)


if __name__ == "__main__":
    unittest.main()
