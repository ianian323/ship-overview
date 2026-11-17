import { useState } from "react";
import { Button } from "./Button";
import { Copy } from "lucide-react";
import type { OutputType } from "../endpoints/wms-diagnose_POST.schema";
import styles from "./WmsLookupPanel.module.css";
export function WmsDiagnosticReport({ report }: { report: OutputType }) {
  const [copyStatus, setCopyStatus] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(report.vendorRequest); setCopyStatus("診斷摘要已複製"); }
    catch { setCopyStatus("無法自動複製，請從下方文字框選取摘要。"); }
  }
  return <section className={styles.report} aria-label="WMS 排錯結果" aria-live="polite">
    <h3>一次排錯結果</h3><p>{report.conclusion}</p>
    <p className={styles.hint}>查詢編號：{report.context.number} · {report.context.environment === "production" ? "正式環境" : "測試環境"}</p>
    <ul>{report.checks.map(check => <li key={check.id}><strong>{check.label}：</strong>{check.ok ? "通過" : check.code === "WMS_NOT_FOUND" ? "未回傳此單" : "未通過"}{check.vendorCode ? `（WMS ${check.vendorCode}）` : ""}</li>)}</ul>
    {report.requiredInfo.length > 0 && <><h4>仍需要確認的資料</h4><ol>{report.requiredInfo.map(item => <li key={item}>{item}</li>)}</ol></>}
    <details className={styles.diagnostics}><summary>查看與複製完整診斷摘要</summary><p>僅包含查詢條件、結果代碼與排錯問題；不包含金鑰、簽名、收件人姓名、電話或地址。</p><Button type="button" variant="outline" onClick={() => void copy()}><Copy size={15}/>複製診斷摘要</Button><p role="status">{copyStatus}</p><label htmlFor="wms-diagnostic-text">診斷內容</label><textarea id="wms-diagnostic-text" readOnly rows={12} value={report.vendorRequest}/></details>
  </section>;
}