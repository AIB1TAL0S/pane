import { describe, expect, it } from "vitest";
import { SUPPORTED_SUFFIXES, parseUpload } from "../lib/pdf";

const enc = new TextEncoder();

/** A minimal valid one-page PDF with `text` drawn in Helvetica. Ported from api/app/ingest.py#mini_pdf. */
function miniPdf(text: string): Uint8Array {
  const stream = enc.encode(`BT /F1 12 Tf 50 700 Td (${text}) Tj ET`);
  const objs = [
    enc.encode("<< /Type /Catalog /Pages 2 0 R >>"),
    enc.encode("<< /Type /Pages /Kids [3 0 R] /Count 1 >>"),
    enc.encode(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    ),
    enc.encode(`<< /Length ${stream.length} >>\nstream\n`),
    stream,
    enc.encode("\nendstream"),
    enc.encode("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"),
  ];
  // Objects 1,2,3,5,6 are standalone; object 4 is the three stream pieces.
  const bodies = [objs[0], objs[1], objs[2], concat(objs[3], objs[4], objs[5]), objs[6]];
  const parts: Uint8Array[] = [enc.encode("%PDF-1.4\n")];
  const offs: number[] = [];
  let len = parts[0].length;
  bodies.forEach((body, i) => {
    offs.push(len);
    const head = enc.encode(`${i + 1} 0 obj\n`);
    const tail = enc.encode("\nendobj\n");
    parts.push(head, body, tail);
    len += head.length + body.length + tail.length;
  });
  const xref = len;
  const xrefHead = enc.encode(`xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`);
  const xrefRows = enc.encode(offs.map((o) => `${o.toString().padStart(10, "0")} 00000 n \n`).join(""));
  const trailer = enc.encode(`trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return concat(...parts, xrefHead, xrefRows, trailer);
}

function concat(...chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

describe("parseUpload", () => {
  it("extracts text from a PDF", async () => {
    const pages = await parseUpload("doc.pdf", miniPdf("pdf body"));
    expect(pages).toEqual([{ page: 1, text: "pdf body" }]);
  });

  it("matches .pdf case-insensitively and on a bare filename", async () => {
    expect((await parseUpload("DOC.PDF", miniPdf("upper")))[0].text).toBe("upper");
    expect((await parseUpload(".pdf", miniPdf("bare name")))[0].text).toBe("bare name");
  });

  it("returns a single trimmed page for .txt and .md, replacing bad utf-8", async () => {
    expect(await parseUpload("notes.txt", enc.encode("  hello\n"))).toEqual([{ page: 1, text: "hello" }]);
    expect(await parseUpload("README.md", enc.encode("# Title"))).toEqual([{ page: 1, text: "# Title" }]);
    // "foo" + invalid byte 0xFF + "f": the decoder replaces the bad byte with U+FFFD.
    const bad = new Uint8Array([0x66, 0x6f, 0x6f, 0xff, 0x66]);
    expect((await parseUpload("x.txt", bad))[0].text).toBe("foo\uFFFD" + "f");
  });

  it("throws on unsupported types", async () => {
    await expect(parseUpload("doc.docx", enc.encode("PK"))).rejects.toThrow(
      "unsupported file type: use PDF, TXT or Markdown",
    );
    await expect(parseUpload("noext", enc.encode("x"))).rejects.toThrow("unsupported file type");
  });

  it("advertises the supported suffixes", () => {
    expect(SUPPORTED_SUFFIXES).toEqual([".pdf", ".txt", ".md"]);
  });
});
