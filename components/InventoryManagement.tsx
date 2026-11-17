import { useContext, useMemo, useState, type FormEvent } from "react";
import { AlertTriangle, ChevronLeft, ChevronRight, Clock3, Download, Loader2, RefreshCw, Search } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { Button } from "./Button";
import { Input } from "./Input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./Select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./Dialog";
import { Skeleton } from "./Skeleton";
import { WmsQueries } from "../helpers/WmsQueries";
import { AccessRoles } from "../helpers/AccessRoles";
import { ShippingSessionContext } from "../helpers/ShippingSessionContext";
import { WmsResultView } from "../helpers/WmsResultView";
import { postInventoryExport } from "../endpoints/inventory-export_POST.schema";
import { InventoryInsights, InventoryExtensions } from "./InventoryInsights";
import { InventoryAnomalyList } from "./InventoryExtraTabs";
import type { InputType, InventoryRow } from "../endpoints/inventory-list_POST.schema";
import type { OutputType as DetailOutput } from "../endpoints/inventory-detail_POST.schema";
import styles from "./InventoryManagement.module.css";

const qty = (v: number | null) => v === null ? "未知" : v.toLocaleString();
const time = (v: string | null | undefined) => v ? WmsResultView.time(v) : "尚未取得";
// GLINK inventory stockStatus codes are shown verbatim until the vendor confirms their meanings.
const stockStatus = (v: string | null) => !v ? "未取得" : v.split(",").join("、");

export function InventoryManagement() {
  const [tab,setTab]=useState<"overview"|"anomalies">("overview");
  const session = useContext(ShippingSessionContext);
  const canManage = AccessRoles.allows(session?.role, "manager");
  const [draft, setDraft] = useState(""); const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<InputType["filter"]>("all");
  const [sort, setSort] = useState<InputType["sort"]>("updated_desc");
  const [page, setPage] = useState(1); const [detailSku, setDetailSku] = useState<string|null>(null);
  const [message, setMessage] = useState(""); const [exporting, setExporting] = useState(false);
  const input = useMemo<InputType>(() => ({ search: search || undefined, filter, sort, page, pageSize: 50 }), [search, filter, sort, page]);
  const list = WmsQueries.useInventoryList(input); const detail = WmsQueries.useInventoryDetail(detailSku);
  const refresh = WmsQueries.useInventoryRefresh();
  const data = list.data; const pages = Math.max(1, Math.ceil((data?.total ?? 0) / 50));

  function submitSearch(e: FormEvent) { e.preventDefault(); setSearch(draft.trim()); setPage(1); }
  async function exportExcel() {
    setExporting(true); setMessage("");
    try {
      const blob = await postInventoryExport({ search: search || undefined, filter, sort });
      const url = URL.createObjectURL(blob); const a = document.createElement("a");
      a.href = url; a.download = `wms-inventory-${new Date().toISOString().slice(0,10)}.xlsx`; a.click(); URL.revokeObjectURL(url);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Excel 匯出失敗。"); } finally { setExporting(false); }
  }

  return <section className={styles.wrap} aria-label="庫存管理">
    <nav className={styles.tabs} aria-label="庫存管理分頁">
      <button type="button" data-active={tab==="overview"} onClick={()=>setTab("overview")}>庫存總覽</button>
      {canManage&&<button type="button" data-active={tab==="anomalies"} onClick={()=>setTab("anomalies")}>場次對應異常</button>}
    </nav>
    {tab==="anomalies"&&canManage?<InventoryAnomalyList/>:<>
    <>
      <div className={styles.toolbar}><div><strong>已掌握商品庫存</strong><p>僅包含網站已取得的 SKU，不代表完整全倉商品目錄；未知數量不計為 0。</p></div>
        {canManage && <div className={styles.actions}><Button variant="outline" disabled={exporting} onClick={()=>void exportExcel()}>{exporting?<Loader2 size={15} className={styles.spin}/>:<Download size={15}/>}匯出 Excel</Button><Button disabled={refresh.isPending} onClick={()=>{setMessage("");refresh.mutate();}}>{refresh.isPending?<Loader2 size={15} className={styles.spin}/>:<RefreshCw size={15}/>}更新庫存</Button></div>}
      </div>
      {refresh.isPending && <div className={styles.progress} role="status"><span/><p>正在將已掌握 SKU 分批查詢 WMS，每批最多 200 個。請勿重複送出。</p></div>}
      {refresh.data && <div className={styles.result} data-tone={refresh.data.failed?"warn":"ok"}><strong>更新{refresh.data.failed?"部分完成":"完成"}</strong><span>成功 {refresh.data.succeeded.toLocaleString()}・失敗 {refresh.data.failed.toLocaleString()}・尚未更新 {refresh.data.untouched.toLocaleString()}</span>{refresh.data.lastSuccessAt&&<small>最後成功：{time(refresh.data.lastSuccessAt)}</small>}</div>}
      {(refresh.isError||message||list.isError)&&<Alert text={message || (refresh.error instanceof Error?refresh.error.message:"") || (list.error instanceof Error?list.error.message:"無法讀取庫存資料。")}/>}
      <InventoryInsights/>
      <form className={styles.filters} onSubmit={submitSearch}>
        <label><span>搜尋商品</span><Input value={draft} onChange={e=>setDraft(e.target.value)} placeholder="商品名稱、SKU 或條碼" maxLength={128}/></label>
        <label><span>庫存篩選</span><Select value={filter} onValueChange={v=>{setFilter(v as InputType["filter"]);setPage(1);}}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="all">全部商品</SelectItem><SelectItem value="available">有可用庫存</SelectItem><SelectItem value="zero">可用庫存為 0</SelectItem><SelectItem value="unknown">庫存資料未知</SelectItem><SelectItem value="allocated">有已分配庫存</SelectItem><SelectItem value="quarantined">有隔離庫存</SelectItem></SelectContent></Select></label>
        <label><span>排序</span><Select value={sort} onValueChange={v=>{setSort(v as InputType["sort"]);setPage(1);}}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="updated_desc">最近更新</SelectItem><SelectItem value="updated_asc">最早更新</SelectItem><SelectItem value="available_desc">可用庫存：高到低</SelectItem><SelectItem value="available_asc">可用庫存：低到高</SelectItem><SelectItem value="total_desc">總庫存：高到低</SelectItem><SelectItem value="total_asc">總庫存：低到高</SelectItem><SelectItem value="sku">SKU</SelectItem></SelectContent></Select></label>
        <Button type="submit"><Search size={15}/>搜尋</Button>
      </form>
      <div className={styles.tableMeta}><span>{data?`共 ${data.total.toLocaleString()} 個 SKU`:"讀取中…"}</span><span>資料更新：{data?time(data.summary.lastUpdatedAt):"…"}</span></div>
      <InventoryTable rows={data?.rows} loading={!data} open={setDetailSku}/>
      {data&&pages>1&&<nav className={styles.pager}><Button variant="outline" size="sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={15}/>上一頁</Button><span>第 {page} / {pages} 頁</span><Button variant="outline" size="sm" disabled={page>=pages} onClick={()=>setPage(p=>p+1)}>下一頁<ChevronRight size={15}/></Button></nav>}
      <p className={styles.note}>「可用庫存為 0」僅為資訊提醒，不等於已確認缺貨，也不自動判定訂單能否履行。{data && data.summary.unknownSkus > 0 && `另有 ${data.summary.unknownSkus.toLocaleString()} 個 SKU 在 WMS 查無庫存資料（可能已不在本倉或已停用），排在清單最後。`}</p>
    </>
    <Dialog open={!!detailSku} onOpenChange={open=>!open&&setDetailSku(null)}><DialogContent className={styles.dialog}><DialogHeader><DialogTitle>商品庫存詳細資料</DialogTitle><DialogDescription>{detailSku}</DialogDescription></DialogHeader>{detail.isError?<Alert text={detail.error instanceof Error?detail.error.message:"無法讀取商品明細。"}/>:!detail.data?<Skeleton style={{height:320}}/>:<><InventoryDetail data={detail.data}/><InventoryExtensions data={detail.data}/></>}</DialogContent></Dialog>
    </>}
  </section>;
}

function Alert({title,text}:{title?:string;text:string}) { return <div className={styles.alert} role="alert"><AlertTriangle size={17}/><div>{title&&<strong>{title}</strong>}<p>{text}</p></div></div>; }
function Kpi({label,value,text,suffix}:{label:string;value?:number|null;text?:string;suffix?:string}) { return <div className={styles.kpi}><span>{label}</span><strong>{text??(value===undefined?<Skeleton style={{width:70,height:26}}/>:value===null?"未取得":value.toLocaleString())}</strong>{suffix&&value!=null&&<small>{suffix}</small>}</div>; }

function InventoryTable({rows,loading,open}:{rows?:InventoryRow[];loading:boolean;open:(sku:string)=>void}) {
  return <div className={styles.tableWrap}><table><thead><tr><th>商品 SKU／名稱</th><th>條碼</th><th>總量</th><th>可用</th><th>已分配</th><th>隔離</th><th>保留</th><th>缺失</th><th>庫存狀態</th><th>查詢時間</th></tr></thead><tbody>
    {loading&&Array.from({length:8},(_,i)=><tr key={i}>{Array.from({length:10},(_,j)=><td key={j}><Skeleton style={{width:j===0?180:60,height:14}}/></td>)}</tr>)}
    {rows?.map(r=><tr key={r.sku} tabIndex={0} onClick={()=>open(r.sku)} onKeyDown={e=>e.key==="Enter"&&open(r.sku)} data-missing={r.total===null&&r.available===null&&r.allocated===null}><td><strong>{r.name??(r.total===null&&r.available===null?"WMS 查無此商品庫存":"商品名稱尚未取得")}</strong><code>{r.sku}</code></td><td><code>{r.barcode??"—"}</code></td><td>{qty(r.total)}</td><td data-zero={r.available===0}>{qty(r.available)}</td><td>{qty(r.allocated)}</td><td>{qty(r.quarantined)}</td><td>{qty(r.holdQuantity)}</td><td>{qty(r.missingQuantity)}</td><td>{stockStatus(r.stockStatus)}</td><td>{time(r.checkedAt)}</td></tr>)}
    {rows&&!rows.length&&<tr><td colSpan={10} className={styles.empty}>沒有符合條件的商品。</td></tr>}
  </tbody></table></div>;
}
function InventoryCards({rows,open}:{rows:InventoryRow[];open:(sku:string)=>void}) {
  return <div className={styles.cards}>{rows.map(r=><button key={r.sku} className={styles.productCard} onClick={()=>open(r.sku)}><div><strong>{r.name??"商品名稱尚未取得"}</strong><code>{r.sku}</code>{r.barcode&&<small>{r.barcode}</small>}</div><dl>{[["總量",r.total],["可用",r.available],["已分配",r.allocated],["隔離",r.quarantined],["保留",r.holdQuantity],["缺失",r.missingQuantity]].map(([label,value])=><div key={label as string}><dt>{label}</dt><dd data-zero={label==="可用"&&value===0}>{qty(value as number|null)}</dd></div>)}</dl><span><Clock3 size={13}/>{time(r.checkedAt)}</span></button>)}</div>;
}
function InventoryDetail({data}:{data:NonNullable<DetailOutput>}) {
  const history=[...data.history].reverse().map(r=>({...r,label:new Date(r.checkedAt).toLocaleDateString("zh-TW",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})}));
  return <div className={styles.detail}><section><h3>A. 庫存狀況</h3><InventoryCards rows={[data.inventory]} open={()=>{}}/></section><section><h3>B. 入庫紀錄</h3>{data.inbound.length?<div className={styles.inbound}>{data.inbound.map((r,i)=><div key={r.asnNumber+i}><header><code>{r.asnNumber}</code><span>{r.putawayStage??r.stage??r.status??"狀態未取得"}</span></header><dl><div><dt>預計到貨</dt><dd>{qty(r.expectedQuantity)}</dd></div><div><dt>已點收</dt><dd>{qty(r.receivedQuantity)}</dd></div><div><dt>已上架</dt><dd>{qty(r.putawayQuantity)}</dd></div></dl><small>點收：{time(r.receiveTime)}　上架：{time(r.putawayTime)}</small></div>)}</div>:<p className={styles.emptyBox}>目前沒有此 SKU 的採購入庫紀錄。</p>}<p className={styles.note}>歷史入庫紀錄不等於尚未到貨數量。</p></section><section><h3>C. 庫存歷史</h3>{history.length<2?<p className={styles.emptyBox}>歷史資料不足。</p>:<div className={styles.chart}><ResponsiveContainer width="100%" height={240}><LineChart data={history}><CartesianGrid stroke="var(--border)" vertical={false}/><XAxis dataKey="label" tick={{fontSize:10}} minTickGap={20}/><YAxis tick={{fontSize:10}} width={45}/><Tooltip/><Legend/><Line dataKey="total" name="總庫存" stroke="#233e62" dot={false}/><Line dataKey="available" name="可用庫存" stroke="#2f765b" dot={false}/><Line dataKey="allocated" name="已分配" stroke="#b7791f" dot={false}/></LineChart></ResponsiveContainer></div>}</section></div>;
}
