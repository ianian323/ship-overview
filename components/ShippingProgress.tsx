import { useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock3, Search, X } from "lucide-react";
import { Input } from "./Input";
import { Button } from "./Button";
import { Skeleton } from "./Skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./Select";
import { WmsQueries } from "../helpers/WmsQueries";
import { WmsStageLabels } from "../helpers/WmsStageLabels";
import { WmsResultView } from "../helpers/WmsResultView";
import { TrackingLabels } from "../helpers/TrackingLabels";
import type { InputType } from "../endpoints/shipping-orders_POST.schema";
import { SyncButton, SyncStatusPanel } from "./SyncControls";
import { useSyncRunner } from "../helpers/useSyncRunner";
import styles from "./ShippingProgress.module.css";

type View = InputType["view"];
type Period = "all" | "today" | "3" | "7" | "30";
function taipeiDay(offsetDays = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - offsetDays * 86_400_000));
}
function range(period: Period) {
  if (period === "all") return {};
  if (period === "today") return { from: taipeiDay(), to: taipeiDay() };
  return { from: taipeiDay(Number(period) - 1), to: taipeiDay() };
}
const views: { id: View; label: string }[] = [
  { id: "open", label: "處理中" }, { id: "shipped", label: "已發貨" }, { id: "held", label: "掛起" }, { id: "cancelled", label: "已取消" }, { id: "all", label: "全部" },
];
const fmt = (value: string | null) => value ? WmsResultView.time(value) : "—";
type SortField = "created" | "days" | "stage_changed";
function SortHead({ field, label, numeric = false, sort, onToggle }: { field: SortField; label: string; numeric?: boolean; sort: InputType["sort"]; onToggle: (field: SortField) => void }) {
  const active = sort.startsWith(field + "_");
  return <th className={numeric ? styles.num : undefined}><button type="button" className={styles.sortHead} data-active={active} onClick={() => onToggle(field)} aria-label={`${label}，切換排序`}><span>{label}</span><i>{sort === `${field}_asc` ? <ChevronUp/> : sort === `${field}_desc` ? <ChevronDown/> : <><ChevronUp/><ChevronDown/></>}</i></button></th>;
}

export function ShippingProgress({ className }: { className?: string }) {
  const navigate = useNavigate();
  const runner = useSyncRunner();
  const [view, setView] = useState<View>("open");
  const [stage, setStage] = useState<string | undefined>();
  const [period, setPeriod] = useState<Period>("all");
  const [dateField, setDateField] = useState<"created" | "shipped">("created");
  const [draft, setDraft] = useState({ keyword: "", sku: "" });
  const [applied, setApplied] = useState({ keyword: "", sku: "" });
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<InputType["sort"]>("days_desc");
  const input = useMemo<InputType>(() => ({ view, page, sort, ...(stage ? { stage } : {}), ...(period !== "all" ? { dateField, ...range(period) } : {}), ...(applied.keyword ? { keyword: applied.keyword } : {}), ...(applied.sku ? { sku: applied.sku } : {}) }), [view, stage, period, dateField, applied, page, sort]);
  const query = WmsQueries.useShippingOrders(input);
  const data = query.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const counts: Record<View, number | undefined> = { open: data?.summary.open, shipped: data?.summary.shipped, held: data?.summary.held, cancelled: data?.summary.cancelled, all: data?.summary.all };
  function choose(next: View) { setView(next); setStage(undefined); setPage(1); }
  function submit(event: FormEvent) { event.preventDefault(); setApplied({ keyword: draft.keyword.trim(), sku: draft.sku.trim() }); setPage(1); }
  function reset() { setDraft({ keyword: "", sku: "" }); setApplied({ keyword: "", sku: "" }); setPeriod("all"); setStage(undefined); setPage(1); }
  const filtered = !!(applied.keyword || applied.sku || period !== "all" || stage);
  function toggleSort(field: SortField) {
    setSort(current => current === `${field}_asc` ? `${field}_desc` : `${field}_asc` as InputType["sort"]);
    setPage(1);
  }

  if (query.isError && !data) return <div className={`${styles.notice} ${className ?? ""}`} role="alert"><AlertTriangle size={18}/><div><strong>無法讀取出貨進度</strong><p>{query.error instanceof Error ? query.error.message : "請稍後再試。"}</p><Button type="button" variant="outline" onClick={() => void query.refetch()}>重試</Button></div></div>;
  if (data && !data.lastUpdatedAt) return <div className={`${styles.empty} ${className ?? ""}`}><Clock3 size={28}/><h2>尚未建立出貨資料</h2><p>按下「更新資料」，系統會讀取 WMS 過去 30 天的訂單，第一次約需 3–5 分鐘。</p><SyncButton runner={runner}/><SyncStatusPanel runner={runner}/></div>;

  return <section className={`${styles.wrap} ${className ?? ""}`} aria-label="出貨進度">
    <div className={styles.toolbar}>
      <div className={styles.freshness}>
        <span><Clock3 size={14}/>資料更新時間：{data?.lastUpdatedAt ? <b>{fmt(data.lastUpdatedAt)}</b> : <Skeleton style={{ width: 110, height: 14 }}/>}</span>
        <span>範圍：已下發到 WMS 的訂單{data?.coverageFrom ? `（自 ${fmt(data.coverageFrom).slice(0, 10)} 起）` : ""}。尚未下發的訂單不會出現在這裡。</span>
      </div>
      <SyncButton runner={runner}/>
    </div>
    <SyncStatusPanel runner={runner}/>
    {query.isError && <div className={styles.notice} role="alert"><AlertTriangle size={18}/><div><strong>目前的篩選查詢失敗</strong><p>{query.error instanceof Error ? query.error.message : "請稍後再試。"} 畫面若仍有訂單，顯示的是上一次成功查詢的結果。</p><Button type="button" variant="outline" onClick={() => void query.refetch()}>重試查詢</Button></div></div>}

    <p className={styles.footnote}>以下為全部已同步資料的 WMS 單數，不隨下方篩選變動。同一原始訂單拆單後可計為多張，不代表原始訂單總數或整單已完成。</p>
    <div className={styles.cards} role="tablist" aria-label="訂單狀態">
      {views.map(item => <button key={item.id} role="tab" aria-selected={view === item.id} className={styles.card} data-active={view === item.id} data-tone={item.id} onClick={() => choose(item.id)}>
        <span>{item.label}</span>
        <strong>{counts[item.id] === undefined ? <Skeleton style={{ width: 48, height: 26 }}/> : counts[item.id]!.toLocaleString()}</strong>
      </button>)}
    </div>

    {view === "open" && !!data?.summary.openByStage.length && <div className={styles.stages} aria-label="處理中的階段">
      <button className={styles.stage} data-active={!stage} onClick={() => { setStage(undefined); setPage(1); }}>全部階段</button>
      {data.summary.openByStage.map(item => <button key={item.stage ?? "none"} className={styles.stage} data-active={stage === item.stage} disabled={!item.stage} onClick={() => { setStage(item.stage ?? undefined); setPage(1); }}>{WmsStageLabels.stageLabel(item.stage)}<b>{item.count}</b></button>)}
    </div>}

    <form className={styles.filters} onSubmit={submit}>
      <label className={styles.field}><span>訂單或托運單號</span><Input value={draft.keyword} onChange={e => setDraft(d => ({ ...d, keyword: e.target.value }))} placeholder="部分號碼即可" maxLength={64} autoComplete="off" spellCheck={false}/></label>
      <label className={styles.field}><span>SKU</span><Input value={draft.sku} onChange={e => setDraft(d => ({ ...d, sku: e.target.value }))} placeholder="SKU 開頭" maxLength={64} autoComplete="off" spellCheck={false}/></label>
      <div className={styles.field}><span>日期依據</span><Select value={dateField} onValueChange={value => { setDateField(value as "created" | "shipped"); setPage(1); }}><SelectTrigger aria-label="日期依據"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="created">進 WMS 日期</SelectItem><SelectItem value="shipped">發運日期</SelectItem></SelectContent></Select></div>
      <div className={styles.field}><span>期間</span><Select value={period} onValueChange={value => { setPeriod(value as Period); setPage(1); }}><SelectTrigger aria-label="期間"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">全部期間</SelectItem><SelectItem value="today">今天</SelectItem><SelectItem value="3">近 3 天</SelectItem><SelectItem value="7">近 7 天</SelectItem><SelectItem value="30">近 30 天</SelectItem></SelectContent></Select></div>
      <div className={styles.actions}><Button type="submit"><Search size={15}/>篩選</Button>{filtered && <Button type="button" variant="ghost" onClick={reset}><X size={15}/>清除</Button>}</div>
    </form>

    <div className={styles.tableHead}><span>{data ? `共 ${data.total.toLocaleString()} 張` : "讀取中…"}</span>{query.isFetching && <span className={styles.loading}>更新畫面中…</span>}</div>
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead><tr><th>訂單編號</th><th>狀態</th><th className={styles.num}>商品</th><SortHead field="created" label="進 WMS 時間" sort={sort} onToggle={toggleSort}/><SortHead field="days" numeric label={view === "shipped" ? "出貨天數" : "總停留天數"} sort={sort} onToggle={toggleSort}/><SortHead field="stage_changed" label="最近階段變更" sort={sort} onToggle={toggleSort}/><th>發運時間</th><th>托運單號</th></tr></thead>
        <tbody>
          {!data && Array.from({ length: 8 }, (_, i) => <tr key={i}>{Array.from({ length: 8 }, (_, j) => <td key={j}><Skeleton style={{ height: 14, width: j === 0 ? 140 : 60 }}/></td>)}</tr>)}
          {data?.rows.map(row => {
            const group = WmsStageLabels.category(row.stage, row.status);
            return <tr key={row.rowKey} tabIndex={0} onClick={() => navigate(`/?order=${encodeURIComponent(row.lookupNumber)}`)} onKeyDown={e => { if (e.key === "Enter") navigate(`/?order=${encodeURIComponent(row.lookupNumber)}`); }} title="查看訂單詳情">
              <td><code>{row.lookupNumber}</code>{row.relatedShippedCount>0&&<small className={styles.pieces}>同外部單號另有 {row.relatedShippedCount} 張已發貨出庫單（不代表整單完成）</small>}{row.exception && <small className={styles.exception}><AlertTriangle size={12}/>{row.exception}</small>}</td>
              <td><span className={styles.status} data-tone={group}>{WmsStageLabels.label(row.stage, row.status)}</span></td>
              <td className={styles.num}>{row.itemLines} 項{row.itemQuantity !== null && <small className={styles.pieces}>{row.itemQuantity.toLocaleString()} 件</small>}</td>
              <td>{fmt(row.createdInWmsAt)}</td>
              <td className={styles.num} data-late={group === "open" && (row.days ?? 0) >= 4}>{row.days === null ? "—" : `${row.days} 天`}</td>
              <td>{fmt(row.stageChangedAt)}{row.lastSeenAt&&<small className={styles.pieces}>同步確認：{fmt(row.lastSeenAt)}</small>}</td>
              <td>{group === "shipped" ? fmt(row.shippedAt) : "尚未發運"}</td>
              <td>{row.trackingNumber ? <><code className={styles.tracking}>{row.trackingNumber}</code><small className={styles.carrier}>{row.carrierName}</small></> : <span className={styles.trackingMuted}>{row.trackingStatus ? TrackingLabels.statusText[row.trackingStatus] : "尚未讀取"}</span>}</td>
            </tr>;
          })}
          {data && !data.rows.length && <tr><td colSpan={8} className={styles.none}>沒有符合條件的訂單。</td></tr>}
        </tbody>
      </table>
    </div>
    {data && pages > 1 && <nav className={styles.pager} aria-label="分頁">
      <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ChevronLeft size={15}/>上一頁</Button>
      <span>第 {page} / {pages} 頁</span>
      <Button variant="outline" size="sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>下一頁<ChevronRight size={15}/></Button>
    </nav>}
    <p className={styles.footnote}>「總停留天數」從該張 WMS 出庫單首次進倉計算，不會因重包或重新處理歸零。「最近階段變更」代表網站觀察到階段／狀態變化的時間；「同步確認」只表示再次查詢，不代表進度有變。重新出貨若另開出庫單，舊單不會自動視為完成。商品項數不含訂單比對標記，發運時間為倉庫交接物流日期。</p>
  </section>;
}
