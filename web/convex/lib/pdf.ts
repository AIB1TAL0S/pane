// Upload parsing for ingest. Imported only by `use node` actions (unpdf needs Node).

import { extractText, getDocumentProxy } from "unpdf";

export type PageText = { page: number; text: string };

export const SUPPORTED_SUFFIXES = [".pdf", ".txt", ".md"] as const;

/** One entry per page, 1-based and trimmed; a page with no text yields "". */
export async function parsePdf(bytes: Uint8Array): Promise<PageText[]> {
  const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: false });
  return text.map((t, i) => ({ page: i + 1, text: t.trim() }));
}

/** Pages of an uploaded file; throws for anything but PDF, TXT or Markdown. */
export async function parseUpload(filename: string, bytes: Uint8Array): Promise<PageText[]> {
  const name = filename.toLowerCase();
  if (name.endsWith(".pdf")) return parsePdf(bytes);
  if (name.endsWith(".txt") || name.endsWith(".md")) {
    return [{ page: 1, text: new TextDecoder("utf-8", { fatal: false }).decode(bytes).trim() }];
  }
  throw new Error("unsupported file type: use PDF, TXT or Markdown");
}
