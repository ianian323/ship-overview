// Shared (frontend + backend). Carrier names and tracking-number display format.
export namespace TrackingLabels {
  export type Kind = "711" | "family" | "tcat" | "other";
  export function kind(carrier: string | null | undefined): Kind {
    if (!carrier) return "other";
    if (/711|7-11|統一/.test(carrier)) return "711";
    if (/全家/.test(carrier)) return "family";
    if (/黑貓|tcat/i.test(carrier)) return "tcat";
    return "other";
  }
  export const carrierNames: Record<Kind, string> = { "711": "7-11", family: "全家", tcat: "黑貓", other: "其他物流" };
  /** 黑貓 numbers are shown as 0000-0000-0000, the way they are printed on the label. */
  export function format(number: string | null, k: Kind): string | null {
    if (!number) return null;
    return k === "tcat" && /^\d{12}$/.test(number) ? `${number.slice(0, 4)}-${number.slice(4, 8)}-${number.slice(8)}` : number;
  }
  export const statusText = { found: "已取得", unreadable: "無法辨識", no_label: "尚未產生托運單", error: "讀取失敗，下次更新會重試" } as const;
}
