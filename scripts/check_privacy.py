"""Reject private infrastructure and credential markers without logging their values."""

import argparse
import re
import subprocess
import sys
from urllib.parse import unquote_to_bytes


PRIVATE_FILE = re.compile(
    rb"(?i)(?:^|/)(?:[^/]*\.env(?:\.[^/]*)?|"
    rb"\.smbcredentials|id_(?:rsa|ed25519)|[^/]+\.(?:pem|key|p12|pfx|dump))$"
)
RULES = {
    "private address": rb"(?<![\d.])(?:192\.168|172\.(?:1[6-9]|2\d|3[01])|10\.\d{1,3})\.\d{1,3}\.\d{1,3}(?![\d.])",
    "private host": rb"\b(?:[a-z]{0,4}nas-[0-9a-f]{4,12}|[\w-]{1,63}-(?:pc|ubuntu|gpu)|"
                    rb"(?<![.\w-])[a-z0-9-]{1,63}\.local)\b",
    "network share": rb"(?:smb://[a-z0-9]|smb-share:server=[a-z0-9]|\\\\[\w-][\w.-]*\\+[\w.-]+)",
    "private path": rb"(?:/(?:srv|mnt|home|Users)/[\w.-]+|[a-z]:[/\\]+Users[/\\]+[\w.-]+|"
                    rb"(?:Projects|Secrets)[/\\]+[\w.-]+[/\\]+(?:Production|Backups)\b|"
                    rb"\b[\w.-]{1,64}-production\.env\b)",
    "private key": rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----",
    "credential": rb"(?:\bgh[pousr]_[\w]{30,}|\bgithub_pat_[\w]{40,}|"
                   rb"(?m:^[ \t]*(?:export[ \t]+)?(?:[\w-]+_)?(?:API_KEY|ACCESS_TOKEN|NAS_PASSWORD|SMB_PASSWORD)"
                   rb"[ \t]*[:=][ \t]*[\x22\x27]?(?!tcg_replace_me\b)[a-z0-9_+./=-]{12,}))",
}
PATTERNS = {name: re.compile(rule, re.I) for name, rule in RULES.items()}


def detect(value):
    if b"\0" in value[:8192]:
        return
    if b"%" in value:
        value = unquote_to_bytes(value)
    for label, pattern in PATTERNS.items():
        if match := pattern.search(value):
            return label, value.count(b"\n", 0, match.start()) + 1


def objects(tips):
    if tips:
        rows = subprocess.check_output(["git", "rev-list", "--objects", *tips, "--"])
        for row in rows.splitlines():
            oid, _, path = row.partition(b" ")
            yield oid, path
    else:
        rows = subprocess.check_output(["git", "ls-files", "--stage", "-z"])
        for row in rows.rstrip(b"\0").split(b"\0"):
            if row:
                meta, path = row.split(b"\t", 1)
                yield meta.split()[1], path


def check(tips):
    failed = False
    with subprocess.Popen(["git", "cat-file", "--batch"], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE) as git:
        for oid, path in objects(tips):
            git.stdin.write(oid + b"\n")
            git.stdin.flush()
            _, kind, size = git.stdout.readline().split()
            data = git.stdout.read(int(size))
            if git.stdout.read(1) != b"\n":
                raise RuntimeError("Incomplete Git object")
            if detect(path) or (PRIVATE_FILE.search(path) and not path.endswith(b".env.example")):
                issue = ("private filename", 0)
            elif kind == b"commit":
                issue = detect(data.partition(b"\n\n")[2])
            elif kind == b"blob":
                issue = detect(data)
            else:
                continue
            if issue:
                label, line = issue
                source = oid[:12].decode()
                if not tips and line:
                    source = path.decode(errors="replace")
                location = f"{source}:{line}" if line else source
                print(f"Blocked {label} in {location}", file=sys.stderr)
                failed = True
        git.stdin.close()
        if git.wait():
            raise RuntimeError("Git object check failed")
    return int(failed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--history", action="store_true", help="check every revision reachable from HEAD")
    mode.add_argument("--push", action="store_true", help="check all outgoing histories from Git hook input")
    args = parser.parse_args()
    revisions = ["HEAD"] if args.history else []
    if args.push:
        revisions = [sha for _, sha, _, _ in (row.split() for row in sys.stdin) if sha.strip("0")]
        if not revisions:
            sys.exit(0)
    sys.exit(check(revisions))
