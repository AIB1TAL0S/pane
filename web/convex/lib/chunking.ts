// Split pages into chunks on paragraph boundaries, never across pages.
// Ported exactly from api/app/ingest.py (`chunk_pages`, `_fit`).

// ~4 chars per token is the usual English estimate; we target ~500 tokens.
export const TARGET_TOKENS = 500;
export const CHARS_PER_TOKEN = 4;
export const TARGET_CHARS = TARGET_TOKENS * CHARS_PER_TOKEN; // 2000
export const HARD_CAP_CHARS = TARGET_CHARS * 2; // a single chunk never exceeds this

const PARA_SPLIT = /\n\s*\n/;
const SENTENCE_SPLIT = /(?<=[.!?])\s+/;

export type PageText = { page: number; text: string };

/**
 * Split on paragraph boundaries, never across pages.
 *
 * Paragraphs up to TARGET_CHARS are greedily packed together. A paragraph longer
 * than HARD_CAP_CHARS is split on sentence ends (then hard-cut as a last resort).
 */
export function chunkPages(pages: PageText[]): PageText[] {
  const out: PageText[] = [];
  for (const p of pages) {
    if (!p.text) continue;
    let buf = "";
    for (const raw of p.text.split(PARA_SPLIT)) {
      const para = raw.trim();
      if (!para) continue;
      for (const piece of fit(para)) {
        if (buf && buf.length + piece.length + 2 > TARGET_CHARS) {
          out.push({ page: p.page, text: buf });
          buf = "";
        }
        buf = buf ? `${buf}\n\n${piece}` : piece;
      }
    }
    if (buf) out.push({ page: p.page, text: buf });
  }
  return out;
}

function fit(para: string): string[] {
  if (para.length <= HARD_CAP_CHARS) return [para];
  // Oversized paragraph: break at sentence ends, keeping sentences intact.
  const sentences = para.split(SENTENCE_SPLIT);
  const pieces: string[] = [];
  let buf = "";
  for (let s of sentences) {
    s = s.trim();
    if (!s) continue;
    while (s.length > HARD_CAP_CHARS) {
      // pathological: no punctuation
      pieces.push(s.slice(0, HARD_CAP_CHARS));
      s = s.slice(HARD_CAP_CHARS);
    }
    if (buf && buf.length + s.length + 1 > TARGET_CHARS) {
      pieces.push(buf);
      buf = "";
    }
    buf = buf ? `${buf} ${s}` : s;
  }
  if (buf) pieces.push(buf);
  return pieces;
}
