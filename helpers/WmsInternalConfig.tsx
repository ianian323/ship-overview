// Server-only tenant binding. Never import into frontend code or shared schemas.
// Values come from backend secrets so no customer or warehouse code is committed to the repository.
// Getters are read at call time, so `{ ...WmsInternalConfig }` always reflects the current environment.
function required(name: "WMS_CUSTOMER_CODE" | "WMS_WAREHOUSE_CODE"): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} 尚未設定，請在後端環境變數中設定。`);
  return value;
}
export const WmsInternalConfig = Object.freeze({
  get customerCode(): string { return required("WMS_CUSTOMER_CODE"); },
  get warehouseCode(): string { return required("WMS_WAREHOUSE_CODE"); },
  get environment(): "production" | "test" { return process.env.WMS_ENVIRONMENT?.trim() === "test" ? "test" : "production"; },
});
