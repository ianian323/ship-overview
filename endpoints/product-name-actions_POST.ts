import superjson from "superjson";
import { schema } from "./product-name-actions_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ProductNames } from "../helpers/ProductNames";
const headers={"Content-Type":"application/json","Cache-Control":"no-store"};
export async function handle(request:Request){try{const session=await ShippingAccess.requireSession(request,"manager");const raw=await request.text();if(raw.length>500000)return new Response(superjson.stringify({error:"匯入資料過大。"}),{status:413,headers});const parsed=schema.safeParse(superjson.parse(raw));if(!parsed.success)return new Response(superjson.stringify({error:"請檢查商品編號、中文名稱與操作內容。"}),{status:400,headers});const input=parsed.data;
 if(input.action==="recheck"){const result=await ProductNames.recheck(input.skus,session.role);return new Response(superjson.stringify({updated:input.skus.length,stats:result,failure:result.failure}),{headers});}
 if(input.action==="set_name"){await ProductNames.setName(input.row,session.role);return new Response(superjson.stringify({updated:1}),{headers});}
 if(input.action==="bulk_set_name"){const seen=new Set<string>();for(const row of input.rows){if(seen.has(row.sku))return new Response(superjson.stringify({error:"匯入資料有重複商品編號，請先整理後再匯入。"}),{status:400,headers});seen.add(row.sku);}for(const row of input.rows)await ProductNames.setName(row,session.role,"manual_import");return new Response(superjson.stringify({updated:input.rows.length}),{headers});}
 await ProductNames.mark(input,session.role);return new Response(superjson.stringify({updated:1}),{headers});
 }catch(error){return ShippingAccess.failure(error);}}