import type { AppCallContext } from "@floot/apps";
import { z } from "zod";
import { ProductNames } from "./ProductNames";
import { WmsSync } from "./WmsSync";
import { ArrivalAnalysis } from "./ArrivalAnalysis";
import { CompanyArrivals } from "./CompanyArrivals";
import { ArrivalReports } from "./ArrivalReports";
import { RelatedOrderSearch } from "./RelatedOrderSearch";

function owner(ctx:AppCallContext){if(!ctx.caller.sameOwner)throw new Error("Only the project owner may run product-name maintenance.");}

/** Returns aggregate product-name coverage without exposing product or customer data. */
export async function inspectProductNameCoverage(_input:Record<string,never>,ctx:AppCallContext):Promise<{checked:number;remaining:number;conflicts:number}>{
 owner(ctx);const result=await ProductNames.summary();return {checked:result.checked,remaining:result.remaining,conflicts:result.conflicts};
}

/** Re-reads one historical WMS inbound page and saves only permitted inbound fields and verified Chinese line names. */
export async function backfillInboundProductNamesPage(input:{from:string;to:string;page:number},ctx:AppCallContext):Promise<{page:number;saved:number;names:number;total:number|null;finished:boolean}>{
 owner(ctx);const parsed=z.object({from:z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),to:z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),page:z.number().int().min(1).max(1000)}).parse(input);
 return WmsSync.backfillAsnNames(parsed);
}

/** Applies only single, non-conflicting Chinese names from saved trusted sources; existing confirmed names win. */
export async function applyVerifiedProductNames(_input:Record<string,never>,ctx:AppCallContext):Promise<{checked:number;missingBefore:number;filled:number;remaining:number;conflicts:number}>{
 owner(ctx);return ProductNames.applyStoredSources("maintenance");
}

/** Rechecks up to 200 missing SKUs through the existing read-only WMS inventory query. */
export async function recheckMissingProductNames(input:{skus:string[]},ctx:AppCallContext):Promise<{checked:number;missingBefore:number;filled:number;remaining:number;conflicts:number;failure:string|null}>{
 owner(ctx);const parsed=z.object({skus:z.array(z.string().trim().min(1).max(128)).min(1).max(200)}).parse(input);return ProductNames.recheck(parsed.skus,"maintenance");
}

/** Re-analyzes saved inbound notes with the current rules; never changes WMS, Ragic, or manual assignments. */
export async function reanalyzeArrivalNotes(_input:Record<string,never>,ctx:AppCallContext){
 owner(ctx);return ArrivalAnalysis.reanalyze("maintenance");
}

/** Starts or continues the same read-only WMS operational sync used by the in-app update button. */
export async function runOperationalSyncStep(input:{runId?:string},ctx:AppCallContext){
 owner(ctx);
 const parsed=z.object({runId:z.string().regex(/^\d{1,18}$/).optional()}).parse(input);
 const id=parsed.runId??String((await WmsSync.start()).id);
 return WmsSync.view(await WmsSync.step(id));
}

/** Owner-only aggregate health check, without product or customer details. */
export async function inspectCompanyArrivalReport(_input:Record<string,never>,ctx:AppCallContext){
 owner(ctx);
 const result=await CompanyArrivals.report({state:"all",sort:"outstanding_desc",page:1});
 return {summary:result.summary,detailTotal:result.total,firstPage:result.rows.length,trendSince:result.trendSince,lastUpdatedAt:result.lastUpdatedAt,dataFrom:result.dataFrom,dataTo:result.dataTo};
}

/** Owner-only read-only verification of session assignment and grouped supplemental shipments. */
export async function inspectArrivalAndRelatedOrders(input:{date:string;host:string;sessionId?:string;orderNumber:string},ctx:AppCallContext){
 owner(ctx);
 const parsed=z.object({date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),host:z.string().trim().min(1).max(40),sessionId:z.string().trim().min(1).max(128).optional(),orderNumber:z.string().trim().regex(/^[A-Za-z0-9_-]{4,64}$/)}).parse(input);
 const [overview, session, confirmed, related]=await Promise.all([
  ArrivalReports.overview(),
  ArrivalReports.detail({date:parsed.date,host:parsed.host}),
  parsed.sessionId?ArrivalReports.detail({date:parsed.date,host:parsed.host,sessionId:parsed.sessionId}):Promise.resolve(null),
  RelatedOrderSearch.search(parsed.orderNumber)
 ]);
 return {arrivalGroups:overview.groups.length,sessionItems:session.items.length,pendingDateAsns:session.pendingDateAsns,confirmedSessionItems:confirmed?.items.length??null,confirmedExpected:confirmed?.totals.expected??null,relatedGroups:related.groups.length,relatedShipments:related.groups.find(g=>g.number===parsed.orderNumber)?.shipments.length??0};
}
