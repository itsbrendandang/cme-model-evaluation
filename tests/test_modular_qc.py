"""Exercise the modular explorer's public asset and QC contracts."""

from __future__ import annotations

import shutil
from pathlib import Path

import pytest

import qc_check
from explore import ASSETS, ROOT

NODE = shutil.which("node")


def test_modular_isolation():
    assert qc_check.check_modular_isolation() == []


def test_modular_isolation_reports_regressions(tmp_path):
    shutil.copytree(ROOT / "app", tmp_path / "app")
    proto = tmp_path / "app/prototypes" / qc_check.PROTOTYPES[0]
    (proto / "qc.js").unlink()
    next((proto / "features").glob("*.js")).unlink()
    (proto / "prototype.js").write_text(
        'import "./example.js";\n  export const example = document.getElementById("global");\n',
        encoding="utf-8",
    )
    (proto / "style.css").write_text(
        ".proto-example {}\n@media screen { .cme-feat-example, body {} }\n",
        encoding="utf-8",
    )
    errors = qc_check.check_modular_isolation(tmp_path)
    for expected in ("missing qc.js", "3 feature scripts", "static import", "document.getElementById", "'body'"):
        assert any(expected in error for error in errors), errors


def test_css_scoping_handles_comments_functional_selectors_and_keyframes():
    assert qc_check.unscoped_selectors("""
        /* body {} */
        .proto-example :is(p, a), .cme-feat-example[data-value="a,b"] { color: red; }
        @media (width < 800px) { .proto-example { color: blue; } }
        @keyframes fade { from, 50% { opacity: 0; } to { opacity: 1; } }
    """) == []


def test_page_asset_parity():
    assert qc_check.check_asset_parity() == []
    for url in ("/", "/classic"):
        path, mime_type = ASSETS[url]
        assert mime_type == "text/html"
        references = qc_check.read_page(ROOT / path).references
        assert {kind for kind, _ in references} == {"stylesheet", "module"}
        for kind, reference in references:
            path, mime_type = ASSETS[reference]
            assert (ROOT / path).is_file()
            assert mime_type == qc_check.ASSET_TYPES[kind][1]


def test_page_asset_parity_reports_unmapped_and_unreferenced_files(tmp_path):
    shutil.copytree(ROOT / "app", tmp_path / "app")
    shutil.copytree(ROOT / "open_data", tmp_path / "open_data")
    index = tmp_path / "app/index.html"
    index.write_text(
        index.read_text(encoding="utf-8").replace("/core/registry.js", "/core/missing.js"),
        encoding="utf-8",
    )
    (tmp_path / "app/orphan.css").touch()
    errors = qc_check.check_asset_parity(tmp_path)
    assert any("no matching module asset for '/core/missing.js'" in error for error in errors)
    assert any("/core/registry.js is not referenced" in error for error in errors)
    assert any("app/orphan.css is missing an asset mapping" in error for error in errors)


def test_offline_bundle():
    assert qc_check.check_bundle() == []


def test_offline_bundle_rejects_premature_module_close(monkeypatch):
    run_command = qc_check.run_command

    def corrupt_bundle(*args):
        result = run_command(*args)
        bundle = Path(args[-1])
        html = bundle.read_text(encoding="utf-8")
        bundle.write_text(
            html.replace('<script type="module">', '<script type="module">const html = "</script>";', 1),
            encoding="utf-8",
        )
        return result

    monkeypatch.setattr(qc_check, "run_command", corrupt_bundle)
    assert any("raw closing script tags" in error for error in qc_check.check_bundle())


def test_public_data_scan(tmp_path):
    assert qc_check.check_leaks() == []
    assets = tmp_path / "open_data"
    assets.mkdir()
    public_csv = assets / "sample.csv"
    public_csv.write_text("model\nSK-N-SH\n", encoding="utf-8")
    assert qc_check.check_leaks(tmp_path) == []
    public_csv.write_text("path\n/Users/example/CRISPRGeneEffect.csv\nsk-test-fixture\n", encoding="utf-8")
    assert qc_check.check_leaks(tmp_path) == [
        "open_data/sample.csv:2 contains a private path marker",
        "open_data/sample.csv:3 contains a credential marker",
        "open_data/sample.csv:2 contains a raw DepMap marker",
    ]


@pytest.mark.skipif(NODE is None, reason="Node.js is unavailable")
def test_javascript_and_dom_runner():
    assert qc_check.check_javascript(NODE) == []
    report = qc_check.run_dom(NODE)
    assert report["ok"], report
    assert report["summary"]["fail"] == 0
    assert report["summary"]["total"] > 0
    assert report["uncaughtErrors"] == []
    assert report["prototypes"] == list(qc_check.PROTOTYPES)
    assert report["features"] == 15
    assert report["variants"] >= report["features"]
    assert report["swaps"] == 2
    assert report["faultIsolation"] is True
