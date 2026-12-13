"""Run one Docker review with only the selected profile's short-lived access token."""
import argparse
from pathlib import Path
import subprocess
import tempfile

from chatgpt_auth import access_token

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--profile", default="default")
parser.add_argument("action", choices=["review", "resume"])
parser.add_argument("options", nargs=argparse.REMAINDER)
args = parser.parse_args()
with tempfile.NamedTemporaryFile(dir=root / ".secrets", mode="w") as token:
    token.write(access_token(args.profile))
    token.flush()
    command = ["docker", "compose", "run", "--rm", "-T",
               "-v", f"{token.name}:/run/secrets/plan_access:ro",
               "worker", "scripts/literature.py", args.action]
    if args.action == "review":
        command.extend(["--provider", "chatgpt"])
    raise SystemExit(subprocess.call(command + args.options, cwd=root))
