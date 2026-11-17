// Shared (frontend + backend). The normalized shape of one live-stream session.
// Ragic is the only source of truth; this app only reads and displays.
import { HostConfig } from "./HostConfig";
export type LiveSession = {
  id: string;
  /** 直播場次代號，例如「晴晴1014示範主題B」 */
  code: string;
  /** 直播主：場次代號開頭、日期數字之前的文字，例如「晴晴」 */
  host: string | null;
  /** 主題：場次代號中日期數字之後、購物車代號之前的文字，例如「示範主題」 */
  topic: string | null;
  /** YYYY-MM-DD (Asia/Taipei) */
  date: string;
  /** 購物車，例如「B」 */
  cart: string | null;
  /** 注意事項（Ragic 備註） */
  notes: string | null;
};

export namespace LiveSessionTypes {
  export const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;
  /** Presentation-only host tone. Unknown hosts retain the existing neutral style. */
  export function hostTone(host: string | null): HostConfig.Tone | "other" {
    return HostConfig.tone(host);
  }
  /** 「晴晴1014示範主題B」→「晴晴」；開頭就是數字或找不到數字時回傳 null。 */
  export function hostFromCode(code: string) {
    const m = code.trim().match(/^(\D+?)\s*\d/);
    return m ? m[1].trim() || null : null;
  }
  /** 「晴晴1014示範主題B」+ 購物車「B」→「示範主題」。 */
  export function topicFromCode(code: string, cart: string | null) {
    const m = code.trim().match(/^\D*\d+\s*(.*)$/);
    let topic = (m ? m[1] : "").trim();
    const c = cart?.trim();
    if (c && topic.length > c.length && topic.toUpperCase().endsWith(c.toUpperCase())) topic = topic.slice(0, -c.length).trim();
    return topic || null;
  }
  /** 把 Ragic 備註的格式碼轉成純文字：[br][/br] 變換行，其他 [標籤] 全部移除。 */
  export function cleanNotes(raw: string | null) {
    if (!raw) return null;
    const text = raw
      .replace(/\[br\]\s*\[\/br\]/gi, "\n")
      .replace(/\[br\s*\/?\]/gi, "\n")
      .replace(/\[\/br\]/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/\[\/?[a-z]+(?:=[^\]]*)?\]/gi, "")
      .replace(/<\/?[a-z][^>]*>/gi, "")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text || null;
  }
  export function taipeiMonth(date = new Date()) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).format(date).slice(0, 7);
  }
  export function taipeiToday(date = new Date()) {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  }
  export function shiftMonth(month: string, delta: number) {
    const [y, m] = month.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + delta, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  }
}
