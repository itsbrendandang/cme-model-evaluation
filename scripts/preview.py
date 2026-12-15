"""Bundle only public explorer assets into one offline page."""
import json
import re
from pathlib import Path
import sys

from explore import ASSETS, ROOT

html = (ROOT / ASSETS["/"][0]).read_text()
def compact(url, text):
    # Pretty-printed JSON is re-serialized without whitespace; the app parses it either way.
    return json.dumps(json.loads(text), separators=(",", ":"), ensure_ascii=False) if url.endswith(".json") else text


assets = {
    url: compact(url, (ROOT / path).read_text())
    for url, (path, _) in ASSETS.items()
    if url.endswith((".json", ".csv"))
}
data = json.dumps(assets).replace("<", r"\u003c")
scripts = []


def stylesheet(match):
    path, _ = ASSETS[match[1]]
    return "<style>" + (ROOT / path).read_text() + "</style>"


def script(match):
    path, _ = ASSETS[match[1]]
    scripts.append((ROOT / path).read_text())
    return ""


html = re.sub(r'<link rel="stylesheet" href="([^"]+)">', stylesheet, html)
html = re.sub(r'<script type="module" src="([^"]+)"></script>', script, html)
inline = f"<script>window.assets={data};</script>"
for source in scripts:
    safe_source = re.sub(r"</script", r"<\\/script", source, flags=re.IGNORECASE)
    inline += "<script type=\"module\">" + safe_source + "</script>"
Path(sys.argv[1]).write_text(html.replace("</body>", inline + "</body>"))
