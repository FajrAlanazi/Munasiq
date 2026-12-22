"""A local stand-in for GitHub Pages, used by the check scripts."""
from http.server import SimpleHTTPRequestHandler
from pathlib import Path

DIST = Path(__file__).resolve().parents[1] / "frontend" / "dist"
BASE = "/Munasiq/"


class Pages(SimpleHTTPRequestHandler):
    """Same rules as Pages: files under the repo name, 404.html (with a 404 status) for everything else."""

    def do_GET(self):
        path = self.path.split("?")[0]
        rel = path.removeprefix(BASE) or "index.html"
        file = DIST / rel
        found = path.startswith(BASE) and file.is_file()
        body = (file if found else DIST / "404.html").read_bytes()
        self.send_response(200 if found else 404)
        self.send_header("Content-Type", self.guess_type(str(file)) if found else "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass
