"""Antragsnetz: local overview of one Antragsgrün event.

Starts a web server on 127.0.0.1 only, opens the browser and keeps all data in memory.
Closing the window (or the browser tab for a while) ends the program and discards everything.
"""
import json
import os
import secrets
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from awake import keep_awake
from netz import network
from regionen import assign, regions_data
from scrape import read_event, resource

HOST = "127.0.0.1"
IDLE_SECONDS = 180  # quit when the page has not pinged for this long (browsers throttle background tabs to ~1/min)
WEB = resource("web")
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
         ".css": "text/css; charset=utf-8", ".json": "application/json"}
TOKEN = secrets.token_urlsafe(16)  # API calls must send it; other websites cannot read it

state = {"phase": "idle", "done": 0, "total": 0, "error": "", "data": None}
last_ping = time.monotonic()
lock = threading.Lock()


def run(url: str) -> None:
    def progress(done, total):
        with lock:
            state.update(done=done, total=total)
    try:
        with keep_awake():
            data = read_event(url, progress)
            with lock:
                state.update(phase="network")
            data["net"] = network(assign(data))
        with lock:
            state.update(phase="done", data=data)
    except Exception as exc:  # shown to the user, the program keeps running
        with lock:
            state.update(phase="error", error=str(exc) or type(exc).__name__)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # no request log
        pass

    def send(self, code: int, body: bytes, ctype: str = "application/json") -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:")
        self.end_headers()
        self.wfile.write(body)

    def json(self, obj, code: int = 200) -> None:
        self.send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def allowed(self) -> bool:
        """Only our own page: right Host (no DNS rebinding) and, for the API, the token."""
        if self.headers.get("Host") != f"{HOST}:{self.server.server_port}":
            return False
        return not self.path.startswith("/api/") or self.headers.get("X-Token") == TOKEN

    def do_GET(self):
        if not self.allowed():
            return self.send(403, b"")
        if self.path == "/api/status":
            with lock:
                return self.json({k: v for k, v in state.items() if k != "data"})
        if self.path == "/api/data":
            with lock:
                return self.json(state["data"])
        name = "index.html" if self.path == "/" else self.path.lstrip("/")
        file = (WEB / name).resolve()
        if WEB.resolve() not in file.parents or not file.is_file():
            return self.send(404, b"")
        body = file.read_bytes()
        if name == "index.html":
            body = body.replace(b"__TOKEN__", TOKEN.encode())
        self.send(200, body, TYPES.get(file.suffix, "application/octet-stream"))

    def do_POST(self):
        global last_ping
        if not self.allowed():
            return self.send(403, b"")
        if self.path == "/api/ping":
            last_ping = time.monotonic()
            return self.json({})
        if self.path == "/api/quit":
            self.json({})
            return os._exit(0)
        if self.path == "/api/start":
            length = int(self.headers.get("Content-Length", 0))
            url = json.loads(self.rfile.read(length) or b"{}").get("url", "")
            with lock:
                if state["phase"] in ("running", "network"):
                    return self.json({"error": "Es läuft bereits eine Abfrage."}, 409)
                state.update(phase="running", done=0, total=0, error="", data=None)  # previous event is dropped
            threading.Thread(target=run, args=(url,), daemon=True).start()
            return self.json({})
        self.send(404, b"")


class Server(ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        """A browser that closed a connection early (tab closed, laptop asleep) is no error worth printing."""
        if not isinstance(sys.exc_info()[1], ConnectionError):
            super().handle_error(request, client_address)


def watchdog() -> None:
    while True:
        time.sleep(5)
        if time.monotonic() - last_ping > IDLE_SECONDS:
            print("Seite geschlossen – Antragsnetz wird beendet, alle Daten sind gelöscht.")
            os._exit(0)


def main() -> None:
    regions_data()
    server = Server((HOST, 0), Handler)
    url = f"http://{HOST}:{server.server_port}/"
    print(f"Antragsnetz läuft unter {url}\nZum Beenden dieses Fenster schließen. Es wird nichts gespeichert.", flush=True)
    threading.Thread(target=watchdog, daemon=True).start()
    if not os.environ.get("ANTRAGSNETZ_NO_BROWSER"):  # set by the automatic test of the built program
        webbrowser.open(url)
    server.serve_forever()


if __name__ == "__main__":
    main()
