"""Serve the local, read-only Cancer Model Evaluation explorer."""
import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_ASSETS = {
    "/audit.json": ("open_data/audit.json", "application/json"),
    "/formats.csv": ("open_data/culture_outcomes.csv", "text/csv"),
    "/media.csv": ("open_data/media_matrix.csv", "text/csv"),
    "/media_composition.csv": ("open_data/media_composition.csv", "text/csv"),
    "/screening.csv": ("open_data/screening.csv", "text/csv"),
    "/metastasis.csv": ("open_data/metastasis.csv", "text/csv"),
    "/embedding.csv": ("open_data/embedding.csv", "text/csv"),
    "/peddep_2021_references.csv": ("open_data/peddep_2021_references.csv", "text/csv"),
    "/hra_organs_3d.json": ("open_data/hra_organs_3d.json", "application/json"),
}
CODE_TYPES = {".js": "text/javascript", ".css": "text/css"}
# Every script and stylesheet under app/ is served at its path relative to app/.
ASSETS = {
    "/": ("app/index.html", "text/html"),
    **{
        "/" + path.relative_to(ROOT / "app").as_posix(): (path.relative_to(ROOT).as_posix(), CODE_TYPES[path.suffix])
        for path in sorted((ROOT / "app").rglob("*"))
        if path.is_file() and path.suffix in CODE_TYPES
    },
    **DATA_ASSETS,
}


class Explorer(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.partition("?")[0] in ("/classic", "/classic/"):
            self.send_response(301)
            self.send_header("Location", "/")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        try:
            path = self.path.partition("?")[0]
            if path in ASSETS:
                file, content_type = ASSETS[path]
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
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; font-src 'self' data:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")
        self.end_headers()
        self.wfile.write(data)


class Server(ThreadingHTTPServer):
    request_queue_size = 64


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    with Server(("127.0.0.1", args.port), Explorer) as server:
        print(f"Open http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
