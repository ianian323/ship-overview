// Server-only. Existing order items supply names; no extra API or invented mapping.
import { WmsResponseFields } from "./WmsResponseFields";
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
function direct(value: unknown): { name: string; nameSource: string } | null {
  const item = record(value);
  for (const field of WmsResponseFields.nameFields) {
    const candidate = item[field];
    if (typeof candidate !== "string" || !candidate.trim() || candidate.length > 512 || /[\u0000-\u001f]/.test(candidate) || !/\p{Script=Han}/u.test(candidate)) continue;
    if ([process.env.WMS_ACCESS_ID, process.env.WMS_SECRET_KEY].some(secret => !!secret && candidate.includes(secret))) continue;
    return { name: candidate.trim(), nameSource: field };
  }
  return null;
}
function index(items: unknown) {
  const result = new Map<string, { name: string; nameSource: string } | null>();
  if (!Array.isArray(items)) return result;
  for (const value of items.slice(0, 2000)) {
    const item = record(value); if (typeof item.sku !== "string" || !item.sku) continue;
    const found = direct(item); if (!found) continue;
    if (!result.has(item.sku)) result.set(item.sku, { ...found, nameSource: "items." + found.nameSource });
    else if (result.get(item.sku)?.name !== found.name) result.set(item.sku, null);
  }
  return result;
}
function resolve(item: unknown, names: ReturnType<typeof index>) {
  const found = direct(item); if (found) return found;
  const sku = record(item).sku;
  return typeof sku === "string" ? names.get(sku) ?? { name: null, nameSource: null } : { name: null, nameSource: null };
}
export const WmsProductNames = Object.freeze({ index, resolve, direct });