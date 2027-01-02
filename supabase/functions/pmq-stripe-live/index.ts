// Production preflight only. No checkout creation, card collection or financial mutations.
import {isLiveAnnualPrice,accountReadiness,verifySignature} from "./core.mjs";
const env=(k:string)=>Deno.env.get(k)||"";
const bound=env("PG_DEPLOYMENT_ENV")==="production"&&env("PG_PRODUCTION_PROJECT_REF")==="hunegzkfqeqjzwqjqsrp"&&env("SUPABASE_URL")==="https://hunegzkfqeqjzwqjqsrp.supabase.co";
const key=env("STRIPE_LIVE_SECRET_KEY"), price=env("STRIPE_LIVE_PRICE_ID"), hook=env("STRIPE_LIVE_WEBHOOK_SECRET");
const keyOK=key.startsWith("sk_live_")||key.startsWith("rk_live_"),priceOK=/^price_[A-Za-z0-9]{5,200}$/.test(price),hookOK=hook.startsWith("whsec_");
const headers={"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const read=async(path:string)=>{
 try{
  const r=await fetch("https://api.stripe.com"+path,{headers:{Authorization:"Bearer "+key,"Stripe-Version":"2024-06-20"},signal:AbortSignal.timeout(10000)});
  if(!r.ok)return {ok:false,status:r.status};
  return {ok:true,status:r.status,value:await r.json()};
 }catch{return {ok:false,status:0};}
};
let cached:Record<string,unknown>|null=null, checkedAt=0,pending:Promise<Record<string,unknown>>|null=null;
async function health(){
 const base={production_project:bound,live_key_configured:keyOK,price_configured:priceOK,webhook_secret_configured:hookOK,webhook_secret_present:hook.length>0,checkout_enabled:false};
 if(!bound||!keyOK||!priceOK)return base;
 if(cached&&Date.now()-checkedAt<60000)return cached;
 if(pending)return pending;
 pending=(async()=>{const [account,p]=await Promise.all([read("/v1/account"),read("/v1/prices/"+price)]);
 const result={...base,account_authenticated:account.ok,account_http_status:account.status,...(account.ok?accountReadiness(account.value):{}),price_http_status:p.status,price_verified:p.ok&&isLiveAnnualPrice(p.value,price)};
 cached=result;checkedAt=Date.now();return result;})();
 try{return await pending;}finally{pending=null;}
}
Deno.serve(async req=>{
 const path=new URL(req.url).pathname;
 if(req.method==="GET"&&path.endsWith("/health"))return json(await health());
 if(req.method==="POST"&&path.endsWith("/webhook")){
  if(!bound||!hookOK)return json({error:"Live signing secret not configured"},503);
  const raw=await req.text();if(raw.length>256000)return json({error:"Request too large"},413);
  if(!await verifySignature(raw,req.headers.get("stripe-signature"),hook))return json({error:"Invalid signature"},401);
  try{const event=JSON.parse(raw);if(event.livemode!==true)return json({error:"Wrong environment"},400);}catch{return json({error:"Invalid event"},400);}
  // Do not acknowledge genuine events as fulfilled or create entitlements before launch.
  return json({error:"Live fulfillment disabled; retry after release approval"},503);
 }
 return json({error:"Live checkout has not been enabled"},503);
});
