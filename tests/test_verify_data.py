"""verify_data reports OK, MISSING and MISMATCH with the right exit codes."""
import hashlib
import json

import verify_data


def setup(tmp_path, files):
    root = tmp_path / "depmap"
    root.mkdir()
    manifest = {}
    for name, body in files.items():
        (root / name).write_bytes(body)
        manifest[name] = {"sha256": hashlib.sha256(body).hexdigest(), "bytes": len(body)}
    path = tmp_path / "manifest.json"
    path.write_text(json.dumps(manifest))
    return root, path


def run(root, manifest, *extra):
    return verify_data.main(["--root", str(root), "--manifest", str(manifest), *extra])


def test_all_present_is_ok(tmp_path):
    root, manifest = setup(tmp_path, {"a.csv": b"x", "b.csv": b"yy"})
    assert run(root, manifest) == 0


def test_some_missing_warns_unless_strict(tmp_path):
    root, manifest = setup(tmp_path, {"a.csv": b"x", "b.csv": b"yy"})
    (root / "b.csv").unlink()
    assert run(root, manifest) == 0
    assert run(root, manifest, "--strict") == 2


def test_all_missing_fails(tmp_path):
    _, manifest = setup(tmp_path, {"a.csv": b"x"})
    assert run(tmp_path / "nowhere", manifest) == 2


def test_mismatch_fails(tmp_path):
    root, manifest = setup(tmp_path, {"a.csv": b"x"})
    (root / "a.csv").write_bytes(b"z")
    assert run(root, manifest) == 1
