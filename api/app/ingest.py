"""Parse files into pages, chunk pages, embed chunks."""

from __future__ import annotations

import io
import re
from dataclasses import dataclass

from pypdf import PdfReader


class DocumentError(Exception):
    """An ingest failure whose message is safe to store and show to the user."""


# ~4 chars per token is the usual English estimate; we target ~500 tokens.
TARGET_TOKENS = 500
CHARS_PER_TOKEN = 4
TARGET_CHARS = TARGET_TOKENS * CHARS_PER_TOKEN  # 2000
HARD_CAP_CHARS = TARGET_CHARS * 2  # a single chunk never exceeds this
_PARA_SPLIT = re.compile(r"\n\s*\n")


@dataclass(frozen=True)
class PageText:
    page: int
    text: str


@dataclass(frozen=True)
class Chunk:
    page: int
    content: str


def parse_pdf(data: bytes) -> list[PageText]:
    reader = PdfReader(io.BytesIO(data))
    pages = []
    for i, p in enumerate(reader.pages, start=1):
        pages.append(PageText(i, (p.extract_text() or "").strip()))
    return pages


SUPPORTED_SUFFIXES = (".pdf", ".txt", ".md")


def mini_pdf(text: str) -> bytes:
    """A minimal valid one-page PDF, for tests."""
    stream = f"BT /F1 12 Tf 50 700 Td ({text}) Tj ET".encode()
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offs = b"%PDF-1.4\n", []
    for i, obj in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{o:010d} 00000 n \n" for o in offs).encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


def parse_upload(filename: str, data: bytes) -> list[PageText]:
    """Pages of an uploaded file. `DocumentError` for anything but PDF, TXT or Markdown."""
    name = filename.lower()
    if name.endswith(".pdf"):
        return parse_pdf(data)
    if name.endswith((".txt", ".md")):
        return parse_text(data.decode("utf-8", errors="replace"))
    raise DocumentError("unsupported file type: use PDF, TXT or Markdown")


def parse_text(text: str) -> list[PageText]:
    """Markdown / plain text: a single page."""
    return [PageText(1, text.strip())]


def chunk_pages(pages: list[PageText]) -> list[Chunk]:
    """Split on paragraph boundaries, never across pages.

    Paragraphs up to TARGET_CHARS are greedily packed together. A paragraph longer
    than HARD_CAP_CHARS is split on sentence ends (then hard-cut as a last resort).
    """
    out: list[Chunk] = []
    for p in pages:
        if not p.text:
            continue
        buf = ""
        for para in _PARA_SPLIT.split(p.text):
            para = para.strip()
            if not para:
                continue
            for piece in _fit(para):
                if buf and len(buf) + len(piece) + 2 > TARGET_CHARS:
                    out.append(Chunk(p.page, buf))
                    buf = ""
                buf = f"{buf}\n\n{piece}" if buf else piece
        if buf:
            out.append(Chunk(p.page, buf))
    return out


def _fit(para: str) -> list[str]:
    if len(para) <= HARD_CAP_CHARS:
        return [para]
    # Oversized paragraph: break at sentence ends, keeping sentences intact.
    sentences = re.split(r"(?<=[.!?])\s+", para)
    pieces, buf = [], ""
    for s in sentences:
        s = s.strip()
        if not s:
            continue
        while len(s) > HARD_CAP_CHARS:  # pathological: no punctuation
            pieces.append(s[:HARD_CAP_CHARS])
            s = s[HARD_CAP_CHARS:]
        if buf and len(buf) + len(s) + 1 > TARGET_CHARS:
            pieces.append(buf)
            buf = ""
        buf = f"{buf} {s}" if buf else s
    if buf:
        pieces.append(buf)
    return pieces


def embed(texts: list[str]) -> list[list[float]]:
    """Embeddings from any OpenAI-compatible provider, in batches. Order preserved."""
    from openai import OpenAI

    from .config import get_settings

    s = get_settings()
    client = OpenAI(api_key=s.openai_api_key, base_url=s.openai_base_url)
    dims: dict = {} if s.embedding_dimensions == 1536 else {"dimensions": s.embedding_dimensions}
    out: list[list[float]] = []
    for i in range(0, len(texts), 96):
        resp = client.embeddings.create(model=s.embedding_model, input=texts[i : i + 96], **dims)
        out.extend(d.embedding for d in resp.data)
    return out
