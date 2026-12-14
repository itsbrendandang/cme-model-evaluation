#!/usr/bin/env python3
"""Check local DepMap files against config/depmap_checksums.json.

Each entry maps a path under data/public/depmap/ to its sha256 and size.
Reports OK, MISSING or MISMATCH per file. Exits 1 on any mismatch. Missing
files only warn: they are optional, large and mirrored outside Git. Exits 2
when every file is missing (likely a wrong --root) or, with --strict, any file.

  python scripts/verify_data.py [--root DIR] [--manifest FILE]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
DEFAULT_ROOT = ROOT / "data" / "public" / "depmap"
DEFAULT_MANIFEST = ROOT / "config" / "depmap_checksums.json"


def sha256(path: pathlib.Path) -> str:
    for attempt in (0, 1):
        try:
            digest = hashlib.sha256()
            with path.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1 << 20), b""):
                    digest.update(chunk)
            return digest.hexdigest()
        except TimeoutError:
            if attempt:
                raise
            time.sleep(5)
    raise AssertionError("unreachable")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--root", type=pathlib.Path, default=DEFAULT_ROOT,
                        help="DepMap data directory (default: data/public/depmap)")
    parser.add_argument("--manifest", type=pathlib.Path, default=DEFAULT_MANIFEST)
    parser.add_argument("--strict", action="store_true", help="fail when any file is missing")
    args = parser.parse_args(argv)

    manifest = json.loads(args.manifest.read_text())
    missing, mismatched, total = [], [], 0
    for rel, expected in sorted(manifest.items()):
        path = args.root / rel
        if not path.is_file():
            print(f"MISSING   {rel}")
            missing.append(rel)
            continue
        size = path.stat().st_size
        if size != expected["bytes"]:
            print(f"MISMATCH  {rel}  bytes {size} != {expected['bytes']}")
            mismatched.append(rel)
            continue
        if sha256(path) != expected["sha256"]:
            print(f"MISMATCH  {rel}  sha256 differs")
            mismatched.append(rel)
            continue
        total += size
        print(f"OK        {rel}")

    ok = len(manifest) - len(missing) - len(mismatched)
    print(f"\n{ok} OK ({total:,} bytes), {len(missing)} missing, {len(mismatched)} mismatched")
    if mismatched:
        print("Mismatched files differ from the recorded release; re-download them.", file=sys.stderr)
        return 1
    if missing and (args.strict or len(missing) == len(manifest)):
        print(f"error: {len(missing)} file(s) missing under {args.root}; check --root.", file=sys.stderr)
        return 2
    if missing:
        print(f"warning: {len(missing)} optional file(s) missing under {args.root}; "
              "see docs/SETUP.md for how to get them.", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
