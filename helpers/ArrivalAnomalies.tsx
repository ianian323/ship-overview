import { sql } from "kysely";
import { db } from "./db";
import * as RagicLiveSessions from "./RagicLiveSessions";
import { ArrivalAnalysis } from "./ArrivalAnalysis";
import type { InputType as ActionInput,OutputType as ActionOutput } from "../endpoints/inventory-anomaly-actions_POST.schema";
import type { Anomaly,AnomalyLine,AnomalyStatus,OutputType,PossibleSession } from "../endpoints/inventory-anomalies_GET.schema";
import type { ArrivalAssignmentStatus,JsonObject } from "./schema";

type SourceRow={asnNumber:string;lineIndex:number;sku:string;name:string|null;notes:string|null;expected:string|null;received:string|null};
const numeric=(x:string|null)=>x===null?null:Number(x);
const dateOnly=(value:Date|string|null)=>value?new Date(value).toISOString().slice(0,10):null;
function actionError(message:string){const error=new Error(message);error.name="ArrivalActionError";return error;}
async function sourceRows(){
 return (await sql<SourceRow>`
  SELECT a.asn_number AS "asnNumber",l.line_index AS "lineIndex",l.sku,
   COALESCE(r.name,l.name,v.name,(SELECT max(i.name) FROM wms_order_items i WHERE i.sku=l.sku)) AS name,
   a.warehouse_notes AS notes,l.expected_quantity AS expected,l.received_quantity AS received
  FROM wms_asn_lines l JOIN wms_asns a ON a.asn_number=l.asn_number
  LEFT JOIN wms_inventory v ON v.sku=l.sku LEFT JOIN product_name_registry r ON r.sku=l.sku
  WHERE l.sku IS NOT NULL AND l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'
   AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
   AND a.status IS DISTINCT FROM 'Voided' AND a.stage IS DISTINCT FROM 'VOID'
  ORDER BY a.last_seen_at DESC,l.asn_number,l.line_index`.execute(db)).rows;
}
async function list():Promise<OutputType>{
 const [found,analyses,overrides,audits,stats]=await Promise.all([
  sourceRows(),db.selectFrom("arrivalNoteAnalysis").selectAll().execute(),
  db.selectFrom("arrivalAssignmentOverrides").selectAll().execute(),
  sql<{asnNumber:string;lineIndex:number;action:"assign"|"pending"|"exclude"|"restore";actorRole:string;handlingNote:string|null;createdAt:Date}>`
   SELECT asn_number AS "asnNumber",line_index AS "lineIndex",action,actor_role AS "actorRole",handling_note AS "handlingNote",created_at AS "createdAt"
   FROM (SELECT *,row_number() OVER(PARTITION BY asn_number,line_index ORDER BY created_at DESC,id DESC) rn FROM arrival_assignment_audit) h
   WHERE rn<=5 ORDER BY created_at DESC`.execute(db),
  ArrivalAnalysis.latestStats()
 ]);
 const analysisMap=new Map(analyses.map(a=>[a.asnNumber,a]));
 const overrideMap=new Map(overrides.map(o=>[`${o.asnNumber}|${o.lineIndex}`,o]));
 const historyMap=new Map<string,typeof audits.rows>();
 for(const h of audits.rows){const key=`${h.asnNumber}|${h.lineIndex}`;historyMap.set(key,[...(historyMap.get(key)??[]),h]);}
 const groups=new Map<string,SourceRow[]>();
 for(const row of found)groups.set(row.asnNumber,[...(groups.get(row.asnNumber)??[]),row]);
 const rows:Anomaly[]=[];
 for(const [asnNumber,sourceLines] of groups){
  const analysis=analysisMap.get(asnNumber);const hasManual=sourceLines.some(l=>overrideMap.has(`${asnNumber}|${l.lineIndex}`));
  if(!analysis||(!analysis.needsReview&&!hasManual))continue;
  const lines:AnomalyLine[]=sourceLines.map(line=>{
   const key=`${asnNumber}|${line.lineIndex}`,manual=overrideMap.get(key);
   return {id:key,lineIndex:line.lineIndex,sku:line.sku,name:line.name,expected:numeric(line.expected),received:numeric(line.received),
    manual:manual?{status:manual.status,sessionId:manual.sessionId,sessionCode:manual.sessionCode,sessionHost:manual.sessionHost,sessionDate:dateOnly(manual.sessionDate),sessionCart:manual.sessionCart,reason:manual.reason,note:manual.handlingNote,updatedBy:manual.updatedBy,updatedAt:manual.updatedAt.toISOString(),version:manual.version}:null,
    history:(historyMap.get(key)??[]).map(h=>({action:h.action,actorRole:h.actorRole,note:h.handlingNote,createdAt:h.createdAt.toISOString()}))};
  });
  const lineStates=lines.map(line=>!line.manual?(analysis.needsReview?"open":"completed"):line.manual.status==="pending"?"pending":line.manual.status==="assigned"?"completed":"excluded");
  const status:AnomalyStatus=lineStates.includes("open")?"open":lineStates.includes("pending")?"pending":lineStates.every(s=>s==="excluded")?"excluded":"completed";
  const currentSession=analysis.matchedSessionId&&analysis.matchedSessionHost&&analysis.matchedSessionDate?{id:analysis.matchedSessionId,code:analysis.matchedSessionCode??analysis.matchedSessionId,host:analysis.matchedSessionHost,date:dateOnly(analysis.matchedSessionDate)!,cart:analysis.matchedSessionCart}:null;
  const assigned=lines.filter(l=>l.manual?.status==="assigned"&&l.manual.sessionId);
  const manualConflict=assigned.some(l=>currentSession&&l.manual!.sessionId!==currentSession.id);
  rows.push({id:asnNumber,asnNumber,notes:analysis.rawNotes,itemCount:lines.length,classification:analysis.classification as Anomaly["classification"],
   recognizedHosts:analysis.recognizedHosts as string[],recognizedDates:analysis.recognizedDates as string[],recognizedMonths:analysis.recognizedMonths as string[],
   flags:analysis.flags as {supplement:boolean;secondOrder:boolean;possibleCorrection:boolean},known:analysis.knownText,needed:analysis.neededText,reason:analysis.reason,
   ragicStatus:analysis.ragicStatus as Anomaly["ragicStatus"],currentSession,possibleSessions:analysis.possibleSessions as unknown as PossibleSession[],status,manualConflict,
   analyzedAt:analysis.analyzedAt.toISOString(),lines});
 }
 const summary:Record<AnomalyStatus,number>={open:0,pending:0,completed:0,excluded:0};rows.forEach(r=>summary[r.status]++);
 rows.sort((a,b)=>({open:0,pending:1,completed:2,excluded:3}[a.status]-{open:0,pending:1,completed:2,excluded:3}[b.status])||b.analyzedAt.localeCompare(a.analyzedAt));
 return {rows,total:rows.length,summary,stats,lastAnalyzedAt:analyses.map(a=>a.analyzedAt.toISOString()).sort().at(-1)??null,
  disclaimer:"系統先依入庫單備註判斷；只有資訊不足、多場次或補單關係不明時才請主管確認。人工結果只影響本平台，不修改 WMS 或 Ragic。"};
}
async function apply(input:ActionInput,actorRole:string):Promise<ActionOutput>{
 const duplicate=await db.selectFrom("arrivalAssignmentAudit").select("id").where("requestId","=",`${input.requestId}:0`).executeTakeFirst();
 if(duplicate)return {updated:0,recalculated:[]};
 let verified=input.session;
 if(input.action==="assign"){
  if(!verified||!RagicLiveSessions.isConfigured())throw actionError("目前無法驗證 Ragic 場次，請稍後再試。");
  const sessions=await RagicLiveSessions.fetchMonth(verified.date.slice(0,7));const actual=sessions.find(s=>s.id===verified!.id);
  if(!actual||actual.code!==verified.code||actual.date!==verified.date||actual.host!==verified.host||(actual.cart??null)!==(verified.cart??null))throw actionError("選擇的 Ragic 場次已變更，請重新讀取後再指定。");
  verified={id:actual.id,code:actual.code,host:actual.host!,date:actual.date,cart:actual.cart};
 }
 const recalculated=new Map<string,{sessionId:string;date:string;host:string}>();
 await db.transaction().execute(async trx=>{
  for(let index=0;index<input.items.length;index++){
   const item=input.items[index];
   const line=await trx.selectFrom("wmsAsnLines as l").innerJoin("wmsAsns as a","a.asnNumber","l.asnNumber")
    .select(["l.asnNumber","l.lineIndex","l.sku"]).where("l.asnNumber","=",item.asnNumber).where("l.lineIndex","=",item.lineIndex).where("l.sku","=",item.sku).forUpdate().executeTakeFirst();
   if(!line||!line.sku)throw actionError("部分入庫明細已不存在，請重新整理後再處理。");
   const analysis=await trx.selectFrom("arrivalNoteAnalysis").selectAll().where("asnNumber","=",item.asnNumber).executeTakeFirst();
   const old=await trx.selectFrom("arrivalAssignmentOverrides").selectAll().where("asnNumber","=",item.asnNumber).where("lineIndex","=",item.lineIndex).forUpdate().executeTakeFirst();
   const original:JsonObject=analysis?{classification:analysis.classification,hosts:analysis.recognizedHosts,dates:analysis.recognizedDates,reason:analysis.reason,matchedSessionId:analysis.matchedSessionId}:{source:"unassigned"};
   if(old?.status==="assigned"&&old.sessionId&&old.sessionDate&&old.sessionHost)recalculated.set(old.sessionId,{sessionId:old.sessionId,date:dateOnly(old.sessionDate)!,host:old.sessionHost});
   let modified:JsonObject|null=null;
   if(input.action==="restore")await trx.deleteFrom("arrivalAssignmentOverrides").where("asnNumber","=",item.asnNumber).where("lineIndex","=",item.lineIndex).execute();
   else{
    const status:ArrivalAssignmentStatus=input.action==="assign"?"assigned":input.action==="exclude"?"excluded":"pending";
    const values={asnNumber:item.asnNumber,lineIndex:item.lineIndex,sku:item.sku,status,
     sessionId:input.action==="assign"?verified!.id:null,sessionCode:input.action==="assign"?verified!.code:null,sessionHost:input.action==="assign"?verified!.host:null,
     sessionDate:input.action==="assign"?verified!.date:null,sessionCart:input.action==="assign"?verified!.cart:null,reason:input.action==="exclude"?input.reason!:null,
     handlingNote:input.note??null,originalHost:analysis?.matchedSessionHost??null,originalDate:analysis?.matchedSessionDate??null,originalSource:"warehouse_note",updatedBy:actorRole,updatedAt:new Date()};
    await trx.insertInto("arrivalAssignmentOverrides").values(values).onConflict(c=>c.columns(["asnNumber","lineIndex"]).doUpdateSet({...values,version:sql`arrival_assignment_overrides.version + 1`})).execute();
    modified={status,sessionId:values.sessionId,sessionCode:values.sessionCode,sessionHost:values.sessionHost,sessionDate:values.sessionDate,sessionCart:values.sessionCart,reason:values.reason,note:values.handlingNote};
    if(input.action==="assign")recalculated.set(verified!.id,{sessionId:verified!.id,date:verified!.date,host:verified!.host});
   }
   const previous:JsonObject|null=old?{status:old.status,sessionId:old.sessionId,sessionCode:old.sessionCode,sessionHost:old.sessionHost,sessionDate:dateOnly(old.sessionDate),sessionCart:old.sessionCart,reason:old.reason,note:old.handlingNote,version:old.version}:null;
   await trx.insertInto("arrivalAssignmentAudit").values({requestId:`${input.requestId}:${index}`,asnNumber:item.asnNumber,lineIndex:item.lineIndex,sku:item.sku,action:input.action,actorRole,originalJudgement:original,previousResult:previous,modifiedResult:modified,handlingNote:input.note??input.reason??null}).execute();
  }
 });
 return {updated:input.items.length,recalculated:[...recalculated.values()]};
}
export const ArrivalAnomalies=Object.freeze({list,apply,isActionError:(error:unknown)=>error instanceof Error&&error.name==="ArrivalActionError"});