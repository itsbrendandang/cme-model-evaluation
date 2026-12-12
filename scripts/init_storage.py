"""Initialize a local checkout. Existing secret files are preserved."""
import os
import secrets
from pathlib import Path

root = Path(__file__).resolve().parents[1]
directory = root / ".secrets"
directory.mkdir(mode=0o700, exist_ok=True)
for name in ("admin", "writer"):
    try:
        fd = os.open(directory / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        continue
    with os.fdopen(fd, "w") as out:
        out.write(secrets.token_hex(32))
        # Compose mounts individual files. The parent directory is owner-only.
        os.fchmod(out.fileno(), 0o444)
for subdir in ("public", "derived", "private"):
    (root / "storage/data" / subdir).mkdir(parents=True, exist_ok=True)
