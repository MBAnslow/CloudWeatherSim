#!/usr/bin/env python3
"""Dev server for CloudWeatherSim.

Serves the static app with no-cache headers (so module edits always reload) and
adds a tiny save endpoint so the left "Lights" panel can persist to lights.yaml:

  GET  /lights.yaml   -> the saved panel state (served as a static file)
  POST /lights.yaml   -> overwrite lights.yaml with the request body

Run:  python3 serve.py   (then open http://localhost:8000/)
"""

import http.server
import os
import socketserver

PORT = 8000
ROOT = os.path.dirname(os.path.abspath(__file__))
LIGHTS_FILE = os.path.join(ROOT, "lights.yaml")


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        # No caching, so reloading always picks up the latest modules/state.
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def do_POST(self):
        # The panel POSTs the YAML body here whenever a control changes.
        if self.path.rstrip("/") == "/lights.yaml":
            length = int(self.headers.get("Content-Length", 0))
            body = self.rfile.read(length)
            try:
                with open(LIGHTS_FILE, "wb") as f:
                    f.write(body)
            except OSError as exc:
                self.send_error(500, f"could not write lights.yaml: {exc}")
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/plain")
            self.end_headers()
            self.wfile.write(b"saved")
        else:
            self.send_error(404, "Not found")


if __name__ == "__main__":
    os.chdir(ROOT)
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("", PORT), Handler) as httpd:
        print(f"CloudWeatherSim dev server (with lights save) on http://localhost:{PORT}/")
        httpd.serve_forever()
