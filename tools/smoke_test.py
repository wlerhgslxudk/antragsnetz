"""Start a built program, check that its page, API and bundled data respond, then quit it via the API.

Usage: python tools/smoke_test.py dist/antragsnetz-windows.exe   (or: python tools/smoke_test.py python app.py)
Exit code 0 = fine. Needs internet access for one HTTPS request (certificate check).
"""
import json
import os
import re
import subprocess
import sys
import time
import urllib.request

START_TIMEOUT = 60
PROBE_TIMEOUT = 60
HTTPS_PROBE = "https://github.com/"  # always reachable from GitHub Actions, has no Antragsgrün motions
EXIT_TIMEOUT = 15


def request(url: str, token: str = "", body: dict | None = None) -> tuple[int, str]:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, headers={"X-Token": token, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status, resp.read().decode("utf-8")


def main(cmd: list[str]) -> None:
    env = {**os.environ, "ANTRAGSNETZ_NO_BROWSER": "1"}
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env)
    try:
        first = proc.stdout.readline().decode("utf-8", errors="replace")
        match = re.search(r"http://127\.0\.0\.1:\d+/", first)
        assert match, f"no URL in program output: {first!r}"
        base = match.group(0)
        status, page = request(base)
        assert status == 200 and "Antragsnetz" in page, "start page missing"
        token = re.search(r'name="token" content="([^"]+)"', page).group(1)
        assert json.loads(request(base + "api/status", token)[1])["phase"] == "idle"
        # HTTPS from inside the built program: a page without motions must give the "no motions" message,
        # not a certificate error (the macOS build once lacked CA certificates)
        request(base + "api/start", token, {"url": HTTPS_PROBE})
        deadline = time.monotonic() + PROBE_TIMEOUT
        while (st := json.loads(request(base + "api/status", token)[1]))["phase"] == "running" and time.monotonic() < deadline:
            time.sleep(0.5)
        assert st["phase"] == "error" and "keine Anträge" in st["error"], f"HTTPS check failed: {st}"
        for path in ("app.js", "netz.js", "regionen.js", "vendor/d3.min.js", "geo/kreise.json", "geo/laender.json"):
            assert request(base + path)[0] == 200, f"{path} not bundled"
        try:
            request(base + "api/quit", token, {})
        except OSError:  # the program may close the connection while exiting
            pass
        assert proc.wait(timeout=EXIT_TIMEOUT) == 0, f"exit code {proc.returncode}"
        print(f"ok: {' '.join(cmd)} started, served page, API and data, and quit cleanly")
    finally:
        if proc.poll() is None:
            proc.kill()
            print(proc.stdout.read().decode("utf-8", errors="replace"))


if __name__ == "__main__":
    main(sys.argv[1:])
