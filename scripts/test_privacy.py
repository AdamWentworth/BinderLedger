"""Exercise privacy checks against real Git snapshots, without using personal data."""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from check_privacy import detect


class PrivacyTests(unittest.TestCase):
    def test_markers(self):
        for value in [
            b"example" + b".local", b"172.16." + b"1.3", b"10.1." + b"2.3",
            b"192.168." + b"2.4", b"//server" + b".local/share", b"smb:" + b"//host/share",
            b"\\\\" + b"server" + b"\\share", b"/srv" + b"/app/data", b"/mnt%2F" + b"disk",
            b"EXAMPLE_API_KEY=" + b"x" * 24, b"-----BEGIN " + b"PRIVATE KEY-----",
        ]:
            with self.subTest(value=value):
                self.assertIsNotNone(detect(value))

    def test_examples(self):
        for value in [b".env.local", b"127.0.0.1", b"192.0.2.12", b"1.10.1.1", b"API_KEY=$KEY",
                      b"heroes-sabrinas-gengar-first"]:
            self.assertIsNone(detect(value))

    def test_index_and_deleted_history(self):
        with tempfile.TemporaryDirectory() as directory:
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            env.update(GIT_AUTHOR_NAME="Test", GIT_COMMITTER_NAME="Test",
                       GIT_AUTHOR_EMAIL="test@example.invalid", GIT_COMMITTER_EMAIL="test@example.invalid")
            script = Path(__file__).with_name("check_privacy.py").resolve()

            def git(*args):
                return subprocess.check_output(
                    ["git", "-c", "core.hooksPath=disabled", "-c", "commit.gpgsign=false", *args],
                    cwd=directory, env=env,
                ).strip()

            def scan(*args, stdin=b""):
                return subprocess.run([sys.executable, str(script), *args], input=stdin,
                                      cwd=directory, env=env, capture_output=True)

            git("init", "-q")
            note = Path(directory) / "note"
            leak = b"example" + b".local"
            note.write_bytes(leak)
            git("add", "note")
            note.write_bytes(b"clean")
            self.assertEqual(scan().returncode, 1)
            git("commit", "-qm", "first")
            git("add", "note")
            self.assertEqual(scan().returncode, 0)
            git("commit", "-qm", "second")
            push = b"HEAD " + git("rev-parse", "HEAD") + b" refs/heads/main " + b"0" * 40 + b"\n"
            for result in [scan("--history"), scan("--push", stdin=push)]:
                self.assertEqual(result.returncode, 1)
                self.assertIn(b"private host", result.stderr)
                self.assertNotIn(leak, result.stderr)
            (Path(directory) / "backup.env").write_bytes(b"example")
            git("add", "-f", "backup.env")
            self.assertIn(b"private filename", scan().stderr)


if __name__ == "__main__":
    unittest.main()
