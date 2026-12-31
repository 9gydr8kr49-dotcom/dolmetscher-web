#!/usr/bin/env python3
"""Prüft die Web-Anwendung in der echten Safari-Technik (WebKit) auf dem Mac, mit nachgebildeten Tonwegen des iPhones.
   python3 server.py <port> <ordner der web-anwendung>
   Liefert nur auf 127.0.0.1 aus. Der Bericht steht in bericht.txt neben dieser Datei."""
import http.server, os, sys, urllib.parse
here, port, web = os.path.dirname(os.path.abspath(__file__)), int(sys.argv[1]), os.path.abspath(sys.argv[2])
types = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css', '.html': 'text/html; charset=utf-8'}
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    def log_message(self, *a): pass
    def send(self, code, body=b'', kind='application/octet-stream'):
        self.send_response(code)
        for k, v in (('Content-Type', kind), ('Content-Length', str(len(body))), ('Cache-Control', 'no-cache'), ('Cross-Origin-Opener-Policy', 'same-origin'),
                     ('Cross-Origin-Embedder-Policy', 'require-corp'), ('Cross-Origin-Resource-Policy', 'same-origin')): self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)
    def do_POST(self):
        text = self.rfile.read(int(self.headers.get('Content-Length', 0))).decode()
        with open(os.path.join(here, 'bericht.txt'), 'a') as f: f.write(text + '\n')
        self.send(200)
    def do_GET(self):
        url = urllib.parse.unquote(self.path.split('?')[0])
        base, name = (here, url[10:] or 'index.html') if url.startswith('/pruefung/') else (web, url[1:] or 'index.html')
        file = os.path.realpath(os.path.join(base, name))
        if not file.startswith(os.path.realpath(base) + os.sep) or not os.path.isfile(file): return self.send(404)
        with open(file, 'rb') as f: body = f.read()
        if base == web and name == 'index.html': body = body.replace(b'<head>', b'<head><script src="/pruefung/iphone.js"></script>', 1)
        self.send(200, body, types.get(os.path.splitext(file)[1], 'application/octet-stream'))
http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()
