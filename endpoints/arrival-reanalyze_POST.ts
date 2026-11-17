import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ArrivalAnalysis } from "../helpers/ArrivalAnalysis";
const headers={"Content-Type":"application/json","Cache-Control":"no-store"};
export async function handle(request:Request){try{const session=await ShippingAccess.requireSession(request,"manager");return new Response(superjson.stringify(await ArrivalAnalysis.reanalyze(session.role)),{headers});}catch(error){if(error instanceof Error&&error.message.includes("重新分析正在進行"))return new Response(superjson.stringify({error:error.message}),{status:409,headers});return ShippingAccess.failure(error);}}