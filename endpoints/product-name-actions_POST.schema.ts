import { z } from "zod";
import superjson from "superjson";
const row=z.object({sku:z.string().trim().min(1).max(128),name:z.string().trim().min(1).max(256),note:z.string().trim().max(1000).optional(),requestId:z.string().uuid()});
export const schema=z.discriminatedUnion("action",[
 z.object({action:z.literal("recheck"),skus:z.array(z.string().trim().min(1).max(128)).min(1).max(200)}),
 z.object({action:z.literal("set_name"),row}),
 z.object({action:z.literal("bulk_set_name"),rows:z.array(row).min(1).max(1000)}),
 z.object({action:z.literal("mark"),requestId:z.string().uuid(),sku:z.string().trim().min(1).max(128),status:z.enum(["open","pending","completed"]),note:z.string().trim().max(1000).optional()})
]);
export type InputType=z.infer<typeof schema>;
export type OutputType={updated:number;stats?:{checked:number;missingBefore:number;filled:number;remaining:number;conflicts:number};failure?:string|null};
export async function postProductNameActions(input:InputType):Promise<OutputType>{const response=await fetch("/_api/product-name-actions",{method:"POST",credentials:"include",headers:{"Content-Type":"application/json","X-Shipping-Client":"1"},body:superjson.stringify(input)});const text=await response.text();if(response.status===401){window.dispatchEvent(new Event("shipping-session-expired"));throw new Error("登入已過期");}const data=superjson.parse<any>(text);if(!response.ok)throw new Error(data?.error??"商品名稱處理失敗");return data;}