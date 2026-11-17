import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ArrivalAnomalies } from "../helpers/ArrivalAnomalies";
export async function handle(request:Request){
 try{await ShippingAccess.requireSession(request,"manager");return new Response(superjson.stringify(await ArrivalAnomalies.list()),{headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});}
 catch(error){return ShippingAccess.failure(error);}
}