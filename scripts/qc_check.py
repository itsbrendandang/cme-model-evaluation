"""Run the static and runtime checks for the modular explorer."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from tempfile import TemporaryDirectory

from explore import ASSETS, ROOT

PROTOTYPES = (
    "p1_audit_workbench",
    "p2_rare_cancer_navigator",
    "p3_trajectory_forecaster",
    "p4_discovery_studio",
    "p5_local_copilot_hub",
    "p6_connection_map",
    "p7_cohort_explorer",
    "p8_resources",
)
PAGES = {"/": "app/index.html"}
ASSET_TYPES = {"stylesheet": (".css", "text/css"), "module": (".js", "text/javascript")}
SCRIPT_END = re.compile(r"</script", re.IGNORECASE)
CSS_TOKENS = re.compile(r"""/\*.*?\*/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{}();,]""", re.DOTALL)
LEAK_MARKERS = {
    "private path": re.compile(rb"/Users/|/home/[^/\s]+/"),
    "private key": re.compile(rb"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----|BEGIN PRIVATE KEY"),
    "credential": re.compile(rb"\b(?:sk-|ghp_|github_pat_)"),
    "raw DepMap": re.compile(rb"\bOMICS_|CRISPRGeneEffect\.csv|OmicsSomaticMutations", re.IGNORECASE),
}


class PageAssets(HTMLParser):
    def __init__(self, content: str):
        super().__init__(convert_charrefs=False)
        self.references: list[tuple[str, str]] = []
        self.inline_modules: list[str] = []
        self._in_module = False
        self.feed(content)
        self.close()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "link" and "stylesheet" in (attrs.get("rel") or "").lower().split():
            self.references.append(("stylesheet", attrs.get("href") or ""))
        if tag == "script" and (attrs.get("type") or "").lower() == "module":
            if attrs.get("src") is not None:
                self.references.append(("module", attrs["src"]))
            else:
                self.inline_modules.append("")
                self._in_module = True

    def handle_data(self, data):
        if self._in_module:
            self.inline_modules[-1] += data

    def handle_endtag(self, tag):
        if tag == "script":
            self._in_module = False


def read_page(path: Path) -> PageAssets:
    return PageAssets(path.read_text(encoding="utf-8"))


def unscoped_selectors(css: str) -> list[str]:
    """Inspect rule preludes, respecting comments, quoted strings and functional selectors."""
    css = CSS_TOKENS.sub(lambda token: " " if token[0].startswith("/*") else token[0], css)
    blocks = []
    selectors = []
    violations = []
    parens = 0
    start = 0
    for token in CSS_TOKENS.finditer(css):
        value = token[0]
        if value == "(":
            parens += 1
        elif value == ")":
            parens -= 1
        elif not parens and value in (",", "{", "}", ";"):
            text = css[start:token.start()].strip()
            start = token.end()
            if value == ",":
                selectors.append(text)
                continue
            if value == "{":
                prelude = selectors + [text]
                heading = prelude[0].lower()
                skip = (blocks and blocks[-1]) or bool(re.match(r"@(?:-\w+-)?keyframes\b", heading))
                if not skip and not heading.startswith("@"):
                    violations.extend(selector for selector in prelude if not selector.startswith((".proto-", ".cme-feat-")))
                blocks.append(skip)
            elif value == "}" and blocks:
                blocks.pop()
            selectors = []
    return violations


def check_modular_isolation(root: Path = ROOT) -> list[str]:
    errors = []
    prototypes = root / "app/prototypes"
    actual = {path.name for path in prototypes.iterdir() if path.is_dir()} if prototypes.is_dir() else set()
    if actual != set(PROTOTYPES):
        errors.append(f"Prototype directories differ: missing {sorted(set(PROTOTYPES) - actual)}, "
                      f"unexpected {sorted(actual - set(PROTOTYPES))}")
    for prototype in PROTOTYPES:
        directory = prototypes / prototype
        for filename in ("prototype.js", "style.css"):
            if not (directory / filename).is_file():
                errors.append(f"{prototype} is missing {filename}")
        if not 1 <= len(list((directory / "features").glob("*.js"))) <= 3:
            errors.append(f"{prototype} must contain 1 to 3 feature scripts")

    for directory in (root / "app/core", prototypes):
        for path in sorted(directory.rglob("*.js")):
            source = path.read_text(encoding="utf-8")
            label = path.relative_to(root)
            if re.search(r"^\s*(?:export\b|import(?!\s*[.(])\b)", source, re.MULTILINE):
                errors.append(f"{label} contains a static import or export")
            if directory == prototypes and re.search(r"\bdocument\s*\.\s*getElementById\s*\(", source):
                errors.append(f"{label} uses document.getElementById")
    for path in sorted(prototypes.glob("*/style.css")):
        for selector in unscoped_selectors(path.read_text(encoding="utf-8")):
            errors.append(f"{path.relative_to(root)} contains unscoped CSS selector {selector!r}")
    return errors


def check_asset_parity(root: Path = ROOT, assets: dict = ASSETS) -> list[str]:
    errors = []
    app_assets = {}
    for url, (path, mime_type) in assets.items():
        if not (root / path).is_file():
            errors.append(f"{url} maps to missing file {path}")
        if Path(path).suffix in {".js", ".css"} or Path(url).suffix in {".js", ".css"}:
            app_assets[url] = path, mime_type
    for url, path in PAGES.items():
        if assets.get(url) != (path, "text/html"):
            errors.append(f"{url} must serve {path}")

    referenced = set()
    for path in PAGES.values():
        if not (root / path).is_file():
            errors.append(f"Missing page {path}")
            continue
        page = read_page(root / path)
        urls = Counter(url for _, url in page.references)
        errors.extend(f"{path} references {url} more than once" for url, count in urls.items() if count > 1)
        for kind, url in page.references:
            referenced.add(url)
            file, mime_type = app_assets.get(url, ("", ""))
            suffix, expected_mime = ASSET_TYPES[kind]
            if not file.endswith(suffix) or not url.endswith(suffix) or mime_type != expected_mime:
                errors.append(f"{path} has no matching {kind} asset for {url!r}")

    errors.extend(f"Mapped asset {url} is not referenced" for url in sorted(app_assets.keys() - referenced))
    paths = Counter(path for path, _ in app_assets.values())
    disk_paths = {
        path.relative_to(root).as_posix() for path in (root / "app").rglob("*")
        if path.is_file() and path.suffix in {".js", ".css"}
    }
    errors.extend(f"File {path} is missing an asset mapping" for path in sorted(disk_paths - paths.keys()))
    errors.extend(f"File {path} has multiple asset mappings" for path, count in paths.items() if count > 1)
    return errors


def check_leaks(root: Path = ROOT) -> list[str]:
    errors = []
    for directory in ("app", "open_data"):
        for path in sorted((root / directory).rglob("*")):
            if not path.is_file():
                continue
            data = path.read_bytes()
            for label, pattern in LEAK_MARKERS.items():
                match = pattern.search(data)
                if match:
                    line = 1 + data.count(b"\n", 0, match.start())
                    errors.append(f"{path.relative_to(root)}:{line} contains a {label} marker")
    return errors


def run_command(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=90)


SYNTAX_CHECK = """
const {readFileSync} = require("node:fs");
const {Script} = require("node:vm");
for (const file of process.argv.slice(1)) {
  try { new Script(readFileSync(file, "utf8"), {filename: file}); } catch (error) { console.log(`${file}: ${error.message}`); }
}
"""


def check_javascript(node: str) -> list[str]:
    """Compile every app script in one Node process instead of one process per file."""
    files = [path.relative_to(ROOT).as_posix() for path in sorted((ROOT / "app").rglob("*.js"))]
    result = run_command(node, "-e", SYNTAX_CHECK, *files)
    return [line for line in result.stdout.splitlines() if line] or ([result.stderr.strip()] if result.returncode else [])


def check_bundle() -> list[str]:
    with TemporaryDirectory(prefix="cme-qc-") as directory:
        bundle = Path(directory) / "preview.html"
        result = run_command(sys.executable, "scripts/preview.py", str(bundle))
        if result.returncode:
            return [result.stderr.strip() or f"preview.py exited {result.returncode}"]
        content = bundle.read_text(encoding="utf-8") if bundle.is_file() else ""
    if not content.strip():
        return ["Offline preview bundle is empty"]

    errors = [f"Offline preview is missing {prototype}" for prototype in PROTOTYPES if prototype not in content]
    page = PageAssets(content)
    if page.references:
        errors.append("Offline preview still references external stylesheets or modules")
    expected = [
        SCRIPT_END.sub(r"<\\/script", (ROOT / ASSETS[url][0]).read_text(encoding="utf-8"))
        for kind, url in read_page(ROOT / PAGES["/"]).references if kind == "module"
    ]
    # A raw closing tag truncates the parser's module body, so compare it to the full escaped source.
    if page.inline_modules != expected:
        errors.append("Offline modules differ from the ordered escaped sources; check for raw closing script tags")
    return errors


def run_dom(node: str) -> dict:
    result = run_command(node, "scripts/qc_dom_runner.mjs", sys.executable)
    try:
        report = json.loads(result.stdout)
    except json.JSONDecodeError:
        return {"ok": False, "errors": [result.stderr.strip() or "DOM runner did not produce JSON"]}
    report["ok"] = result.returncode == 0 and report.get("ok") is True
    if not report["ok"] and not report.get("errors"):
        report["errors"] = [f"DOM runner exited {result.returncode}"]
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="print a JSON report")
    args = parser.parse_args()
    node = shutil.which("node")
    checks = {}

    def record(label, check):
        try:
            errors = check()
        except (OSError, KeyError, subprocess.TimeoutExpired) as error:
            errors = [str(error)]
        checks[label] = {"ok": not errors, "errors": errors}

    record("Modular isolation", check_modular_isolation)
    record("Asset parity", check_asset_parity)
    record("Public data scan", check_leaks)
    record("Offline bundle", check_bundle)
    if node:
        record("JavaScript syntax", lambda: check_javascript(node))
        record("DOM runtime", lambda: run_dom(node).get("errors", []))
    else:
        for label in ("JavaScript syntax", "DOM runtime"):
            checks[label] = {"ok": False, "errors": ["Node.js is required"]}
    ok = all(check["ok"] for check in checks.values())
    if args.json:
        print(json.dumps({"ok": ok, "checks": checks}, indent=2))
    else:
        for label, check in checks.items():
            status = "PASS" if check["ok"] else "FAIL"
            print(f"{status}  {label}")
            for error in check["errors"]:
                print(f"      {error}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
