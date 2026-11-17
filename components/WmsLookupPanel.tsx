import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Input } from "./Input";
import { Button } from "./Button";
import { Search, AlertCircle } from "lucide-react";
import { postWmsLookup, WmsLookupError, type OutputType } from "../endpoints/wms-lookup_POST.schema";
import { postRelatedOrders, type OutputType as RelatedOutput } from "../endpoints/related-orders_POST.schema";
import { WmsResultView } from "../helpers/WmsResultView";
import { WmsQueryTrace } from "../helpers/WmsQueryTrace";
import { WmsLookupResult } from "./WmsLookupResult";
import { WmsQueryProgress } from "./WmsQueryProgress";
import { WmsQueryLog } from "./WmsQueryLog";
import styles from "./WmsLookupPanel.module.css";
import relatedStyles from "./RelatedOrders.module.css";
type Outcome = { result: OutputType; view: ReturnType<typeof WmsResultView.prepare>; number: string };
export function WmsLookupPanel({ className }: { className?: string }) {
  const [number, setNumber] = useState("");
  const [loading, setLoading] = useState(false);
  const [phase, setPhase] = useState<WmsQueryTrace.Stage>("WMS_CONNECTION");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [queryLog, setQueryLog] = useState<{ trace: WmsQueryTrace.Report; number: string; durationMs: number } | null>(null);
  const [error, setError] = useState("");
  const [related, setRelated] = useState<RelatedOutput | null>(null);
  const [relatedError, setRelatedError] = useState("");
  const controller = useRef<AbortController | null>(null);
  const sequence = useRef(0);
  useEffect(() => () => { sequence.current += 1; controller.current?.abort(); }, []);
  function clear() { sequence.current += 1; controller.current?.abort(); setLoading(false); setOutcome(null); setQueryLog(null); setError(""); setRelated(null); setRelatedError(""); }
  const [searchParams] = useSearchParams();
  const requested = searchParams.get("order");
  useEffect(() => {
    // Opened from 出貨進度 with ?order=<number>: fill in and run the lookup once.
    if (requested && /^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/.test(requested)) { setNumber(requested); void run(requested); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested]);
  async function lookup(event: FormEvent) {
    event.preventDefault();
    await run(number.trim());
  }
  async function run(submitted: string, direct = false) {
    const localTrace = WmsQueryTrace.create();
    localTrace.add("REQUEST", "success", "接收到訂單編號");
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/.test(submitted)) { localTrace.add("REQUEST", "error", "訂單編號格式不正確", { code: "INVALID_ORDER" }); setError("請輸入有效的訂單編號。"); setOutcome(null); setQueryLog({ trace: localTrace.finish(), number: submitted, durationMs: 0 }); return; }
    controller.current?.abort(); const current = new AbortController(); controller.current = current; const id = ++sequence.current;
    const started = performance.now();
    setLoading(true); setError(""); setOutcome(null); setQueryLog(null); setPhase("WMS_CONNECTION"); if (!direct) { setRelated(null); setRelatedError(""); }
    const timeout = setTimeout(() => current.abort(), 30000);
    const onPhase = (stage: WmsQueryTrace.Stage) => { if (id === sequence.current) setPhase(stage); };
    try {
      if (!direct) {
        try {
          const matches = await postRelatedOrders({ term: submitted }, { signal: current.signal });
          if (id !== sequence.current) return;
          setRelated(matches);
          const exact = matches.groups.some(group => group.number.toLowerCase() === submitted.toLowerCase() || group.shipments.some(shipment => shipment.orderNumber.toLowerCase() === submitted.toLowerCase() || shipment.externalNumber?.toLowerCase() === submitted.toLowerCase()));
          if (matches.groups.length && !exact) return;
        } catch (searchError) {
          if (current.signal.aborted) throw searchError;
          if (id !== sequence.current) return;
          setRelatedError(searchError instanceof Error ? searchError.message : "相關出庫單搜尋暫時無法使用。");
        }
      }
      const data = await postWmsLookup({ number: submitted }, { signal: current.signal }, onPhase);
      const view = WmsResultView.prepare(data, onPhase);
      if (id !== sequence.current) return;
      setOutcome({ result: data, view, number: submitted });
      if (!data.trace) localTrace.add("RESULT", "warning", "來源未提供細分階段日誌");
      setQueryLog({ trace: data.trace ?? localTrace.finish(), number: submitted, durationMs: performance.now() - started });
    } catch (problem) {
      if (id !== sequence.current) return;
      const timedOut = current.signal.aborted;
      setError(timedOut ? "查詢逾時，請重試。" : problem instanceof WmsLookupError ? problem.message : "目前無法連接查詢服務，請稍後再試。");
      localTrace.add("REQUEST", "error", timedOut ? "尚未取得查詢服務回覆，無法確認 WMS 完成階段" : "查詢服務連線或回覆失敗", { code: timedOut ? "CLIENT_TIMEOUT" : "CLIENT_REQUEST_FAILED" });
      setQueryLog({ trace: problem instanceof WmsLookupError && problem.trace ? problem.trace : localTrace.finish(), number: submitted, durationMs: performance.now() - started });
    } finally { clearTimeout(timeout); if (id === sequence.current) setLoading(false); }
  }
  return <section className={`${styles.panel} ${className ?? ""}`} aria-label="訂單查詢"><form onSubmit={lookup}><label htmlFor="wms-number">訂單編號</label><div className={styles.search}><Input id="wms-number" value={number} onChange={e => { clear(); setNumber(e.target.value); }} placeholder="輸入訂單編號" maxLength={64} required autoComplete="off" spellCheck={false} disabled={loading}/><Button className={styles.primary} type="submit" disabled={loading || !number.trim()}><Search size={17}/>{loading ? "查詢中" : "查詢"}</Button></div></form>
    {loading && <WmsQueryProgress phase={phase}/>}
    {relatedError && <p className={styles.hint} role="status">{relatedError} 仍可查詢單張 WMS 出庫單。</p>}
    {related && related.groups.length > 0 && <section className={relatedStyles.related} aria-label="相關出庫單"><h2>相關出庫單</h2><p>依已同步的外部訂單編號模糊搜尋；每張 WMS 出庫單分開列示，補寄註記以倉庫原有編號為準。</p>
      {related.groups.map(group => <div className={relatedStyles.relatedGroup} key={group.number}><h3>{group.number}</h3><span>共 {group.shipments.length} 張出庫單</span><ul>{group.shipments.map(shipment => <li key={shipment.orderNumber}><div><strong>{shipment.relation}</strong><code>{shipment.orderNumber}</code><small>外部編號：{shipment.externalNumber ?? "未提供"}</small><small>狀態：{shipment.status ?? shipment.stage ?? "未提供"}{shipment.shippedAt ? `・發貨 ${new Date(shipment.shippedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei" })}` : ""}</small></div><Button type="button" variant="outline" onClick={() => void run(shipment.orderNumber, true)} disabled={loading}>查看即時明細</Button></li>)}</ul></div>)}
      {related.hasMore && <p className={styles.hint}>符合條件的單據較多，請輸入更完整的編號縮小範圍。</p>}
      <p className={styles.hint}>同號相關出庫單不代表整筆訂單已全部出貨，請逐張確認商品與物流資訊。</p></section>}
    {error && <div role="alert" className={styles.alert}><AlertCircle size={18}/><div><strong>查詢尚未完成</strong><p>{error}</p></div></div>}
    {outcome && (outcome.result.ok ? <WmsLookupResult key={outcome.result.queriedAt} number={outcome.number} result={outcome.result} view={outcome.view}/> : <div role="alert" className={styles.alert}><AlertCircle size={18}/><div><strong>{outcome.result.code === "WMS_NOT_FOUND" ? "WMS 未回傳對應訂單" : "目前無法取得訂單"}</strong><p>{outcome.result.code === "WMS_NOT_FOUND" ? "已完成編號比對，WMS 未回傳資料；這不代表訂單不存在，也無法據此判斷缺貨。若 ERP 因缺貨尚未下發 WMS，此頁可能查不到。請核對編號與 ERP 下發紀錄。" : "查詢未能完成，請查看下方日誌確認錯誤階段。"}</p></div></div>)}
    {queryLog && <WmsQueryLog {...queryLog} result={outcome?.result}/>}
  </section>;
}