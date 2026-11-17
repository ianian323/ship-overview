// Company-wide purchased inbound report; independent of live-session assignment.
import { sql } from "kysely";
import { db } from "./db";
import { CompanyArrivalMetrics } from "./CompanyArrivalMetrics";
import type { InputType, OutputType, ArrivalLine } from "../endpoints/company-arrivals_POST.schema";

type SourceRow = { asnNumber: string; lineIndex: number; sku: string | null; name: string | null; expected: string | null; received: string | null; putaway: string | null; arrivalTime: Date | null; lastSeenAt: Date; sessionHost: string | null; sessionDate: Date | null; manualStatus: string | null; matchedHost: string | null; matchedDate: Date | null; needsReview: boolean | null; possibleCorrection: boolean };
const num = (v: string | null) => v === null ? null : Number(v);
function dayStart(day: string) { const [y,m,d]=day.split("-").map(Number); const value=new Date(`${day}T00:00:00+08:00`); if (!Number.isFinite(value.getTime()) || value.getUTCFullYear()<2000 || m<1 || m>12 || d<1 || d>31) throw new Error("日期格式不正確。"); return value; }
function sessionLabel(host: string | null, date: Date | null) { return host && date ? `${host} ${date.toISOString().slice(0,10)}` : null; }

async function loadRows(from?: string, to?: string): Promise<ArrivalLine[]> {
  const rows = await sql<SourceRow>`
    SELECT a.asn_number AS "asnNumber",l.line_index AS "lineIndex",l.sku,
      COALESCE(r.name,l.name,v.name) AS name,
      l.expected_quantity AS expected,l.received_quantity AS received,l.putaway_quantity AS putaway,
      a.arrival_time AS "arrivalTime",a.last_seen_at AS "lastSeenAt",
      ov.status AS "manualStatus",ov.session_host AS "sessionHost",ov.session_date AS "sessionDate",
      an.matched_session_host AS "matchedHost",an.matched_session_date AS "matchedDate",an.needs_review AS "needsReview",
      COALESCE(an.flags->>'possibleCorrection','false')='true' AS "possibleCorrection"
    FROM wms_asn_lines l JOIN wms_asns a ON a.asn_number=l.asn_number
    LEFT JOIN product_name_registry r ON r.sku=l.sku LEFT JOIN wms_inventory v ON v.sku=l.sku
    LEFT JOIN arrival_assignment_overrides ov ON ov.asn_number=l.asn_number AND ov.line_index=l.line_index
    LEFT JOIN arrival_note_analysis an ON an.asn_number=l.asn_number
    WHERE a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
      AND upper(COALESCE(a.status,'')) NOT IN ('VOIDED','CANCELLED','CANCELED')
      AND upper(COALESCE(a.stage,'')) NOT IN ('VOID','VOIDED','CANCELLED','CANCELED')
      AND (l.sku IS NULL OR l.sku !~ '^PA[0-9]{6}-[0-9]{8}$')
      ${from ? sql`AND a.arrival_time >= ${dayStart(from)}` : sql``}
      ${to ? sql`AND a.arrival_time < ${new Date(dayStart(to).getTime()+86400000)}` : sql``}
    ORDER BY a.asn_number,l.line_index`.execute(db);
  return rows.rows.map(r => {
    const expected=num(r.expected), received=num(r.received)??0, putaway=num(r.putaway)??0;
    const session = r.manualStatus === "assigned" ? sessionLabel(r.sessionHost,r.sessionDate)
      : r.manualStatus ? null : r.needsReview === false ? sessionLabel(r.matchedHost,r.matchedDate) : null;
    return { asnNumber:r.asnNumber,lineIndex:r.lineIndex,sku:r.sku,name:r.name,expected,received,putaway,
      outstanding:expected!==null&&expected>0?Math.max(expected-received,0):null,
      state:CompanyArrivalMetrics.state(expected,received),arrivalTime:r.arrivalTime?.toISOString()??null,
      lastSeenAt:r.lastSeenAt.toISOString(),session,possibleCorrection:r.possibleCorrection };
  });
}

async function captureSnapshot(syncRunId:string) {
  const existing=await sql<{id:string}>`SELECT id FROM company_arrival_snapshots WHERE sync_run_id=${syncRunId} LIMIT 1`.execute(db);
  if(existing.rows.length)return;
  const rows=await loadRows(); const summary=CompanyArrivalMetrics.summarize(rows);
  await sql`INSERT INTO company_arrival_snapshots (sync_run_id,asns,expected,received,outstanding)
    VALUES (${syncRunId},${summary.asns},${summary.expected},${summary.receivedForRate},${summary.outstanding})
    ON CONFLICT (sync_run_id) DO NOTHING`.execute(db);
}

async function report(input:InputType):Promise<OutputType> {
  const latest=await db.selectFrom("wmsSyncRuns").select(["id","finishedAt"]).where("status","=","succeeded").orderBy("finishedAt","desc").executeTakeFirst();
  // The first observed snapshot begins now; no historical daily quantities are reconstructed.
  const running=await db.selectFrom("wmsSyncRuns").select("id").where("status","=","running").limit(1).executeTakeFirst();
  if(latest&&!running)await captureSnapshot(latest.id);
  const rows=await loadRows(input.from,input.to);
  const summary=CompanyArrivalMetrics.summarize(rows);
  const matching=rows.filter(r => (input.state==="no_expected" ? r.state==="no_expected" :
    (r.state==="partial"||r.state==="not_arrived") && (input.state==="all"||input.state===r.state)) &&
    (!input.search || [r.name,r.sku,r.asnNumber,r.session].some(v=>v?.toLocaleLowerCase().includes(input.search!.toLocaleLowerCase()))));
  const sorter:Record<InputType["sort"],(a:ArrivalLine,b:ArrivalLine)=>number>={
    outstanding_desc:(a,b)=>(b.outstanding??-1)-(a.outstanding??-1),
    rate_asc:(a,b)=>(a.expected?Math.min(a.received/a.expected,1):2)-(b.expected?Math.min(b.received/b.expected,1):2),
    arrival_asc:(a,b)=>(a.arrivalTime??"9999").localeCompare(b.arrivalTime??"9999"),
    arrival_desc:(a,b)=>(b.arrivalTime??"").localeCompare(a.arrivalTime??""),
    session_asc:(a,b)=>(a.session??"\uffff").localeCompare(b.session??"\uffff","zh-Hant"),
    name_asc:(a,b)=>(a.name??"\uffff").localeCompare(b.name??"\uffff","zh-Hant"),
  };
  matching.sort((a,b)=>sorter[input.sort](a,b)||a.asnNumber.localeCompare(b.asnNumber)||a.lineIndex-b.lineIndex);
  const snapshots=await sql<{recordedAt:Date;asns:number;expected:string;received:string;outstanding:string}>`
    SELECT recorded_at AS "recordedAt",asns,expected,received,outstanding
    FROM company_arrival_snapshots ORDER BY recorded_at ASC LIMIT 120`.execute(db);
  const dated=rows.map(r=>r.arrivalTime).filter((v):v is string=>!!v).sort();
  const byAsn=new Map<string,{asnNumber:string;outstanding:number;items:number;arrivalTime:string|null}>();
  for(const row of rows){if(!row.outstanding)continue;const entry=byAsn.get(row.asnNumber)??{asnNumber:row.asnNumber,outstanding:0,items:0,arrivalTime:row.arrivalTime};entry.outstanding+=row.outstanding;entry.items++;byAsn.set(row.asnNumber,entry);}
  const attention=[...byAsn.values()].sort((a,b)=>b.outstanding-a.outstanding||a.asnNumber.localeCompare(b.asnNumber)).slice(0,5);
  const longOpenAsns=[...byAsn.values()].filter(r=>r.arrivalTime&&Date.now()-new Date(r.arrivalTime).getTime()>=7*86400000).length;
  return { summary,rows:matching.slice((input.page-1)*50,input.page*50),total:matching.length,page:input.page,pageSize:50,
    attention,longOpenAsns,
    trend:snapshots.rows.map(s=>({recordedAt:s.recordedAt.toISOString(),asns:Number(s.asns),expected:Number(s.expected),received:Number(s.received),outstanding:Number(s.outstanding)})),
    trendSince:snapshots.rows[0]?.recordedAt.toISOString()??null,lastUpdatedAt:latest?.finishedAt?.toISOString()??null,
    dataFrom:dated[0]??null,dataTo:dated.at(-1)??null,dateBasis:"依 WMS 入庫時間；未提供入庫時間的單據只列入全部期間" };
}
export const CompanyArrivals=Object.freeze({report,captureSnapshot});