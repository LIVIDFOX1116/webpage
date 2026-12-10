/* ════════════════════════════════════════
   CHAT ATTACHMENTS -- images, PDFs and text documents sent to TIVI.
   The browser sends each file as { name, kind, mediaType, data } where
   data is base64 (images, PDFs) or plain text (text files). This module
   validates them and pulls the text out of PDFs, so providers that can't
   read PDFs natively (OpenAI chat, LM Studio, Ollama) still see the
   content. Claude gets the original PDF as a document block instead.
════════════════════════════════════════ */

export const LIMITS = {
  maxFiles: 5,
  imageBytes: 5 * 1024 * 1024,   // after the browser downsizes it
  pdfBytes: 20 * 1024 * 1024,
  textChars: 500_000,
};
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

const b64Bytes = (b64) => Math.floor((b64.length * 3) / 4);

/** Validate the raw list from the request. Returns { attachments } or { error }. */
export function validateAttachments(raw) {
  if (raw == null) return { attachments: [] };
  if (!Array.isArray(raw)) return { error: "Attachments must be a list." };
  if (raw.length > LIMITS.maxFiles) return { error: `You can attach up to ${LIMITS.maxFiles} files at a time.` };
  const out = [];
  for (const a of raw) {
    const name = String(a?.name || "file").slice(0, 200);
    if (a?.kind === "image") {
      if (!IMAGE_TYPES.includes(a.mediaType)) return { error: `"${name}" isn't a supported image (PNG, JPEG, WebP or GIF).` };
      if (typeof a.data !== "string" || !a.data) return { error: `"${name}" is empty.` };
      if (b64Bytes(a.data) > LIMITS.imageBytes) return { error: `"${name}" is too large (max 5 MB per image).` };
      out.push({ kind: "image", name, mediaType: a.mediaType, data: a.data });
    } else if (a?.kind === "pdf") {
      if (typeof a.data !== "string" || !a.data) return { error: `"${name}" is empty.` };
      if (b64Bytes(a.data) > LIMITS.pdfBytes) return { error: `"${name}" is too large (max 20 MB per PDF).` };
      out.push({ kind: "pdf", name, mediaType: "application/pdf", data: a.data });
    } else if (a?.kind === "text") {
      if (typeof a.data !== "string") return { error: `"${name}" couldn't be read as text.` };
      if (a.data.length > LIMITS.textChars) return { error: `"${name}" is too long (max ${LIMITS.textChars.toLocaleString()} characters).` };
      out.push({ kind: "text", name, data: a.data });
    } else {
      return { error: `"${name}" isn't a supported file type. Attach images, PDFs or text files.` };
    }
  }
  return { attachments: out };
}

let pdfjsPromise = null;
async function pdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjsPromise;
}

/** Extract a PDF's text layer, page by page. Scanned PDFs have none. */
export async function extractPdfText(base64) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ data: new Uint8Array(Buffer.from(base64, "base64")), useSystemFonts: true, isEvalSupported: false }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rows = new Map();
    for (const it of tc.items) {
      if (!("str" in it)) continue;
      const y = Math.round(it.transform[5]);
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push(it);
    }
    const text = [...rows.entries()].sort((a, b) => b[0] - a[0])
      .map(([, its]) => its.sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str).join(" ").trim())
      .filter(Boolean).join("\n");
    pages.push(`--- page ${p} ---\n${text}`);
  }
  const all = pages.join("\n\n");
  return { text: all, pages: doc.numPages, hasText: all.replace(/--- page \d+ ---/g, "").trim().length > 20 };
}

/** For providers without native PDF support: add .text to each PDF. */
export async function addPdfText(attachments) {
  for (const a of attachments) {
    if (a.kind !== "pdf" || a.text !== undefined) continue;
    try {
      const r = await extractPdfText(a.data);
      a.text = r.hasText ? r.text : null;
      a.pages = r.pages;
    } catch {
      a.text = null;
    }
  }
  return attachments;
}

/** OpenAI-style (also LM Studio) messages: images as data-URL image_url
 *  parts, documents inlined as text, on the last user message. */
export function withOpenAIAttachments(messages, attachments, { maxChars } = {}) {
  if (!attachments || !attachments.length) return messages;
  const last = messages[messages.length - 1];
  const docs = attachmentsAsText(attachments, { maxChars });
  const text = `${docs ? docs + "\n\n" : ""}[Attached: ${attachments.map(a => a.name).join(", ")}]\n\n${last.content}`;
  const images = attachments.filter(a => a.kind === "image");
  const content = images.length
    ? [{ type: "text", text }, ...images.map(a => ({ type: "image_url", image_url: { url: `data:${a.mediaType};base64,${a.data}` } }))]
    : text;
  return [...messages.slice(0, -1), { role: "user", content }];
}

/** Ollama messages: images go in a separate `images` array of base64. */
export function withOllamaAttachments(messages, attachments, { maxChars } = {}) {
  if (!attachments || !attachments.length) return messages;
  const last = messages[messages.length - 1];
  const docs = attachmentsAsText(attachments, { maxChars });
  const images = attachments.filter(a => a.kind === "image").map(a => a.data);
  const msg = { role: "user", content: `${docs ? docs + "\n\n" : ""}[Attached: ${attachments.map(a => a.name).join(", ")}]\n\n${last.content}` };
  if (images.length) msg.images = images;
  return [...messages.slice(0, -1), msg];
}

/** Recognise "this model can't take images" errors from local servers. */
export function isNoVisionError(msg) {
  return /vision|image|multimodal|mmproj|clip/i.test(String(msg || ""));
}

/**
 * Text form of the non-image attachments, for providers that take plain
 * text. `maxChars` (local models with small context windows) cuts long
 * content, and says so in the text so the model and the user know.
 */
export function attachmentsAsText(attachments, { maxChars = Infinity } = {}) {
  const parts = [];
  let budget = maxChars;
  for (const a of attachments) {
    if (a.kind === "image") continue;
    let body;
    if (a.kind === "pdf" && a.text == null) {
      body = "(This PDF has no text layer -- it's probably scanned. Ask the user to attach it as an image/screenshot, or use Claude, which can read scanned PDFs.)";
    } else {
      body = a.kind === "pdf" ? a.text : a.data;
    }
    if (body.length > budget) {
      body = `${body.slice(0, Math.max(0, budget))}\n[... cut: only the first ${Math.max(0, budget).toLocaleString()} of ${body.length.toLocaleString()} characters fit in this model's context. Tell the user the rest was not read.]`;
    }
    budget -= body.length;
    parts.push(`<attached_file name="${a.name.replace(/"/g, "'")}">\n${body}\n</attached_file>`);
  }
  return parts.join("\n\n");
}
