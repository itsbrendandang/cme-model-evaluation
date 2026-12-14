"""Serve the local, read-only Cancer Model Evaluation explorer."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ASSETS = {
    "/": ("app/index.html", "text/html"),
    "/explorer.css": ("app/explorer.css", "text/css"),
    "/explorer.js": ("app/explorer.js", "text/javascript"),
    "/audit.js": ("app/audit.js", "text/javascript"),
    "/audit.css": ("app/audit.css", "text/css"),
    "/trajectory.js": ("app/trajectory.js", "text/javascript"),
    "/trajectory.css": ("app/trajectory.css", "text/css"),
    "/audit.json": ("open_data/audit.json", "application/json"),
    "/formats.csv": ("open_data/culture_outcomes.csv", "text/csv"),
    "/media.csv": ("open_data/media_matrix.csv", "text/csv"),
    "/screening.csv": ("open_data/screening.csv", "text/csv"),
    "/metastasis.csv": ("open_data/metastasis.csv", "text/csv"),
    "/embedding.csv": ("open_data/embedding.csv", "text/csv"),
    "/peddep_2021_ids.json": ("open_data/peddep_2021_ids.json", "application/json"),
    "/peddep_2021_references.csv": ("open_data/peddep_2021_references.csv", "text/csv"),
    "/example.json": ("open_data/example.json", "application/json"),
}


class Explorer(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            if self.path in ASSETS:
                file, content_type = ASSETS[self.path]
                data = (ROOT / file).read_bytes()
            else:
                self.send_error(404)
                return
        except OSError:
            self.send_error(500, "Dataset unavailable")
            return

        self.send_response(200)
        self.send_header("Content-Type", content_type + ("; charset=utf-8" if content_type.startswith("text/") else ""))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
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
