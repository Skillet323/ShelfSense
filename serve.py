"""Локальный просмотр и выгрузка исходников с подготовленными витринами."""

import argparse
import io
import mimetypes
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
DIRECTORIES = {"assets", "data", "docs", "reports", "examples", "src", "tests"}
FILES = {"index.html", "serve.py", "README.md", "requirements.txt", ".gitignore"}
SUFFIXES = {
    ".md",
    ".py",
    ".sql",
    ".js",
    ".css",
    ".svg",
    ".woff2",
    ".csv",
    ".txt",
    ".json",
    ".cjs",
    ".html",
}


def files():
    for path in sorted(ROOT.iterdir()):
        if path.is_symlink():
            continue
        if path.is_file() and path.name in FILES:
            yield path
        elif path.name in DIRECTORIES:
            for child in sorted(path.iterdir()):
                if child.is_file() and not child.is_symlink() and child.suffix in SUFFIXES:
                    yield child


def bundle():
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in files():
            archive.write(path, "ShelfSense/" + path.relative_to(ROOT).as_posix())
    return buffer.getvalue()


class App(BaseHTTPRequestHandler):
    def do_GET(self):
        self.respond(True)

    def do_HEAD(self):
        self.respond(False)

    def respond(self, send_content):
        url = urlsplit(self.path).path
        if url == "/ShelfSense.zip":
            content, mime = bundle(), "application/zip"
        else:
            allowed = {"/" + p.relative_to(ROOT).as_posix(): p for p in files()}
            path = allowed.get(url if url != "/" else "/index.html")
            if not path:
                self.send_error(404)
                return
            content = path.read_bytes()
            mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
            if mime.startswith("text/"):
                mime += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(content)))
        if mime == "application/zip":
            self.send_header("Content-Disposition", 'attachment; filename="ShelfSense.zip"')
        self.end_headers()
        if send_content:
            self.wfile.write(content)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--host", default="127.0.0.1")
    cli.add_argument("--port", type=int, default=3000)
    args = cli.parse_args()
    with ThreadingHTTPServer((args.host, args.port), App) as server:
        print(f"http://{args.host}:{args.port}/", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
