"""Prompt Desk local server: serves the UI and proxies HeyGen/Gemini (no CORS errors).
Run:  python server.py   ->  http://127.0.0.1:8787
Stdlib only, no installs."""
import http.server
import os
import threading
import urllib.error
import urllib.request
import webbrowser

PORT = 8787
UPSTREAM = {
    "/hg/": "https://api.heygen.com/",
    "/gm/": "https://generativelanguage.googleapis.com/",
}
FWD_HEADERS = {"content-type", "x-api-key", "x-goog-api-key", "accept"}


class Handler(http.server.SimpleHTTPRequestHandler):
    def _proxy(self):
        for prefix, base in UPSTREAM.items():
            if not self.path.startswith(prefix):
                continue
            url = base + self.path[len(prefix):]
            length = int(self.headers.get("content-length") or 0)
            body = self.rfile.read(length) if length else None
            req = urllib.request.Request(url, data=body, method=self.command)
            for k, v in self.headers.items():
                if k.lower() in FWD_HEADERS:
                    req.add_header(k, v)
            try:
                with urllib.request.urlopen(req, timeout=180) as r:
                    data, code, ctype = r.read(), r.status, r.headers.get("content-type", "application/json")
            except urllib.error.HTTPError as e:  # pass HeyGen/Gemini error bodies through untouched
                data, code, ctype = e.read(), e.code, e.headers.get("content-type", "application/json")
            except Exception as e:
                msg = str(e).replace('"', "'")
                data, code, ctype = ('{"error":{"message":"proxy: %s"}}' % msg).encode(), 502, "application/json"
            self.send_response(code)
            self.send_header("content-type", ctype)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return True
        return False

    def do_GET(self):
        if not self._proxy():
            super().do_GET()

    def do_POST(self):
        if not self._proxy():
            self.send_error(404)

    def log_message(self, fmt, *args):  # keep the console quiet
        pass


if __name__ == "__main__":
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    url = f"http://127.0.0.1:{PORT}"
    print(f"Prompt Desk running at {url}  (Ctrl+C to stop)")
    threading.Timer(0.5, webbrowser.open, [url]).start()
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
