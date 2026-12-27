"""PushCollector pilot. Bind only to loopback behind a trusted TLS proxy."""
import hmac
import json
import os
import sqlite3
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = Path(os.getenv("PC_DATA", ROOT / "data"))
WRITE, READ = os.environ["PC_WRITE"], os.environ["PC_READ"]
if WRITE == READ or any(len(k)<32 or not k.isascii() for k in (WRITE, READ)):
    raise SystemExit("Välj två olika långa ASCII-nycklar, minst 32 tecken.")
DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
DB = DATA / "pushes.db"
with sqlite3.connect(DB) as db:
    db.executescript("""
    CREATE TABLE IF NOT EXISTS pushes(id TEXT PRIMARY KEY, received INTEGER,
        stored INTEGER, payload TEXT);
    CREATE INDEX IF NOT EXISTS received_idx ON pushes(received);
    """)


class Handler(BaseHTTPRequestHandler):
    timeout = 10

    def reply(self, value, code=200, html=False):
        body = value if html else json.dumps(value).encode()
        self.send_response(code)
        self.send_header("Content-Type", "text/html; charset=utf-8" if html else "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def authorized(self, key):
        return hmac.compare_digest(self.headers.get("Authorization","").encode(),
                                   ("Bearer "+key).encode())

    def do_GET(self):
        if self.path in ("/", "/demo"):
            return self.reply((ROOT / ("live.html" if self.path == "/" else "index.html")).read_bytes(), html=True)
        if self.path != "/api/pushes":
            return self.reply({},404)
        if not self.authorized(READ):
            return self.reply({},401)
        with sqlite3.connect(DB) as db:
            rows = db.execute("SELECT payload FROM pushes ORDER BY received DESC LIMIT 200")
            self.reply([json.loads(r[0]) for r in rows])

    def do_POST(self):
        if self.path != "/api/pushes":
            return self.reply({},404)
        if not self.authorized(WRITE):
            return self.reply({},401)
        try:
            n = int(self.headers.get("Content-Length",0))
            if not 0 < n <= 131072:
                return self.reply({},413)
            d = json.loads(self.rfile.read(n))
            if not isinstance(d,dict) or set(d) != {"id","package","title","body","received"}:
                raise ValueError
            if any(not isinstance(d[k],str) for k in ("id","package","title","body")):
                raise ValueError
            if str(uuid.UUID(d["id"])) != d["id"] or not d["package"]:
                raise ValueError
            if type(d["received"]) != int or not 0 < d["received"] < 10**14:
                raise ValueError
        except (ValueError, RecursionError):
            return self.reply({},400)
        payload = json.dumps(d,sort_keys=True)
        with sqlite3.connect(DB) as db:
            db.execute("INSERT OR IGNORE INTO pushes VALUES(?,?,?,?)",
                       (d["id"],d["received"],int(time.time()*1000),payload))
            if db.execute("SELECT payload FROM pushes WHERE id=?",(d["id"],)).fetchone()[0] != payload:
                return self.reply({},409)
        self.reply({"id":d["id"]},201)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1",int(os.getenv("PORT","8080"))),Handler).serve_forever()
