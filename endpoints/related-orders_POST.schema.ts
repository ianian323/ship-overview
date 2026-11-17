import { z } from "zod";
import superjson from "superjson";
export const schema=z.object({term:z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9_-]+$/)}).strict();
export type InputType=z.infer<typeof schema>;
export type OutputType={groups:{number:string;shipments:{orderNumber:string;externalNumber:string|null;relation:string;stage:string|null;status:string|null;createdInWmsAt:string|null;shippedAt:string|null;lastSeenAt:string}[]}[];hasMore:boolean;source:string};
export async function postRelatedOrders(input:InputType,init?:RequestInit):Promise<OutputType>{
 const response=await fetch("/_api/related-orders",{...init,method:"POST",credentials:"include",headers:{"Content-Type":"application/json","X-Shipping-Client":"1"},body:superjson.stringify(schema.parse(input)),cache:"no-store"});
 const body=superjson.parse<OutputType&{error?:string}>(await response.text());
 if(response.status===401){window.dispatchEvent(new Event("shipping-session-expired"));throw new Error("登入已過期，請重新登入。");}
 if(!response.ok)throw new Error(body.error??"無法搜尋相關出庫單。");
 return body;
}