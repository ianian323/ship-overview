// Server-only. ===== Ragic 直播場次串接 =====
// 只讀以下四個欄位：直播場次代號、直播日期、購物車、備註（注意事項）。
// 直播主由場次代號開頭推得（例如「晴晴1014示範主題B」→「晴晴」）。
// 不讀取：直播主題、國內/國外，以及其他欄位。
// Ragic 一律唯讀：只用 GET 讀取，不新增、不修改、不刪除。
// API Key 存在 secret RAGIC_API_KEY、表單網址存在 RAGIC_SHEET_URL，只在後端使用。
import { LiveSessionTypes, type LiveSession } from "./LiveSessionTypes";

/** 例如 https://<server>.ragic.com/<account>/<tab>/<sheet>，不含查詢參數。 */
function sheetUrl() {
  return (process.env as unknown as Record<string, string | undefined>)["RAGIC_SHEET_URL"]?.trim().replace(/\/+$/, "");
}

/** Ragic 表單欄位名稱（與 Ragic 畫面上的標籤一致）。 */
const FIELDS = {
  code: "直播場次代號",
  date: "直播日期",
  cart: "購物車",
  notes: "備註",
} as const;

function apiKey() {
  return (process.env as unknown as Record<string, string | undefined>)["RAGIC_API_KEY"]?.trim();
}

export function isConfigured() {
  return !!apiKey() && !!sheetUrl();
}

function text(record: Record<string, unknown>, field: string) {
  const value = record[field];
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}
function normalizeDate(raw: string | null) {
  const m = raw?.match(/(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : null;
}

/** 讀取指定月份（YYYY-MM）的直播場次。 */
export async function fetchMonth(month: string): Promise<LiveSession[]> {
  return (await fetchMonths([month])).get(month) ?? [];
}

/** 一次讀取整張表，再依月份分組；避免每個月各打一次 Ragic（並行請求容易被限流而整月判定為無法核對）。 */
export async function fetchMonths(months: string[]): Promise<Map<string, LiveSession[]>> {
  const result = new Map<string, LiveSession[]>(months.map(m => [m, []]));
  if (!months.length) return result;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const all = await fetchAll();
      for (const s of all) result.get(s.date.slice(0, 7))?.push(s);
      return result;
    } catch (error) { lastError = error; await new Promise(r => setTimeout(r, 800 * (attempt + 1))); }
  }
  throw lastError;
}

async function fetchAll(): Promise<LiveSession[]> {
  const url = `${sheetUrl()}?api&v=3&limit=5000`;
  const response = await fetch(url, { headers: { Authorization: `Basic ${apiKey()}` } });
  if (!response.ok) throw new Error(`Ragic 回應 ${response.status}`);
  const body = (await response.json()) as Record<string, unknown>;
  if (body && typeof body === "object" && "status" in body && (body as { status?: unknown }).status === "ERROR") {
    throw new Error(`Ragic 錯誤：${String((body as { msg?: unknown }).msg ?? "未知")}`);
  }
  const sessions: LiveSession[] = [];
  for (const [id, value] of Object.entries(body)) {
    if (!value || typeof value !== "object" || id.startsWith("_")) continue;
    const record = value as Record<string, unknown>;
    const date = normalizeDate(text(record, FIELDS.date));
    if (!date) continue;
    const code = text(record, FIELDS.code) ?? "（未填場次代號）";
    const cart = text(record, FIELDS.cart);
    sessions.push({
      id: `ragic-${id}`,
      code,
      host: LiveSessionTypes.hostFromCode(code),
      topic: LiveSessionTypes.topicFromCode(code, cart),
      date,
      cart,
      notes: LiveSessionTypes.cleanNotes(text(record, FIELDS.notes)),
    });
  }
  return sessions.sort((a, b) => (a.date + (a.cart ?? "") + a.code).localeCompare(b.date + (b.cart ?? "") + b.code));
}

/** 示範資料：尚未設定 API Key 時使用，畫面上一律標示「示範資料」。 */
export function demoMonth(month: string): LiveSession[] {
  const day = (d: number) => `${month}-${String(d).padStart(2, "0")}`;
  const mmdd = (d: number) => `${month.slice(5)}${String(d).padStart(2, "0")}`;
  const make = (id: string, host: string, d: number, topic: string, cart: string, notes: string | null): LiveSession =>
    ({ id, code: `${host}${mmdd(d)}${topic}${cart}`, host, topic, date: day(d), cart, notes });
  return [
    make("demo-1", "示範甲", 6, "DEMO新品", "A", "示範：滿千免運。中午 12 點前結單。"),
    make("demo-2", "示範乙", 14, "DEMO回饋", "B", "示範：限量商品需另外標記出貨順序。"),
    make("demo-3", "示範丙", 14, "DEMO清倉", "C", null),
    make("demo-4", "示範甲", 25, "DEMO加碼", "A", "示範：贈品數量待確認。"),
  ];
}
