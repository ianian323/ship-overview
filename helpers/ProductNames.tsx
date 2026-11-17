import { sql } from "kysely";
import { db } from "./db";
import { ArrivalKeys } from "./ArrivalKeys";
import { WmsInventory } from "./WmsInventory";

const hasChinese=(value:string|null|undefined)=>!!value&&/\p{Script=Han}/u.test(value);
const clean=(value:string,max=256)=>value.trim().replace(/[\u0000-\u001f]/g," ").slice(0,max);
const attemptedSources=["人工確認名稱","WMS 入庫明細","WMS 庫存商品資料","歷史出庫商品名稱","已確認的本地商品對照"];
type Stats={checked:number;missingBefore:number;filled:number;remaining:number;conflicts:number};

async function collectCandidates(){
 await sql`INSERT INTO product_name_candidates(sku,name,source,source_reference)
   SELECT DISTINCT sku,btrim(name),'wms_asn','inbound order line' FROM wms_asn_lines
   WHERE sku IS NOT NULL AND name IS NOT NULL AND btrim(name)<>'' AND name ~ '[一-龥]'
   ON CONFLICT DO NOTHING`.execute(db);
 await sql`INSERT INTO product_name_candidates(sku,name,source,source_reference)
   SELECT sku,btrim(name),'wms_inventory','current inventory' FROM wms_inventory
   WHERE name IS NOT NULL AND btrim(name)<>'' AND name ~ '[一-龥]' ON CONFLICT DO NOTHING`.execute(db);
 await sql`INSERT INTO product_name_candidates(sku,name,source,source_reference)
   SELECT DISTINCT sku,btrim(name),'outbound_history','saved outbound item' FROM wms_order_items
   WHERE sku IS NOT NULL AND name IS NOT NULL AND btrim(name)<>'' AND name ~ '[一-龥]' AND is_order_marker=false
   ON CONFLICT DO NOTHING`.execute(db);
}

async function summary():Promise<Stats>{
 const result=await sql<{checked:string;remaining:string;conflicts:string}>`
 WITH valid AS (
  SELECT DISTINCT l.sku FROM wms_asn_lines l JOIN wms_asns a USING(asn_number)
  WHERE l.sku IS NOT NULL AND l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'
   AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
   AND a.status IS DISTINCT FROM 'Voided' AND a.stage IS DISTINCT FROM 'VOID'
 ), c AS (SELECT sku,count(DISTINCT name) n FROM product_name_candidates GROUP BY sku)
 SELECT count(*) checked,count(*) FILTER(WHERE r.sku IS NULL) remaining,
 count(*) FILTER(WHERE COALESCE(c.n,0)>1) conflicts
 FROM valid v LEFT JOIN product_name_registry r USING(sku) LEFT JOIN c USING(sku)`.execute(db);
 const row=result.rows[0];
 return {checked:Number(row.checked),missingBefore:Number(row.remaining),filled:0,remaining:Number(row.remaining),conflicts:Number(row.conflicts)};
}

async function applyStoredSources(actor="system"):Promise<Stats>{
 await collectCandidates();
 const before=await summary();
 const inserted=await sql<{sku:string;name:string;source:string}>`
   WITH valid AS (
    SELECT DISTINCT l.sku FROM wms_asn_lines l JOIN wms_asns a USING(asn_number)
    WHERE l.sku IS NOT NULL AND l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'
      AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
      AND a.status IS DISTINCT FROM 'Voided' AND a.stage IS DISTINCT FROM 'VOID'
   ), one_name AS (
    SELECT c.sku,min(c.name) AS name,
      (array_agg(c.source ORDER BY CASE c.source WHEN 'manual' THEN 1 WHEN 'manual_import' THEN 1 WHEN 'wms_asn' THEN 2 WHEN 'wms_inventory' THEN 3 WHEN 'outbound_history' THEN 4 ELSE 5 END))[1] AS source,
      count(DISTINCT c.name) AS names
    FROM product_name_candidates c JOIN valid v USING(sku) GROUP BY c.sku
   )
   INSERT INTO product_name_registry(sku,name,source,source_reference,confirmed,updated_by)
   SELECT sku,name,source,'automatic verified source',true,${actor} FROM one_name WHERE names=1
   ON CONFLICT (sku) DO NOTHING RETURNING sku,name,source`.execute(db);
 if(inserted.rows.length)await db.insertInto("productNameAudit").values(inserted.rows.map((row,index)=>({
  requestId:`auto:${Date.now()}:${index}:${row.sku}`,sku:row.sku,action:"auto_fill",actorRole:actor,newName:row.name,source:row.source,note:"單一且無衝突的已驗證來源"
 }))).onConflict(c=>c.column("requestId").doNothing()).execute();
 await sql`UPDATE wms_inventory i SET name=r.name
   FROM product_name_registry r WHERE r.sku=i.sku
     AND (i.name IS NULL OR i.name !~ '[一-龥]')`.execute(db);
 const after=await summary();
 return {checked:after.checked,missingBefore:before.remaining,filled:inserted.rows.length,remaining:after.remaining,conflicts:after.conflicts};
}

async function recheck(skus:string[],actor:string){
 const unique=[...new Set(skus.map(s=>s.trim()).filter(Boolean))].slice(0,200);
 if(!unique.length)return {...await applyStoredSources(actor),failure:null as string|null};
 let failure:string|null=null;
 try{await WmsInventory.lookup(unique);}catch(error){failure=error instanceof Error?error.message:"WMS 查詢未完成";}
 const result=await applyStoredSources(actor);
 const now=new Date();
 await db.insertInto("productNameChecks").values(unique.map(sku=>({sku,lastCheckedAt:now,attemptedSources,result:failure?"not_found":"checked",reason:failure,checkedBy:actor})))
  .onConflict(c=>c.column("sku").doUpdateSet({lastCheckedAt:now,attemptedSources,result:failure?"not_found":"checked",reason:failure,checkedBy:actor})).execute();
 return {...result,failure};
}

async function list(){
 await collectCandidates();
 const result=await sql<any>`
 WITH valid AS (
  SELECT l.sku,min(l.asn_number) as asn_number,min(a.warehouse_notes) as notes
  FROM wms_asn_lines l JOIN wms_asns a USING(asn_number)
  WHERE l.sku IS NOT NULL AND l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'
   AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
   AND a.status IS DISTINCT FROM 'Voided' AND a.stage IS DISTINCT FROM 'VOID'
  GROUP BY l.sku
 ), c AS (
  SELECT sku,array_agg(DISTINCT name ORDER BY name) names,array_agg(DISTINCT source ORDER BY source) sources,count(DISTINCT name) name_count
  FROM product_name_candidates GROUP BY sku
 )
 SELECT v.sku,v.asn_number,v.notes,r.name,r.source,c.names,c.sources,COALESCE(c.name_count,0) name_count,
  ch.last_checked_at,ch.reason AS check_reason,h.status,h.handling_note,h.resolution,h.updated_by,h.updated_at
 FROM valid v LEFT JOIN product_name_registry r USING(sku) LEFT JOIN c USING(sku)
 LEFT JOIN product_name_checks ch USING(sku) LEFT JOIN product_name_help h USING(sku)
 WHERE r.sku IS NULL OR COALESCE(c.name_count,0)>1
 ORDER BY CASE WHEN r.sku IS NULL THEN 0 ELSE 1 END,v.sku LIMIT 1000`.execute(db);
 const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Taipei",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
 const rows=result.rows.map((row:any)=>{
  const key=ArrivalKeys.fromNote(row.notes,today)??ArrivalKeys.fromSku(row.sku);
  const conflict=Number(row.nameCount)>1;
  const missing=!row.name;
  const status=row.status??(missing||conflict?"open":"completed");
  return {sku:row.sku,asnNumber:row.asnNumber,session:key?{host:key.host??"未辨識",date:key.date}:null,currentName:row.name??null,candidates:row.names??[],status,
   reason:conflict?"同一個商品編號出現不同名稱，請確認哪一個才是正確的。":"倉庫目前提供的資料只有商品編號，沒有商品名稱，需要協助確認這個編號實際是哪一項商品。",
   needed:conflict?"請確認正確的中文商品名稱。":"請倉庫協助查核商品編號，或直接填寫正確的中文商品名稱。",
   lastCheckedAt:row.lastCheckedAt?.toISOString?.()??null,
   triedSources:row.sources?.length?row.sources.map((s:string)=>s==="wms_asn"?"WMS 入庫明細":s==="wms_inventory"?"WMS 庫存商品資料":s==="outbound_history"?"歷史出庫商品名稱":"已確認資料"):attemptedSources,
   handlingNote:row.handlingNote??null,resolution:row.resolution??null,updatedBy:row.updatedBy??null,updatedAt:row.updatedAt?.toISOString?.()??null};
 });
 const totals=await summary();
 return {rows,summary:{...totals,open:rows.filter((r:any)=>r.status==="open").length,pending:rows.filter((r:any)=>r.status==="pending").length,completed:rows.filter((r:any)=>r.status==="completed").length}};
}

async function setName(input:{requestId:string;sku:string;name:string;note?:string},actor:string,source="manual"){
 const name=clean(input.name);if(!hasChinese(name))throw new Error("請填寫可確認的中文商品名稱。");
 await db.transaction().execute(async trx=>{
  if(await trx.selectFrom("productNameAudit").select("id").where("requestId","=",input.requestId).executeTakeFirst())return;
  const previous=await trx.selectFrom("productNameRegistry").selectAll().where("sku","=",input.sku).forUpdate().executeTakeFirst();
  await trx.insertInto("productNameCandidates").values({sku:input.sku,name,source,sourceReference:input.note??"manual confirmation"}).onConflict(c=>c.doNothing()).execute();
  await trx.insertInto("productNameRegistry").values({sku:input.sku,name,source,sourceReference:input.note??null,confirmed:true,updatedBy:actor,updatedAt:new Date()})
   .onConflict(c=>c.column("sku").doUpdateSet({name,source,sourceReference:input.note??null,confirmed:true,updatedBy:actor,updatedAt:new Date(),version:sql`product_name_registry.version + 1`})).execute();
  await trx.insertInto("wmsInventory").values({sku:input.sku,name,checkedAt:new Date()})
   .onConflict(c=>c.column("sku").doUpdateSet({name})).execute();
  await trx.insertInto("productNameHelp").values({sku:input.sku,status:"completed",resolution:input.note??"已確認中文商品名稱",updatedBy:actor,updatedAt:new Date()})
   .onConflict(c=>c.column("sku").doUpdateSet({status:"completed",resolution:input.note??"已確認中文商品名稱",updatedBy:actor,updatedAt:new Date(),version:sql`product_name_help.version + 1`})).execute();
  await trx.insertInto("productNameAudit").values({requestId:input.requestId,sku:input.sku,action:"set_name",actorRole:actor,previousName:previous?.name??null,newName:name,source,note:input.note??null}).execute();
 });
}

async function mark(input:{requestId:string;sku:string;status:"open"|"pending"|"completed";note?:string},actor:string){
 await db.transaction().execute(async trx=>{
  if(await trx.selectFrom("productNameAudit").select("id").where("requestId","=",input.requestId).executeTakeFirst())return;
  await trx.insertInto("productNameHelp").values({sku:input.sku,status:input.status,handlingNote:input.note??null,resolution:input.status==="completed"?input.note??"已完成確認":null,updatedBy:actor,updatedAt:new Date()})
   .onConflict(c=>c.column("sku").doUpdateSet({status:input.status,handlingNote:input.note??null,resolution:input.status==="completed"?input.note??"已完成確認":null,updatedBy:actor,updatedAt:new Date(),version:sql`product_name_help.version + 1`})).execute();
  await trx.insertInto("productNameAudit").values({requestId:input.requestId,sku:input.sku,action:"mark_"+input.status,actorRole:actor,note:input.note??null}).execute();
 });
}

export const ProductNames=Object.freeze({summary,list,applyStoredSources,recheck,setName,mark});