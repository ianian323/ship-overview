import { useMemo,useState } from "react";
import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { AlertTriangle,CheckCircle2,Clock3,History,RefreshCw,RotateCcw,Search,ShieldX,Upload } from "lucide-react";
import * as XLSX from "xlsx";
import { getInventoryAnomalies,type Anomaly,type AnomalyLine,type AnomalyStatus } from "../endpoints/inventory-anomalies_GET.schema";
import { postInventoryAnomalyActions,type InputType as ActionInput } from "../endpoints/inventory-anomaly-actions_POST.schema";
import { postArrivalReanalyze } from "../endpoints/arrival-reanalyze_POST.schema";
import { getLiveSessions } from "../endpoints/live-sessions_GET.schema";
import { getProductNameIssues,type HelpStatus,type ProductNameIssue } from "../endpoints/product-name-issues_GET.schema";
import { postProductNameActions } from "../endpoints/product-name-actions_POST.schema";
import { LiveSessionTypes } from "../helpers/LiveSessionTypes";
import { Button } from "./Button";
import { Checkbox } from "./Checkbox";
import { Dialog,DialogContent,DialogDescription,DialogFooter,DialogHeader,DialogTitle } from "./Dialog";
import { Input } from "./Input";
import { Select,SelectContent,SelectItem,SelectTrigger,SelectValue } from "./Select";
import { Textarea } from "./Textarea";
import { FileDropzone } from "./FileDropzone";
import styles from "./InventoryManagement.module.css";

const statusLabels:Record<AnomalyStatus,string>={open:"待處理",pending:"待確認",completed:"已完成",excluded:"已排除"};
const actionLabels={assign:"指定正確場次",pending:"標記待確認",exclude:"排除場次統計",restore:"取消人工指定／恢復"} as const;
type Action=keyof typeof actionLabels;
type DialogState={row:Anomaly;lines:AnomalyLine[];action:Action}|null;
const lineItem=(row:Anomaly,line:AnomalyLine)=>({asnNumber:row.asnNumber,lineIndex:line.lineIndex,sku:line.sku});
const sessionText=(row:Anomaly)=>row.currentSession?`${row.currentSession.host}・${row.currentSession.date}${row.currentSession.cart?`・購物車 ${row.currentSession.cart}`:""}`:
 row.recognizedDates.length||row.recognizedHosts.length?[...row.recognizedHosts,...row.recognizedDates].join("・"):"尚未判定";

function ArrivalAssignmentList(){
 const client=useQueryClient();
 const query=useQuery({queryKey:["wms","inventory-anomalies"],queryFn:({signal})=>getInventoryAnomalies({signal}),retry:false});
 const [filter,setFilter]=useState<AnomalyStatus|"all">("open");
 const [selected,setSelected]=useState<Set<string>>(new Set());
 const [dialog,setDialog]=useState<DialogState>(null);
 const [month,setMonth]=useState(()=>LiveSessionTypes.taipeiMonth());
 const sessions=useQuery({queryKey:["live","sessions",month],queryFn:({signal})=>getLiveSessions(month,{signal}),retry:false});
 const [sessionId,setSessionId]=useState("");const [reason,setReason]=useState("");const [note,setNote]=useState("");const [error,setError]=useState("");
 const actionMutation=useMutation({mutationFn:(input:ActionInput)=>postInventoryAnomalyActions(input),onSuccess:async()=>{await Promise.all([client.invalidateQueries({queryKey:["wms","inventory-anomalies"]}),client.invalidateQueries({queryKey:["wms","arrival"]})]);setSelected(new Set());setDialog(null);}});
 const reanalyze=useMutation({mutationFn:()=>postArrivalReanalyze(),onSuccess:async()=>{await Promise.all([client.invalidateQueries({queryKey:["wms","inventory-anomalies"]}),client.invalidateQueries({queryKey:["wms","arrival"]})]);}});
 const visible=useMemo(()=>query.data?.rows.filter(r=>filter==="all"||r.status===filter)??[],[query.data,filter]);
 function toggle(row:Anomaly,line:AnomalyLine){setSelected(current=>{const next=new Set([...current].filter(id=>id.startsWith(`${row.asnNumber}|`)));next.has(line.id)?next.delete(line.id):next.add(line.id);return next;});}
 function open(row:Anomaly,lines:AnomalyLine[],action:Action){setDialog({row,lines,action});setReason("");setNote("");setError("");const date=row.currentSession?.date??row.recognizedDates[0];if(date)setMonth(date.slice(0,7));setSessionId(lines.find(l=>l.manual?.sessionId)?.manual?.sessionId??row.currentSession?.id??"");}
 function selectedFor(row:Anomaly){return row.lines.filter(line=>selected.has(line.id));}
 async function submit(){
  if(!dialog)return;const action=dialog.action;
  if(action==="assign"&&!sessionId){setError("請選擇正確直播場次與購物車／批次。");return;}
  if(action==="exclude"&&!reason.trim()){setError("排除場次統計必須填寫原因。");return;}
  const live=sessions.data?.sessions.find(s=>s.id===sessionId);
  const payload:ActionInput={requestId:crypto.randomUUID(),action,items:dialog.lines.map(line=>lineItem(dialog.row,line)),...(live?.host?{session:{id:live.id,code:live.code,host:live.host,date:live.date,cart:live.cart}}:{}),...(reason.trim()?{reason:reason.trim()}:{}),...(note.trim()?{note:note.trim()}:{})};
  try{setError("");await actionMutation.mutateAsync(payload);}catch(e){setError(e instanceof Error?e.message:"處理未完成");}
 }
 const stats=query.data?.stats;
 return <section className={styles.anomalyWorkbench}>
  <header className={styles.workbenchHead}><div><h2>場次對應異常處理工作台</h2><p>系統先讀取整張入庫單的備註；能明確對應單一場次的資料會自動完成，只有資訊不足或多場次才留給主管。</p></div><Button variant="outline" disabled={reanalyze.isPending} onClick={()=>void reanalyze.mutateAsync()}><RefreshCw size={14}/>{reanalyze.isPending?"重新分析中…":"重新分析全部"}</Button></header>
  {stats&&<div className={styles.statusFilters}><button><span>已分析入庫單</span><b>{stats.totalAsns}</b></button><button><span>自動歸類</span><b>{stats.autoAsns}</b></button><button><span>需要確認</span><b>{stats.reviewAsns}</b></button><button><span>多場次</span><b>{stats.multiAsns}</b></button><button><span>沒有場次資訊</span><b>{stats.noInfoAsns}</b></button></div>}
  {(error||reanalyze.isError)&&<div className={styles.alert} role="alert"><AlertTriangle size={16}/><p>{error||(reanalyze.error instanceof Error?reanalyze.error.message:"重新分析未完成")}</p></div>}
  {reanalyze.data&&<div className={styles.result} data-tone="ok"><strong>重新分析完成</strong><span>自動歸類 {reanalyze.data.autoAsns} 張・仍需確認 {reanalyze.data.reviewAsns} 張</span></div>}
  {query.isPending?<p>讀取中…</p>:query.isError?<p role="alert">{query.error instanceof Error?query.error.message:"無法讀取"}</p>:<>
   <div className={styles.statusFilters}>{(["all","open","pending","completed","excluded"] as const).map(value=><button key={value} data-active={filter===value} onClick={()=>setFilter(value)}>{value==="all"?"全部":statusLabels[value]}<b>{value==="all"?query.data.total:query.data.summary[value]}</b></button>)}</div>
   <div className={styles.tableWrap}><table className={styles.anomalyTable}><thead><tr><th>入庫單／備註</th><th>商品項數</th><th>系統辨識結果</th><th>目前已知道</th><th>還需要確認</th><th>狀態</th><th>操作</th></tr></thead><tbody>
   {visible.map(row=><tr key={row.id}><td><strong>{row.asnNumber}</strong><small>{row.notes?.trim()||"無備註"}</small>{row.flags.supplement&&<small>補入庫／追加資料</small>}</td>
    <td><b>{row.itemCount}</b> 項<details><summary>查看商品明細</summary><div className={styles.tableWrap}><table><thead><tr><th>選取</th><th>商品名稱／SKU</th><th>應到</th><th>已點收</th><th>人工處理</th></tr></thead><tbody>{row.lines.map(line=><tr key={line.id}><td><Checkbox aria-label={`選取 ${line.sku}`} checked={selected.has(line.id)} onChange={()=>toggle(row,line)}/></td><td><strong>{line.name??"名稱未取得"}</strong><code>{line.sku}</code></td><td>{line.expected??"未知"}</td><td>{line.received??"未知"}</td><td>{line.manual?<><span className={styles.anomalyStatus}>{line.manual.status==="assigned"?"已指定":line.manual.status==="excluded"?"已排除":"待確認"}</span><small>{line.manual.sessionCode??line.manual.reason??line.manual.note??""}</small></>:"尚未人工處理"}{line.history.length>0&&<details><summary><History size={12}/>歷程 {line.history.length}</summary>{line.history.map((h,i)=><p key={i}>{new Date(h.createdAt).toLocaleString("zh-TW")}・{actionLabels[h.action]}・{h.actorRole}{h.note?`・${h.note}`:""}</p>)}</details>}</td></tr>)}</tbody></table></div>{selectedFor(row).length>0&&<Button size="sm" onClick={()=>open(row,selectedFor(row),"assign")}>選取商品指定場次（{selectedFor(row).length}）</Button>}</details></td>
    <td>{sessionText(row)}<small>{row.ragicStatus==="not_found"?"目前查無對應直播場次":row.ragicStatus==="multiple"?"同日有多個場次或批次":row.reason}</small></td>
    <td>{row.known}</td><td>{row.needed}{row.manualConflict&&<small>新的分析結果與既有人工結果不同，請重新確認。</small>}</td>
    <td><span className={styles.anomalyStatus} data-status={row.status}>{statusLabels[row.status]}</span><small>{new Date(row.analyzedAt).toLocaleString("zh-TW")}</small></td>
    <td><div className={styles.rowActions}><Button size="sm" onClick={()=>open(row,row.lines,"assign")}><Search size={13}/>整張指定場次</Button><Button size="sm" variant="outline" onClick={()=>open(row,row.lines,"pending")}><Clock3 size={13}/>待確認</Button><Button size="sm" variant="outline" onClick={()=>open(row,row.lines,"exclude")}><ShieldX size={13}/>排除</Button>{row.lines.some(l=>!!l.manual)&&<Button size="sm" variant="ghost" onClick={()=>open(row,row.lines.filter(l=>!!l.manual),"restore")}><RotateCcw size={13}/>恢復</Button>}</div></td></tr>)}
   {!visible.length&&<tr><td colSpan={7} className={styles.empty}>目前沒有符合狀態的待確認入庫單。</td></tr>}</tbody></table></div>
   <small className={styles.note}>{query.data.disclaimer}{query.data.lastAnalyzedAt&&`　最後分析：${new Date(query.data.lastAnalyzedAt).toLocaleString("zh-TW")}`}</small>
  </>}
  <Dialog open={!!dialog} onOpenChange={value=>!value&&setDialog(null)}><DialogContent className={styles.actionDialog}><DialogHeader><DialogTitle>{dialog&&actionLabels[dialog.action]}</DialogTitle><DialogDescription>{dialog?`${dialog.row.asnNumber}・共 ${dialog.lines.length} 項商品`:""}</DialogDescription></DialogHeader>
   {dialog&&<div className={styles.actionForm}><label><span>處理方式</span><Select value={dialog.action} onValueChange={value=>setDialog({...dialog,action:value as Action})}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="assign">指定正確場次</SelectItem><SelectItem value="pending">標記待確認</SelectItem><SelectItem value="exclude">排除場次統計</SelectItem><SelectItem value="restore">取消人工指定／恢復</SelectItem></SelectContent></Select></label>
   {dialog.action==="assign"&&<><label><span>場次月份</span><Input value={month} onChange={e=>setMonth(e.target.value)} placeholder="YYYY-MM"/></label><label><span>直播場次／購物車／批次</span><Select value={sessionId||undefined} onValueChange={setSessionId}><SelectTrigger><SelectValue placeholder={sessions.isPending?"讀取場次中…":"選擇正確場次"}/></SelectTrigger><SelectContent>{sessions.data?.sessions.filter(s=>!!s.host).map(s=><SelectItem key={s.id} value={s.id}>{s.date}・{s.code}{s.cart?`・購物車 ${s.cart}`:""}</SelectItem>)}</SelectContent></Select></label></>}
   {dialog.action==="exclude"&&<label><span>排除原因（必填）</span><Input value={reason} onChange={e=>setReason(e.target.value)} maxLength={500} placeholder="例如：非直播商品，不計入到貨率"/></label>}
   {dialog.action!=="restore"&&<label><span>處理備註</span><Textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={1000} placeholder="補充確認依據或後續追蹤事項"/></label>}{error&&<p role="alert">{error}</p>}</div>}
   <DialogFooter><Button variant="outline" onClick={()=>setDialog(null)}>取消</Button><Button disabled={actionMutation.isPending} onClick={()=>void submit()}>{actionMutation.isPending?"處理中…":"確認送出"}{!actionMutation.isPending&&dialog?.action==="assign"&&<CheckCircle2 size={14}/>}</Button></DialogFooter>
  </DialogContent></Dialog>
 </section>;
}

type ImportRow={sku:string;name:string;error:string|null;conflict:string|null};
const helpLabels:Record<HelpStatus,string>={open:"待處理",pending:"待確認",completed:"已完成"};
function ProductNameIssues(){
 const client=useQueryClient();const query=useQuery({queryKey:["wms","product-name-issues"],queryFn:({signal})=>getProductNameIssues({signal}),retry:false});
 const [filter,setFilter]=useState<HelpStatus|"all">("open");const [editing,setEditing]=useState<ProductNameIssue|null>(null);
 const [name,setName]=useState("");const [note,setNote]=useState("");const [error,setError]=useState("");const [preview,setPreview]=useState<ImportRow[]>([]);
 const mutation=useMutation({mutationFn:postProductNameActions,onSuccess:async()=>{await Promise.all([client.invalidateQueries({queryKey:["wms","product-name-issues"]}),client.invalidateQueries({queryKey:["wms","arrival"]}),client.invalidateQueries({queryKey:["wms","inventory"]})]);}});
 const visible=useMemo(()=>query.data?.rows.filter(row=>filter==="all"||row.status===filter)??[],[query.data,filter]);
 async function run(input:Parameters<typeof postProductNameActions>[0]){try{setError("");await mutation.mutateAsync(input);}catch(e){setError(e instanceof Error?e.message:"處理未完成");}}
 function edit(row:ProductNameIssue){setEditing(row);setName(row.currentName??row.candidates[0]??"");setNote("");setError("");}
 async function save(){if(!editing)return;await run({action:"set_name",row:{sku:editing.sku,name,note:note||undefined,requestId:crypto.randomUUID()}});setEditing(null);}
 async function readExcel(files:File[]){try{const buffer=await files[0].arrayBuffer();const book=XLSX.read(buffer,{type:"array"});const sheet=book.Sheets[book.SheetNames[0]];const rows=XLSX.utils.sheet_to_json<Record<string,unknown>>(sheet,{defval:""});const seen=new Set<string>();const current=new Map((query.data?.rows??[]).map(row=>[row.sku,row.currentName]));setPreview(rows.slice(0,1000).map(row=>{const sku=String(row.SKU??row["商品編號"]??"").trim();const value=String(row["中文商品名稱"]??row["商品名稱"]??"").trim();let issue:string|null=null;if(!sku)issue="商品編號空白";else if(!value)issue="商品名稱空白";else if(seen.has(sku))issue="商品編號重複";else if(!/\p{Script=Han}/u.test(value))issue="名稱沒有中文字";seen.add(sku);const old=current.get(sku);return {sku,name:value,error:issue,conflict:old&&old!==value?`現有名稱：${old}`:null};}));}catch{setError("Excel 無法讀取，請確認第一列包含「SKU」與「中文商品名稱」。");}}
 async function importRows(){const valid=preview.filter(row=>!row.error);if(!valid.length)return;await run({action:"bulk_set_name",rows:valid.map(row=>({sku:row.sku,name:row.name,note:"主管確認的 Excel 匯入",requestId:crypto.randomUUID()}))});setPreview([]);}
 return <section className={styles.anomalyWorkbench}><header className={styles.workbenchHead}><div><h2>需要公司協助確認</h2><p>這裡只列出平台無法自動確認的商品名稱問題，與直播場次歸屬分開處理。</p></div><Button variant="outline" disabled={mutation.isPending||!query.data?.rows.length} onClick={()=>void run({action:"recheck",skus:(query.data?.rows??[]).filter(r=>!r.currentName).slice(0,200).map(r=>r.sku)})}><Search size={14}/>重新查詢缺少名稱</Button></header>
 {query.data&&<div className={styles.statusFilters}><button data-active><span>已檢查</span><b>{query.data.summary.checked}</b></button><button><span>仍需協助</span><b>{query.data.summary.remaining}</b></button><button><span>名稱不一致</span><b>{query.data.summary.conflicts}</b></button></div>}
 <div className={styles.lookupPanel}><h3>Excel 批次補登</h3><p>檔案第一列請使用「SKU」與「中文商品名稱」。系統會先列出空白、重複及名稱衝突，確認後才會更新。</p><FileDropzone accept=".xlsx,.xls" maxSize={5*1024*1024} icon={<Upload size={28}/>} title="選擇 Excel 檔案" subtitle="僅讀取 SKU 與中文商品名稱" onFilesSelected={files=>void readExcel(files)}/>{!!preview.length&&<><div className={styles.tableWrap}><table><thead><tr><th>SKU</th><th>中文商品名稱</th><th>檢查結果</th></tr></thead><tbody>{preview.slice(0,100).map((row,i)=><tr key={row.sku+i}><td><code>{row.sku||"—"}</code></td><td>{row.name||"—"}</td><td>{row.error??row.conflict??"可匯入"}</td></tr>)}</tbody></table></div><Button disabled={mutation.isPending||preview.some(r=>!!r.error)} onClick={()=>void importRows()}>確認匯入 {preview.filter(r=>!r.error).length} 筆</Button></>}</div>
 {error&&<div className={styles.alert} role="alert"><AlertTriangle size={16}/><p>{error}</p></div>}
 {query.isPending?<p>讀取中…</p>:query.isError?<p role="alert">無法讀取商品名稱待辦。</p>:<><div className={styles.statusFilters}>{(["all","open","pending","completed"] as const).map(value=><button key={value} data-active={filter===value} onClick={()=>setFilter(value)}>{value==="all"?"全部":helpLabels[value]}<b>{value==="all"?query.data.rows.length:query.data.summary[value]}</b></button>)}</div><div className={styles.tableWrap}><table className={styles.anomalyTable}><thead><tr><th>商品／入庫單</th><th>目前推定場次</th><th>為什麼需要協助</th><th>現在需要做什麼</th><th>查詢紀錄</th><th>狀態／操作</th></tr></thead><tbody>{visible.map(row=><tr key={row.sku}><td><strong>{row.currentName??"商品名稱未取得"}</strong><code>{row.sku}</code><small>{row.asnNumber}</small>{row.candidates.length>1&&<small>曾出現：{row.candidates.join("／")}</small>}</td><td>{row.session?`${row.session.host}・${row.session.date}`:"尚未判定"}</td><td>{row.reason}</td><td>{row.needed}</td><td><small>最後查詢：{row.lastCheckedAt?new Date(row.lastCheckedAt).toLocaleString("zh-TW"):"尚未重新查詢"}</small><small>已查：{row.triedSources.join("、")}</small></td><td><span className={styles.anomalyStatus} data-status={row.status}>{helpLabels[row.status]}</span>{row.updatedAt&&<small>{new Date(row.updatedAt).toLocaleString("zh-TW")}・{row.updatedBy}</small>}<div className={styles.rowActions}><Button size="sm" onClick={()=>void run({action:"recheck",skus:[row.sku]})}><Search size={13}/>重新查詢</Button><Button size="sm" variant="outline" onClick={()=>edit(row)}>填寫名稱</Button><Button size="sm" variant="ghost" onClick={()=>void run({action:"mark",requestId:crypto.randomUUID(),sku:row.sku,status:"pending",note:"等待公司協助確認"})}><Clock3 size={13}/>待確認</Button></div></td></tr>)}{!visible.length&&<tr><td colSpan={6} className={styles.empty}>目前沒有符合狀態的商品名稱待辦。</td></tr>}</tbody></table></div></>}
 <Dialog open={!!editing} onOpenChange={value=>!value&&setEditing(null)}><DialogContent><DialogHeader><DialogTitle>人工填寫中文商品名稱</DialogTitle><DialogDescription>{editing?.sku}・只更新本平台，不修改倉庫原始資料。</DialogDescription></DialogHeader><div className={styles.actionForm}><label><span>中文商品名稱</span><Input value={name} onChange={e=>setName(e.target.value)} maxLength={256}/></label><label><span>確認依據或備註</span><Textarea value={note} onChange={e=>setNote(e.target.value)} maxLength={1000}/></label>{error&&<p role="alert">{error}</p>}</div><DialogFooter><Button variant="outline" onClick={()=>setEditing(null)}>取消</Button><Button disabled={mutation.isPending} onClick={()=>void save()}>確認儲存</Button></DialogFooter></DialogContent></Dialog></section>;
}
export function InventoryAnomalyList(){const [section,setSection]=useState<"arrival"|"names">("arrival");return <><div className={styles.statusFilters}><button data-active={section==="arrival"} onClick={()=>setSection("arrival")}>場次歸屬問題</button><button data-active={section==="names"} onClick={()=>setSection("names")}>商品名稱未取得</button></div>{section==="arrival"?<ArrivalAssignmentList/>:<ProductNameIssues/>}</>;}