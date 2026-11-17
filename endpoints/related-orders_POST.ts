import superjson from "superjson";
import { schema } from "./related-orders_POST.schema";
import { RelatedOrderSearch } from "../helpers/RelatedOrderSearch";
import { ShippingAccess } from "../helpers/ShippingAccess";
const headers={"Content-Type":"application/json","Cache-Control":"no-store"};
export async function handle(request:Request){
 try{
  await ShippingAccess.requireSession(request,"user");
  const raw=await request.text();if(raw.length>512)return new Response(superjson.stringify({error:"查詢內容過長。"}),{status:413,headers});
  let input:unknown;try{input=superjson.parse(raw);}catch{return new Response(superjson.stringify({error:"查詢格式不正確。"}),{status:400,headers});}
  const parsed=schema.safeParse(input);if(!parsed.success)return new Response(superjson.stringify({error:"請輸入至少 4 碼訂單編號。"}),{status:400,headers});
  return new Response(superjson.stringify(await RelatedOrderSearch.search(parsed.data.term)),{headers});
 }catch(error){return ShippingAccess.failure(error);}
}