#!/usr/bin/env python3
"""Minimal mock of the Gitea API used by the repository sync, with CORS.

Accepts the token "good" only. Repository me/data does not exist until the app creates it.
Every file written through the contents API is appended to LOG as "<path>\\n<content>".

Usage: mock-gitea.py LOG [PORT] [ALLOWED_ORIGIN]
"""
import base64
import json
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer

LOG = sys.argv[1]
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8766
ORIGIN = sys.argv[3] if len(sys.argv) > 3 else "http://127.0.0.1:8765"
files = {}
repos = set()


class Handler(BaseHTTPRequestHandler):
    def reply(self, code, body=None):
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "GET,POST,PUT,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(body or {}).encode())

    def authorized(self):
        return self.headers.get("Authorization") == "token good"

    def do_OPTIONS(self):
        self.reply(200)

    def do_GET(self):
        if not self.authorized():
            return self.reply(401)
        if self.path == "/api/v1/user":
            return self.reply(200, {"login": "me"})
        if "/contents/" in self.path:
            return self.reply(200 if self.path.split("/contents/", 1)[1] in files else 404)
        self.reply(200 if self.path == "/api/v1/repos/me/data" and "data" in repos else 404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if not self.authorized():
            return self.reply(401)
        if self.path == "/api/v1/user/repos":
            repos.add(body["name"])
            return self.reply(201)
        path = self.path.split("/contents/", 1)[1]
        if path in files:
            return self.reply(422, {"message": "exists"})
        files[path] = base64.b64decode(body["content"]).decode()
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(path + "\n" + files[path] + "\n")
        self.reply(201)

    def log_message(self, *args):
        pass


HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
