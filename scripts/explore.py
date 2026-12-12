"""Serve the local, read-only Cancer Model Evaluation explorer."""
import argparse
import csv
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import StringIO
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = {
    "/": ("app/index.html", "text/html"),
    "/explorer.css": ("app/explorer.css", "text/css"),
    "/explorer.js": ("app/explorer.js", "text/javascript"),
    "/formats.csv": ("open_data/culture_outcomes.csv", "text/csv"),
    "/media.csv": ("open_data/media_matrix.csv", "text/csv"),
    "/screening.png": ("docs/screening/virtual_screen_heatmap.png", "image/png"),
}


def metastasis_csv():
    # Use the same measured summary as the published figure and report.
    report = (ROOT / "docs/METASTASIS.md").read_text()
    section = report.split("## By cancer type\n", 1)[1]
    lines = [line for line in next(block for block in section.split("\n\n") if block.startswith("| cancer type |")).splitlines() if line.startswith("|")]
    if not lines or not lines[0].startswith("| cancer type |"):
        raise ValueError("MetMap summary table is missing")
    result = StringIO()
    csv.writer(result).writerows(
        [cell.strip() for cell in line.strip("|").split("|")]
        for line in [lines[0], *lines[2:]]
    )
    return result.getvalue().encode()


class Explorer(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            if self.path == "/metastasis.csv":
                data, content_type = metastasis_csv(), "text/csv"
            elif self.path in ASSETS:
                file, content_type = ASSETS[self.path]
                data = (ROOT / file).read_bytes()
            else:
                self.send_error(404)
                return
        except (OSError, ValueError, IndexError, StopIteration):
            self.send_error(500, "Dataset unavailable")
            return

        self.send_response(200)
        self.send_header("Content-Type", content_type + ("; charset=utf-8" if content_type.startswith("text/") else ""))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Explorer) as server:
        print(f"Open http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
