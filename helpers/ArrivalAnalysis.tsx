import { sql } from "kysely";
import { db } from "./db";
import { ArrivalKeys } from "./ArrivalKeys";
import * as RagicLiveSessions from "./RagicLiveSessions";
import type { JsonObject } from "./schema";
import { HostConfig } from "./HostConfig";

type SourceAsn={asnNumber:string;notes:string|null;referenceTime:Date;itemCount:string};
type PossibleSession={id:string;code:string;host:string;date:string;cart:string|null};
export type AnalysisStats={
  itemLines:number;totalAsns:number;autoAsns:number;reviewAsns:number;multiAsns:number;
  insufficientAsns:number;noInfoAsns:number;supplementAsns:number;
  manualLines:number;assignedLines:number;pendingLines:number;excludedLines:number;manualAsns:number;
};
const sourceAsns=async()=> (await sql<SourceAsn>`
 SELECT a.asn_number AS "asnNumber",a.warehouse_notes AS notes,
   COALESCE(a.receive_time,a.arrival_time,a.putaway_time,a.last_seen_at) AS "referenceTime",
   count(*) AS "itemCount"
 FROM wms_asns a JOIN wms_asn_lines l USING(asn_number)
 WHERE l.sku IS NOT NULL AND l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'
   AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
   AND a.status IS DISTINCT FROM 'Voided' AND a.stage IS DISTINCT FROM 'VOID'
 GROUP BY a.asn_number,a.warehouse_notes,a.receive_time,a.arrival_time,a.putaway_time,a.last_seen_at
 ORDER BY a.asn_number`.execute(db)).rows;
const normalizeHost=(value:string|null)=>HostConfig.normalize(value);
function ragicNeed(status:string,parsed:ArrivalKeys.NoteAnalysis){
 if(parsed.flags.supplement||parsed.flags.secondOrder||parsed.flags.possibleCorrection)return "請確認這批是新增數量，還是原單修正；確認後再指定場次或排除。";
 if(status==="multiple")return "同一天有多個直播場次或購物車，請選擇正確批次。";
 if(status==="not_found")return "備註有場次線索，但目前查無對應直播場次；請確認 Ragic 場次是否已建立。";
 if(status==="unavailable")return "目前無法核對直播場次，請稍後重新分析。";
 return parsed.needed;
}
function ragicReason(status:string,parsed:ArrivalKeys.NoteAnalysis){
 if(parsed.flags.supplement||parsed.flags.secondOrder||parsed.flags.possibleCorrection)return "補入庫或二次收單的單據關係需要確認";
 if(status==="multiple")return "同一天有多個直播場次或購物車";
 if(status==="not_found")return "備註有場次線索，但目前查無對應直播場次";
 if(status==="unavailable")return "目前無法核對 Ragic 直播場次";
 return parsed.reason;
}
async function reanalyze(actorRole:string):Promise<AnalysisStats>{
 const running=await db.selectFrom("arrivalAnalysisRuns").select("id").where("status","=","running").where("startedAt",">",new Date(Date.now()-5*60_000)).executeTakeFirst();
 if(running)throw new Error("重新分析正在進行，請稍後再重新整理。");
 const run=await db.insertInto("arrivalAnalysisRuns").values({actorRole,status:"running",statistics:{}}).returning("id").executeTakeFirstOrThrow();
 try{
  const sources=await sourceAsns();
  const parsed=sources.map(source=>({source,parsed:ArrivalKeys.analyzeNote(source.notes,source.referenceTime)}));
  const months=[...new Set(parsed.flatMap(row=>row.parsed.dates.map(date=>date.slice(0,7))))];
  const monthResults=new Map<string,{ok:boolean;sessions:PossibleSession[]}>();
  if(RagicLiveSessions.isConfigured()){
   try{
    const fetched=await RagicLiveSessions.fetchMonths(months);
    for(const month of months)monthResults.set(month,{ok:true,sessions:(fetched.get(month)??[]).filter(s=>!!s.host).map(s=>({id:s.id,code:s.code,host:s.host!,date:s.date,cart:s.cart}))});
   }catch(error){
    console.error("ragic fetch for analysis failed",error instanceof Error?error.message:"unknown");
    months.forEach(month=>monthResults.set(month,{ok:false,sessions:[]}));
   }
  }else months.forEach(month=>monthResults.set(month,{ok:false,sessions:[]}));
  // Previous results: when Ragic cannot be reached this time, keep an earlier confirmed match for the same host/date
  // instead of wiping it (otherwise a transient Ragic failure makes session arrival rates jump).
  const previous=new Map((await db.selectFrom("arrivalNoteAnalysis").select(["asnNumber","ragicStatus","matchedSessionId","matchedSessionCode","matchedSessionHost","matchedSessionDate","matchedSessionCart"]).execute()).map(r=>[r.asnNumber,r]));
  const analyzedAt=new Date();
  const values=parsed.map(({source,parsed})=>{
   let ragicStatus="not_needed",possible:PossibleSession[]=[];
   let matched:PossibleSession|null=null;
   if(parsed.classification==="single"&&parsed.primaryDate&&parsed.primaryHost){
    const month=monthResults.get(parsed.primaryDate.slice(0,7));
    const prev=previous.get(source.asnNumber);
    const prevDate=prev?.matchedSessionDate?new Date(prev.matchedSessionDate as unknown as string|Date).toISOString().slice(0,10):null;
    if(!month?.ok){
     if(prev?.ragicStatus==="matched"&&prev.matchedSessionId&&prevDate===parsed.primaryDate&&normalizeHost(prev.matchedSessionHost)===parsed.primaryHost){
      matched={id:prev.matchedSessionId,code:prev.matchedSessionCode??"",host:prev.matchedSessionHost!,date:prevDate,cart:prev.matchedSessionCart};
      possible=[matched];ragicStatus="matched";
     }else ragicStatus="unavailable";
    }else{
     possible=month.sessions.filter(s=>s.date===parsed.primaryDate&&normalizeHost(s.host)===parsed.primaryHost);
     ragicStatus=possible.length===1?"matched":possible.length>1?"multiple":"not_found";
     if(ragicStatus==="matched")matched=possible[0];
    }
   }
   const needsReview=parsed.classification!=="single"||parsed.flags.supplement||parsed.flags.secondOrder||parsed.flags.possibleCorrection||ragicStatus!=="matched";
   return {asnNumber:source.asnNumber,rawNotes:source.notes,referenceTime:source.referenceTime,classification:parsed.classification,
    recognizedHosts:parsed.hosts,recognizedDates:parsed.dates,recognizedMonths:parsed.months,flags:parsed.flags,
    knownText:parsed.known,neededText:ragicNeed(ragicStatus,parsed),reason:ragicReason(ragicStatus,parsed),ragicStatus,
    matchedSessionId:matched?.id??null,matchedSessionCode:matched?.code??null,matchedSessionHost:matched?.host??null,
    matchedSessionDate:matched?.date??null,matchedSessionCart:matched?.cart??null,possibleSessions:possible,needsReview,analyzedAt,ruleVersion:2};
  });
  await db.transaction().execute(async trx=>{
   for(let i=0;i<values.length;i+=200)await trx.insertInto("arrivalNoteAnalysis").values(values.slice(i,i+200))
    .onConflict(c=>c.column("asnNumber").doUpdateSet(eb=>({
     rawNotes:eb.ref("excluded.rawNotes"),referenceTime:eb.ref("excluded.referenceTime"),classification:eb.ref("excluded.classification"),
     recognizedHosts:eb.ref("excluded.recognizedHosts"),recognizedDates:eb.ref("excluded.recognizedDates"),recognizedMonths:eb.ref("excluded.recognizedMonths"),
     flags:eb.ref("excluded.flags"),knownText:eb.ref("excluded.knownText"),neededText:eb.ref("excluded.neededText"),reason:eb.ref("excluded.reason"),
     ragicStatus:eb.ref("excluded.ragicStatus"),matchedSessionId:eb.ref("excluded.matchedSessionId"),matchedSessionCode:eb.ref("excluded.matchedSessionCode"),
     matchedSessionHost:eb.ref("excluded.matchedSessionHost"),matchedSessionDate:eb.ref("excluded.matchedSessionDate"),
     matchedSessionCart:eb.ref("excluded.matchedSessionCart"),possibleSessions:eb.ref("excluded.possibleSessions"),needsReview:eb.ref("excluded.needsReview"),
     analyzedAt:eb.ref("excluded.analyzedAt"),ruleVersion:eb.ref("excluded.ruleVersion")
    }))).execute();
  });
  const manual=await sql<{manualLines:string;assignedLines:string;pendingLines:string;excludedLines:string;manualAsns:string}>`
   SELECT count(*) AS "manualLines",count(*) FILTER(WHERE status='assigned') AS "assignedLines",
    count(*) FILTER(WHERE status='pending') AS "pendingLines",count(*) FILTER(WHERE status='excluded') AS "excludedLines",
    count(DISTINCT asn_number) AS "manualAsns" FROM arrival_assignment_overrides`.execute(db);
  const m=manual.rows[0];
  const stats:AnalysisStats={
   itemLines:sources.reduce((sum,row)=>sum+Number(row.itemCount),0),totalAsns:sources.length,
   autoAsns:values.filter(row=>!row.needsReview).length,reviewAsns:values.filter(row=>row.needsReview).length,
   multiAsns:values.filter(row=>row.classification==="multiple"||row.ragicStatus==="multiple").length,
   insufficientAsns:values.filter(row=>row.classification==="insufficient").length,
   noInfoAsns:values.filter(row=>row.classification==="none").length,
   supplementAsns:values.filter(row=>{const f=row.flags as ArrivalKeys.NoteFlags;return f.supplement||f.secondOrder||f.possibleCorrection;}).length,
   manualLines:Number(m.manualLines),assignedLines:Number(m.assignedLines),pendingLines:Number(m.pendingLines),
   excludedLines:Number(m.excludedLines),manualAsns:Number(m.manualAsns)
  };
  await db.updateTable("arrivalAnalysisRuns").set({status:"succeeded",finishedAt:new Date(),statistics:stats as unknown as JsonObject}).where("id","=",run.id).execute();
  return stats;
 }catch(error){
  await db.updateTable("arrivalAnalysisRuns").set({status:"failed",finishedAt:new Date(),errorMessage:error instanceof Error?error.message.slice(0,1000):"unknown"}).where("id","=",run.id).execute();
  throw error;
 }
}
async function latestStats():Promise<AnalysisStats|null>{
 const row=await db.selectFrom("arrivalAnalysisRuns").select("statistics").where("status","=","succeeded").orderBy("finishedAt","desc").executeTakeFirst();
 return row?.statistics as unknown as AnalysisStats|null??null;
}
export const ArrivalAnalysis=Object.freeze({reanalyze,latestStats,sourceAsns});