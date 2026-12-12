"""Bundle only public explorer assets into one offline page."""
import json
from pathlib import Path
import sys
from explore import ROOT, ASSETS

app = ROOT / "app"
html = (app / "index.html").read_text()
assets = {url: (ROOT / path).read_text() for url, (path, _) in ASSETS.items()
          if url.endswith((".csv", ".json"))}
data = json.dumps(assets).replace("<", r"\u003c")
js = (app / "explorer.js").read_text()
css = (app / "explorer.css").read_text()
html = html.replace('<link rel="stylesheet" href="/explorer.css">', f"<style>{css}</style>")
html = html.replace('<script type="module" src="/explorer.js"></script>', "")
html = html.replace("</body>", f"<script>window.assets={data};\n{js}</script></body>")
Path(sys.argv[1]).write_text(html)
