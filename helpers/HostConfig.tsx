// Shared (frontend + backend). The live-stream hosts this deployment knows about.
// Public repository ships with demo hosts; replace them with your own hosts before deploying.
//
// - name:      canonical host name, also the prefix of Ragic session codes (e.g. 「晴晴1014示範主題B」)
// - aliases:   other spellings that appear in inbound-order notes / session codes (short marks such as「晴」)
// - skuPrefix: SKU prefix that encodes this host plus the live date, e.g. Z261002-11 → 2026-10-02
// - tone:      presentation colour slot used by the live-schedule calendar ("a" | "b")
export namespace HostConfig {
  export type Tone = "a" | "b";
  export type Host = { name: string; aliases: string[]; skuPrefix: string; tone: Tone };

  export const hosts: readonly Host[] = Object.freeze([
    { name: "晴晴", aliases: ["晴"], skuPrefix: "Z", tone: "a" },
    { name: "星星", aliases: ["星"], skuPrefix: "XY", tone: "b" },
  ]);

  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  /** Every spelling, longest first so 「晴晴」 wins over 「晴」 in alternations. */
  export const spellings: readonly string[] = hosts.flatMap(host => [host.name, ...host.aliases]).sort((a, b) => b.length - a.length);
  /** Regex source matching any host spelling, e.g. 「晴晴|星星|晴|星」. */
  export const pattern = spellings.map(escape).join("|");
  /** Regex source matching only the short marks used in product names, e.g. 「晴|星」. */
  export const markPattern = hosts.flatMap(host => host.aliases).map(escape).join("|");

  /** Canonical host name for any known spelling; unknown values are returned trimmed and unchanged. */
  export function normalize(value: string): string;
  export function normalize(value: string | null): string | null;
  export function normalize(value: string | null): string | null {
    if (value === null) return null;
    const v = value.trim();
    return hosts.find(host => host.name === v || host.aliases.includes(v))?.name ?? v;
  }
  export function bySkuPrefix(prefix: string): string | null {
    return hosts.find(host => host.skuPrefix === prefix)?.name ?? null;
  }
  export function tone(host: string | null): Tone | "other" {
    if (!host) return "other";
    const name = normalize(host);
    return hosts.find(h => h.name === name)?.tone ?? "other";
  }
  /** 「晴晴或星星」 for user-facing hints. */
  export const namesText = hosts.map(host => host.name).join("或");
}
