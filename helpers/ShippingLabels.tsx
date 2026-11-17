// Server-only. Reads ONLY the carrier tracking number from a WMS shipping-label PDF. NO AI is used.
// The label (with recipient name, phone and address) is downloaded into memory, read, and discarded:
// the PDF, its URL and any other text are never stored, logged or returned.
//   黑貓 : 12-digit number from the PDF text layer (*000000000000*, must agree); if the label is image-only,
//          from its barcodes (every 12-digit barcode must agree).
//   7-11 : CODE-128 barcode (20 chars) → 配送編號 = chars 7–9 + chars 13–20.
//   全家 : 訂單編號 = middle 3 digits of the 9-digit barcode + first 8 digits of the 16-digit barcode.
//          Verified on real labels (middle digits "163"); a label whose middle digits differ is NOT accepted.
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFRef, PDFString } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { BinaryBitmap, DecodeHintType, HybridBinarizer, MultiFormatReader, RGBLuminanceSource } from "@zxing/library";
import sharp from "sharp";
import { db } from "./db";
import { WmsReadProtocol } from "./WmsReadProtocol";
import { WmsInternalConfig } from "./WmsInternalConfig";
import { TrackingLabels } from "./TrackingLabels";

const GATEWAY = "https://edi-glink.800best.com/gateway/api/glink";
const MAX_PDF_BYTES = 8 * 1048576;
const FAMILY_VERIFIED_PREFIXES = new Set(["163"]);
type Status = "found" | "unreadable" | "no_label" | "error";
export type LabelResult = { status: Status; number: string | null; method: string | null; note: string | null };
type Gray = { w: number; h: number; gray: Uint8ClampedArray };
const rec = (v: unknown): Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};

/** Labels are only fetched from the WMS file store over HTTPS (guards against being pointed at other hosts). */
function allowedUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { const url = new URL(value); return url.protocol === "https:" && /(^|\.)aliyuncs\.com$/.test(url.hostname) ? url.toString() : null; } catch { return null; }
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(25_000), cache: "no-store" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_PDF_BYTES || !(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new Error("NOT_PDF");
  return bytes;
}

/** Reverses PNG predictors (Predictor ≥ 10). `bpp` = bytes per complete pixel, at least 1 (PNG rule for sub-byte depths). */
function unpredict(raw: Buffer, stride: number, h: number, bpp: number): Uint8Array | null {
  if (raw.length === (stride + 1) * h) {
    const rows = new Uint8Array(stride * h); let prev = new Uint8Array(stride);
    for (let y = 0; y < h; y++) {
      const type = raw[y * (stride + 1)]; const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)); const cur = new Uint8Array(stride);
      for (let i = 0; i < stride; i++) {
        const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        cur[i] = (line[i] + (type === 1 ? a : type === 2 ? b : type === 3 ? (a + b) >> 1 : type === 4 ? (pa <= pb && pa <= pc ? a : pb <= pc ? b : c) : 0)) & 255;
      }
      rows.set(cur, y * stride); prev = cur;
    }
    return rows;
  }
  return raw.length >= stride * h ? raw : null;
}

function ascii85(input: Buffer): Buffer {
  const text = input.toString("latin1").replace(/^\s*<~/, "").replace(/~>[\s\S]*$/, "").replace(/\s+/g, "");
  const out: number[] = []; let group: number[] = [];
  const flush = (count: number) => {
    while (group.length < 5) group.push(84);
    let value = 0; for (const c of group) value = value * 85 + c;
    const bytes = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    out.push(...bytes.slice(0, count)); group = [];
  };
  for (const ch of text) {
    if (ch === "z" && group.length === 0) { out.push(0, 0, 0, 0); continue; }
    const c = ch.charCodeAt(0) - 33; if (c < 0 || c > 84) continue;
    group.push(c); if (group.length === 5) flush(4);
  }
  if (group.length) flush(group.length - 1);
  return Buffer.from(out);
}

/** Gray value (0–255) of each palette entry for an /Indexed colour space (base RGB or Gray). */
function indexedPalette(cs: unknown, doc: PDFDocument): number[] | null {
  const arr = cs instanceof PDFArray ? cs : null;
  if (!arr || arr.get(0)?.toString() !== "/Indexed") return null;
  const baseRaw = arr.get(1); const base = (baseRaw instanceof PDFRef ? doc.context.lookup(baseRaw) : baseRaw)?.toString() ?? "";
  const n = /Gray/.test(base) ? 1 : /CMYK/.test(base) ? 4 : 3;
  const lookupRaw = arr.get(3); const lookup = lookupRaw instanceof PDFRef ? doc.context.lookup(lookupRaw) : lookupRaw;
  const bytes = lookup instanceof PDFHexString || lookup instanceof PDFString ? lookup.asBytes() : lookup instanceof PDFRawStream ? lookup.contents : null;
  if (!bytes) return null;
  const out: number[] = [];
  for (let i = 0; i + n - 1 < bytes.length; i += n) out.push(n === 1 ? bytes[i] : n === 4 ? 255 - Math.min(255, (bytes[i] * 299 + bytes[i + 1] * 587 + bytes[i + 2] * 114) / 1000 + bytes[i + 3]) : (bytes[i] * 299 + bytes[i + 1] * 587 + bytes[i + 2] * 114) / 1000);
  return out;
}

/** Colour components per pixel from the colour space; falls back to the decoded size when the space is unusual. */
function components(cs: unknown, doc: PDFDocument, rawLength: number, w: number, h: number, bpc: number): number {
  const resolved = cs instanceof PDFRef ? doc.context.lookup(cs) : cs;
  const name = resolved?.toString() ?? "";
  if (/DeviceGray|CalGray/.test(name) && !(resolved instanceof PDFArray && resolved.get(0)?.toString() === "/ICCBased")) return 1;
  if (/DeviceCMYK/.test(name)) return 4;
  if (resolved instanceof PDFArray && resolved.get(0)?.toString() === "/ICCBased") {
    const ref = resolved.get(1); const stream = ref instanceof PDFRef ? doc.context.lookup(ref) : ref;
    const n = stream instanceof PDFRawStream ? Number(String(stream.dict.get(PDFName.of("N")))) : NaN;
    if (n === 1 || n === 3 || n === 4) return n;
  }
  if (/DeviceRGB|CalRGB/.test(name)) return 3;
  const per = rawLength / Math.max(1, Math.ceil(w * bpc / 8) * h);
  return per >= 3.9 ? 4 : per >= 2.9 ? 3 : 1;
}

/** One embedded image as an 8-bit grayscale bitmap. Supports JPEG, and Flate images at 1/2/4/8 bits, gray/RGB/CMYK/indexed. */
async function decodeImage(o: PDFRawStream, doc: PDFDocument): Promise<Gray | null> {
  const get = (k: string) => o.dict.get(PDFName.of(k));
  const w = Number(String(get("Width"))), h = Number(String(get("Height")));
  // Filters may be chained, e.g. [ /ASCII85Decode /FlateDecode ].
  const filterObj = get("Filter");
  const filters = filterObj instanceof PDFArray ? filterObj.asArray().map(f => f.toString()) : filterObj ? [filterObj.toString()] : [];
  let data: Buffer = Buffer.from(o.contents);
  let last: string | undefined;
  for (const f of filters) {
    if (last) return null; // DCT/Flate must be the final image filter
    if (f === "/ASCII85Decode" || f === "/A85") data = ascii85(data);
    else if (f === "/ASCIIHexDecode" || f === "/AHx") { const hex = data.toString("latin1").split(">")[0].replace(/[^0-9a-f]/gi, ""); data = Buffer.from(hex.length % 2 ? hex + "0" : hex, "hex"); }
    else if (f === "/FlateDecode" || f === "/Fl" || f === "/DCTDecode" || f === "/DCT") last = f;
    else return null;
  }
  if (last === "/DCTDecode" || last === "/DCT") {
    const { data: px, info } = await sharp(data).greyscale().raw().toBuffer({ resolveWithObject: true });
    return { w: info.width, h: info.height, gray: new Uint8ClampedArray(px.buffer, px.byteOffset, px.length) };
  }
  if (last !== "/FlateDecode" && last !== "/Fl") return null;
  const imageMask = get("ImageMask")?.toString() === "true";
  const bpc = imageMask ? 1 : Number(String(get("BitsPerComponent") ?? 8));
  if (![1, 2, 4, 8].includes(bpc)) return null;
  const raw = inflateSync(data);
  const palette = imageMask ? null : indexedPalette(get("ColorSpace"), doc);
  const comps = imageMask || palette ? 1 : components(get("ColorSpace"), doc, raw.length, w, h, bpc);
  const stride = Math.ceil(w * comps * bpc / 8);
  const rows = unpredict(raw, stride, h, Math.max(1, Math.ceil(comps * bpc / 8)));
  if (!rows) return null;
  const max = (1 << bpc) - 1;
  const decode = get("Decode")?.toString().replace(/[[\]]/g, "").trim().split(/\s+/).map(Number);
  // ImageMask: by default sample 0 is painted (black), so only Decode [1 0] inverts.
  const inverted = imageMask ? !!(decode && decode[0] === 1) : !!(decode && decode[0] === 1 && decode[1] === 0 && comps === 1 && !palette);
  const gray = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * stride;
    for (let x = 0; x < w; x++) {
      let v: number;
      if (bpc === 8 && comps === 3) { const i = row + x * 3; v = (rows[i] * 299 + rows[i + 1] * 587 + rows[i + 2] * 114) / 1000; }
      else if (bpc === 8 && comps === 4) { const i = row + x * 4; v = 255 - Math.min(255, (rows[i] * 299 + rows[i + 1] * 587 + rows[i + 2] * 114) / 1000 + rows[i + 3]); }
      else if (comps === 1) {
        const bit = x * bpc; const sample = bpc === 8 ? rows[row + x] : (rows[row + (bit >> 3)] >> (8 - bpc - (bit & 7))) & max;
        v = palette ? palette[sample] ?? 255 : sample * 255 / max;
      } else return null;
      gray[y * w + x] = inverted ? 255 - v : v;
    }
  }
  return { w, h, gray };
}

/** Embedded images (largest first) as grayscale bitmaps. Labels can be multi-page, so every usable image is returned. */
async function grayImages(pdfBytes: Uint8Array, limit = 3): Promise<Gray[]> {
  const doc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const images = doc.context.enumerateIndirectObjects().map(([, o]) => o)
    .filter((o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype"))?.toString() === "/Image")
    .map(o => ({ o, w: Number(String(o.dict.get(PDFName.of("Width")))), h: Number(String(o.dict.get(PDFName.of("Height")))) }))
    .filter(i => i.w >= 200 && i.h >= 200 && i.w * i.h <= 12_000_000)
    .sort((a, b) => b.w * b.h - a.w * a.h);
  const out: Gray[] = [];
  for (const image of images) {
    if (out.length >= limit) break;
    try { const g = await decodeImage(image.o, doc); if (g) out.push(g); } catch { /* skip an image we cannot decode */ }
  }
  return out;
}

/** Every barcode found when scanning the whole image and overlapping horizontal strips at two heights.
 * One strip height alone cuts some barcodes in half (全家 C2C 16-digit code was missed at h/10, read at h/20). */
function barcodes({ w, h, gray }: Gray): string[] {
  const found = new Set<string>();
  const hints = new Map(); hints.set(DecodeHintType.TRY_HARDER, true);
  const reader = new MultiFormatReader(); reader.setHints(hints);
  const regions: [number, number, number, number][] = [[0, 0, w, h]];
  for (const parts of [10, 20]) {
    const strip = Math.round(h / parts);
    for (let y = 0; y + strip * 2 <= h; y += strip) regions.push([0, y, w, strip * 2], [0, y, Math.floor(w / 2), strip * 2], [Math.floor(w / 2), y, w - Math.floor(w / 2), strip * 2]);
  }
  for (const [x0, y0, rw, rh] of regions) {
    const crop = new Uint8ClampedArray(rw * rh);
    for (let y = 0; y < rh; y++) crop.set(gray.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + rw), y * rw);
    try { found.add(reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(crop, rw, rh)))).getText()); } catch { /* no barcode in this region */ }
  }
  return [...found];
}

async function allBarcodes(pdfBytes: Uint8Array): Promise<string[] | null> {
  const images = await grayImages(pdfBytes);
  if (!images.length) return null;
  return [...new Set(images.flatMap(barcodes))];
}

async function readTcat(pdfBytes: Uint8Array): Promise<LabelResult> {
  const pdf = await getDocumentProxy(pdfBytes.slice()); // pdf.js takes ownership of its buffer; keep ours for the image fallback
  const { text } = await extractText(pdf, { mergePages: true });
  const fromText = [...new Set([...String(text).matchAll(/\*(\d{12})\*/g)].map(m => m[1]))];
  if (fromText.length === 1) return { status: "found", number: fromText[0], method: "text", note: null };
  if (fromText.length > 1) return { status: "unreadable", number: null, method: "text", note: "托運單上出現多個不同號碼" };
  // Image-only label: use its barcodes.
  const codes = await allBarcodes(pdfBytes) ?? [];
  const fromBarcode = [...new Set(codes.map(t => t.replace(/[^0-9]/g, "")).filter(t => t.length === 12))];
  if (fromBarcode.length === 1) return { status: "found", number: fromBarcode[0], method: "barcode", note: null };
  return { status: "unreadable", number: null, method: "barcode", note: fromBarcode.length ? "條碼出現多個不同號碼" : "托運單上讀不到 12 碼托運單號" };
}

async function read711(pdfBytes: Uint8Array): Promise<LabelResult> {
  const codes = await allBarcodes(pdfBytes);
  if (!codes) return { status: "unreadable", number: null, method: "barcode", note: "托運單格式與預期不同" };
  const values = [...new Set(codes.filter(t => /^\d{6}[0-9A-Z]{3}[0-9A-Z]{3}\d{8}$/.test(t)).map(t => t.slice(6, 9) + t.slice(12)))];
  if (values.length === 1) return { status: "found", number: values[0], method: "barcode", note: null };
  if (values.length > 1) return { status: "unreadable", number: null, method: "barcode", note: "條碼出現多個不同號碼" };
  // Small 7-11 C2C labels carry only QR codes; their number layout is not verified yet, so nothing is guessed.
  return { status: "unreadable", number: null, method: "barcode", note: codes.length ? "此版型只有 QR code，配送編號規則尚未驗證" : "讀不到托運單條碼" };
}

/** 全家 QR code (fields separated by ||) holds the same 9- and 16-digit values as the two barcodes: the 16-digit field and the 9-digit field just before it. */
function familyFromQr(codes: string[]): { b9: string; b16: string } | null {
  const pairs = new Set<string>();
  for (const code of codes) {
    if (!code.includes("||")) continue;
    const fields = code.split("||").map(f => f.trim());
    const at = fields.findIndex(f => /^\d{16}$/.test(f));
    if (at > 0 && fields.filter(f => /^\d{16}$/.test(f)).length === 1 && /^\d{9}$/.test(fields[at - 1])) pairs.add(`${fields[at - 1]}|${fields[at]}`);
  }
  if (pairs.size !== 1) return null;
  const [b9, b16] = [...pairs][0].split("|");
  return { b9, b16 };
}

async function readFamily(pdfBytes: Uint8Array): Promise<LabelResult> {
  const codes = await allBarcodes(pdfBytes);
  if (!codes) return { status: "unreadable", number: null, method: "barcode", note: "托運單格式與預期不同" };
  let b16 = [...new Set(codes.filter(t => /^\d{16}$/.test(t)))];
  let b9 = [...new Set(codes.filter(t => /^\d{9}$/.test(t)))];
  const qr = familyFromQr(codes);
  if (qr) {
    // Barcodes and QR must agree when both are present; QR fills in a barcode the scan could not read.
    if ((b16.length && !b16.includes(qr.b16)) || (b9.length && !b9.includes(qr.b9))) return { status: "unreadable", number: null, method: "barcode", note: "條碼與 QR code 號碼不一致" };
    b16 = [qr.b16]; b9 = [qr.b9];
  }
  if (b16.length !== 1 || b9.length !== 1) return { status: "unreadable", number: null, method: "barcode", note: "讀不到完整條碼" };
  const prefix = b9[0].slice(3, 6);
  if (!FAMILY_VERIFIED_PREFIXES.has(prefix)) return { status: "unreadable", number: null, method: "barcode", note: "條碼格式與已驗證的樣本不同，需人工確認" };
  return { status: "found", number: prefix + b16[0].slice(0, 8), method: "barcode", note: null };
}

/** Reads one label. Never throws for label problems; returns a status instead. */
async function readLabel(url: string | null, carrier: string | null): Promise<LabelResult> {
  const kind = TrackingLabels.kind(carrier);
  if (!url) return { status: "no_label", number: null, method: null, note: null };
  if (kind === "other") return { status: "unreadable", number: null, method: null, note: "尚未支援這家物流的托運單" };
  try {
    const bytes = await download(url);
    return kind === "tcat" ? await readTcat(bytes) : kind === "711" ? await read711(bytes) : await readFamily(bytes);
  } catch (error) {
    console.error("label read failed", kind, error instanceof Error ? error.message.slice(0, 80) : "unknown");
    return { status: "error", number: null, method: null, note: "托運單下載或讀取失敗" };
  }
}

/** Asks WMS (read-only) for the label links of orders. Links are kept in memory only. */
async function labelLinks(input: { orderNumbers: string[] } | { extOrderNumbers: string[] }) {
  const partnerId = process.env.WMS_ACCESS_ID; const partnerKey = process.env.WMS_SECRET_KEY;
  if (!partnerId || !partnerKey) throw new Error("後端尚未設定 WMS 金鑰。");
  const { customerCode, warehouseCode } = WmsInternalConfig;
  let body: string;
  if ("orderNumbers" in input) body = WmsReadProtocol.batch({ partnerId, partnerKey, customerCode, warehouseCode, orderNumbers: input.orderNumbers, page: 1, pageSize: 100, withLabels: true });
  else {
    const bizData = JSON.stringify({ customerCode, warehouseCode, extOrderNumbers: input.extOrderNumbers, queryFile: true, ifNeedBatchInfo: false, page: 1, pageSize: 10, partnerId });
    body = new URLSearchParams({ bizData, sign: createHash("md5").update(bizData + partnerKey, "utf8").digest("hex"), serviceType: "GLINK_BATCH_QUERY_ORDER_NOTIFY", partnerId }).toString();
  }
  const response = await fetch(GATEWAY, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" }, body, redirect: "error", signal: AbortSignal.timeout(25_000), cache: "no-store" });
  const raw = await response.text();
  if (raw.length > 6 * 1048576) throw new Error("RESPONSE_TOO_LARGE");
  const root = rec(JSON.parse(raw));
  if (!response.ok || root.success !== true) throw new Error(`WMS rejected (HTTP ${response.status})`);
  return (Array.isArray(root.orderInfoList) ? root.orderInfoList : []).map(rec)
    .filter(row => row.customerCode === customerCode && row.warehouseCode === warehouseCode && typeof row.orderNumber === "string")
    .map(row => ({
      orderNumber: row.orderNumber as string, extOrderNumber: typeof row.extOrderNumber === "string" ? row.extOrderNumber : null, carrier: typeof row.carrier === "string" ? row.carrier : null,
      url: allowedUrl((Array.isArray(row.fileInfoList) ? row.fileInfoList.map(rec) : []).find(f => f.fileType === "SHIPPING_LABEL")?.fileUrl),
    }));
}

async function save(orderNumber: string, result: LabelResult) {
  await db.updateTable("wmsOrders").set(eb => ({
    trackingNumber: result.number, trackingMethod: result.method, trackingStatus: result.status, trackingNote: result.note,
    trackingCheckedAt: new Date(), trackingAttempts: eb("trackingAttempts", "+", 1),
  })).where("orderNumber", "=", orderNumber).execute();
}

/** Several label entries for one order → one stored result. Found numbers win; distinct numbers are all kept. */
function combine(list: LabelResult[]): LabelResult {
  const numbers = [...new Set(list.filter(r => r.status === "found" && r.number).map(r => r.number!))];
  if (numbers.length) return { status: "found", number: numbers.join(" / "), method: list.find(r => r.status === "found")!.method, note: numbers.length > 1 ? "WMS 有多張托運單" : null };
  const rank: Record<Status, number> = { unreadable: 0, error: 1, no_label: 2, found: -1 };
  return [...list].sort((a, b) => rank[a.status] - rank[b.status])[0];
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const i = next++; results[i] = await fn(items[i]); } }));
  return results;
}

/** Sync step: reads labels for a batch of outbound orders and stores only the tracking numbers. */
async function processOrders(orderNumbers: string[]): Promise<{ apiCalls: number; read: number; found: number }> {
  if (!orderNumbers.length) return { apiCalls: 0, read: 0, found: 0 };
  const links = await labelLinks({ orderNumbers });
  const returned = new Set(links.map(l => l.orderNumber));
  const results = await mapLimit(links, 4, async link => ({ orderNumber: link.orderNumber, result: await readLabel(link.url, link.carrier) }));
  // WMS can return the same order more than once (e.g. one entry with a label, one without). Save ONE combined result per
  // order; previously each entry was saved separately and the last one to finish could overwrite a found number.
  const byOrder = new Map<string, LabelResult[]>();
  for (const r of results) byOrder.set(r.orderNumber, [...(byOrder.get(r.orderNumber) ?? []), r.result]);
  let found = 0;
  for (const [orderNumber, list] of byOrder) {
    const combined = combine(list);
    if (combined.status === "found") found++;
    await save(orderNumber, combined);
  }
  for (const number of orderNumbers) if (!returned.has(number)) await save(number, { status: "no_label", number: null, method: null, note: "WMS 未回傳這張單" });
  return { apiCalls: 1, read: results.length, found };
}

/** Quick lookup: stored number first; otherwise read the label now (and store it when the order is already synced). */
async function forLookup(number: string): Promise<{ carrier: string | null; result: LabelResult }[]> {
  const stored = await db.selectFrom("wmsOrders").select(["orderNumber", "carrier", "trackingNumber", "trackingMethod", "trackingStatus", "trackingNote"])
    .where(eb => eb.or([eb("orderNumber", "=", number), eb("extOrderNumber", "=", number)])).execute();
  if (stored.length && stored.every(s => s.trackingStatus === "found")) return stored.map(s => ({ carrier: s.carrier, result: { status: "found", number: s.trackingNumber, method: s.trackingMethod, note: null } }));
  let links = await labelLinks({ orderNumbers: [number] });
  if (!links.length) links = (await labelLinks({ extOrderNumbers: [number] })).filter(l => l.extOrderNumber === number);
  const known = new Set(stored.map(s => s.orderNumber));
  return mapLimit(links, 2, async link => {
    const result = await readLabel(link.url, link.carrier);
    if (known.has(link.orderNumber)) await save(link.orderNumber, result);
    return { carrier: link.carrier, result };
  });
}

export const ShippingLabels = Object.freeze({ readLabel, processOrders, forLookup });
