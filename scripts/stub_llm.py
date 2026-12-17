"""Minimal OpenAI-compatible stub: deterministic embeddings and a cited answer.

Pipeline E2E only. Point the API at it with OPENAI_BASE_URL=http://127.0.0.1:9099/v1.

    uv run python scripts/stub_llm.py

Embeddings are a normalised bag-of-words hash (same words -> similar vectors). Chat
answers from the first passage only and cites exactly [1]; with no passages it says so
and cites nothing, like a model that found nothing.
"""

import hashlib
import json
import re
from http.server import BaseHTTPRequestHandler, HTTPServer

DIM = 1536
PORT = 9099
WORDS = re.compile(r"[a-z0-9]+")
PASSAGES = re.compile(r"Passages:\n(.*)", re.S)
FIRST = re.compile(r"\[1\] \([^)]*\)\n(.+?)(?:\n\n\[2\]|\Z)", re.S)


def embed(text: str) -> list[float]:
    vec = [0.0] * DIM
    for word in WORDS.findall(text.lower()):
        vec[int(hashlib.md5(word.encode()).hexdigest()[:6], 16) % DIM] += 1.0
    norm = sum(x * x for x in vec) ** 0.5 or 1.0
    return [x / norm for x in vec]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args) -> None:  # noqa: E501 — keep probe output quiet
        pass

    def _json(self, obj, code=200) -> None:
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/v1/models":
            self._json({"data": [{"id": "stub-embed"}, {"id": "stub-chat"}]})
            return
        self._json({"error": "not found"}, 404)

    def do_POST(self) -> None:
        req = json.loads(self.rfile.read(int(self.headers["content-length"])))
        if self.path == "/v1/embeddings":
            self._embeddings(req)
        elif self.path == "/v1/chat/completions":
            self._chat(req)
        else:
            self._json({"error": "not found"}, 404)

    def _embeddings(self, req: dict) -> None:
        source = req["input"] if isinstance(req["input"], list) else [req["input"]]
        data = [{"object": "embedding", "index": i, "embedding": embed(text)} for i, text in enumerate(source)]
        self._json({"object": "list", "data": data, "model": req.get("model"), "usage": {"total_tokens": 0}})

    def _chat(self, req: dict) -> None:
        match = PASSAGES.search(req["messages"][0]["content"])
        if not match:
            text = "I could not find anything about that in your documents."
        else:
            first = FIRST.search(match.group(1))
            text = f"Based on the documents: {first.group(1).strip()[:160]} [1]"
        if req.get("stream"):
            self._stream(req, text)
            return
        self._json(
            {
                "id": "c",
                "object": "chat.completion",
                "model": req.get("model"),
                "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
                "usage": {},
            }
        )

    def _stream(self, req: dict, text: str) -> None:
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.send_header("cache-control", "no-cache")
        self.end_headers()
        for i in range(0, len(text), 12):
            chunk = {
                "id": "c",
                "object": "chat.completion.chunk",
                "model": req.get("model"),
                "choices": [{"index": 0, "delta": {"content": text[i : i + 12]}, "finish_reason": None}],
            }
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
        final = {
            "id": "c",
            "object": "chat.completion.chunk",
            "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
        }
        self.wfile.write(f"data: {json.dumps(final)}\n\ndata: [DONE]\n\n".encode())
        self.wfile.flush()


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
