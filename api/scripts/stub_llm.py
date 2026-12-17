"""Minimal OpenAI-compatible stub: deterministic embeddings + a cited answer. For pipeline E2E only."""
import hashlib, json, re
from http.server import BaseHTTPRequestHandler, HTTPServer
DOCS = {}
class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode(); self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(body))); self.end_headers(); self.wfile.write(body)
    def do_GET(self):
        if self.path == "/v1/models": return self._json({"data": [{"id": "stub-embed"}, {"id": "stub-chat"}]})
        self._json({"error": "not found"}, 404)
    def do_POST(self):
        req = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if self.path == "/v1/embeddings":
            data = []
            for i, t in enumerate(req["input"] if isinstance(req["input"], list) else [req["input"]]):
                # bag-of-words hash embedding: same words → similar vectors, deterministic
                v = [0.0] * 1536
                for w in re.findall(r"[a-z0-9]+", t.lower()):
                    v[int(hashlib.md5(w.encode()).hexdigest()[:6], 16) % 1536] += 1.0
                n = sum(x * x for x in v) ** 0.5 or 1.0
                data.append({"object": "embedding", "index": i, "embedding": [x / n for x in v]})
            return self._json({"object": "list", "data": data, "model": req.get("model"), "usage": {"total_tokens": 0}})
        if self.path == "/v1/chat/completions":
            sys = req["messages"][0]["content"]
            m = re.search(r"Passages:\n(.*)", sys, re.S)
            if not m:                                   # no passages: say so, cite nothing
                text = "I could not find anything about that in your documents."
            else:
                body = m.group(1)
                passages = re.findall(r"\[(\d+)\] \(([^,]+), page (\d+)\)", body)
                # realistic model: answer from the FIRST passage only, citing just it
                first = re.search(r"\[1\] \([^)]*\)\n(.+?)(?:\n\n\[2\]|\Z)", body, re.S)
                text = f"Based on the documents: {first.group(1).strip()[:160]} [1]"
            if req.get("stream"):
                self.send_response(200); self.send_header("content-type", "text/event-stream"); self.send_header("cache-control", "no-cache"); self.end_headers()
                for i in range(0, len(text), 12):
                    chunk = {"id": "c", "object": "chat.completion.chunk", "model": req.get("model"), "choices": [{"index": 0, "delta": {"content": text[i:i+12]}, "finish_reason": None}]}
                    self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                self.wfile.write(b'data: {"id":"c","object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'); self.wfile.flush(); return
            return self._json({"id": "c", "object": "chat.completion", "model": req.get("model"), "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}], "usage": {}})
        self._json({"error": "not found"}, 404)
HTTPServer(("127.0.0.1", 9099), H).serve_forever()
