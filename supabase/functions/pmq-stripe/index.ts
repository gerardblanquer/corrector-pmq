import {createClient} from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {PRICE,VERSION,TERMS,id,checkPrice,checkoutParams,checkSession,approvedUrl,invoiceEvidence,verifySignature} from "./core.mjs";
const env=(k:string)=>Deno.env.get(k)||"", origin=env("PG_APP_ORIGIN"), url=env("SUPABASE_URL"), key=env("STRIPE_TEST_SECRET_KEY"), price=env("STRIPE_TEST_PRICE_ID"), hook=env("STRIPE_TEST_WEBHOOK_SECRET");
const staged=env("PG_DEPLOYMENT_ENV")==="staging"&&url==="https://amvjjuebhcwojiqxxdwv.supabase.co"&&origin==="https://profgrader-staging-gerardblanquer.pages.dev"&&key.startsWith("sk_test_")&&id(price,"price");
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const fail=()=>{throw Error("Operation rejected")};
const stripe=async(path:string,body?:URLSearchParams,idem?:string)=>{
 if(!staged||!path.startsWith("/v1/"))fail();
 const h:Record<string,string>={Authorization:"Bearer "+key,"Stripe-Version":VERSION};
 if(body)h["Content-Type"]="application/x-www-form-urlencoded";
 if(idem)h["Idempotency-Key"]=idem;
 const res=await fetch("https://api.stripe.com"+path,{method:body?"POST":"GET",headers:h,body,signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw Error("Stripe API rejected request");return await res.json();
};
let probe:Record<string,unknown>|null=null, probeAt=0;
async function readiness(){
 if(probe&&Date.now()-probeAt<60000)return probe;
 try{checkPrice(await stripe("/v1/prices/"+price),price);probe={test_mode:true,price_verified:true,annual_eur:196,webhook_configured:hook.startsWith("whsec_"),checkout_enabled:hook.startsWith("whsec_")};}
 catch{probe={test_mode:true,price_verified:false,webhook_configured:hook.startsWith("whsec_"),checkout_enabled:false};}
 probeAt=Date.now();return probe;
}
const db=()=>createClient(url,env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
const get=async(d:any,field:string,value:string)=>{const {data,error}=await d.from("pg_stripe_attempts").select("*").eq(field,value).maybeSingle();if(error)fail();return data};
const update=async(d:any,r:any,values:any)=>{const {data,error}=await d.from("pg_stripe_attempts").update({...values,updated_at:new Date().toISOString()}).eq("id",r.id).select().single();if(error)fail();return data};
const rpc=async(d:any,name:string,args:any)=>{const {data,error}=await d.rpc(name,args);if(error)fail();return data};
const summary=(r:any)=>({state:r.state,kind:r.kind,paid_until:r.paid_until,session_id:r.session_id});
async function block(d:any,r:any,state:string){return rpc(d,"pg_stripe_block",{attempt:r.id,sub:r.subscription_id,reason:state})}
async function reconcileSubscription(d:any,r:any){
 if(!r.subscription_id||!r.customer_id)return r;
 const sub=await stripe("/v1/subscriptions/"+r.subscription_id);
 if(sub.livemode!==false||sub.id!==r.subscription_id||sub.customer!==r.customer_id||sub.metadata?.attempt_id!==r.id)fail();
 if(["canceled","unpaid","incomplete_expired","paused"].includes(sub.status))return block(d,r,"cancelled");
 if(!id(sub.latest_invoice,"in"))return r;
 const inv=await stripe("/v1/invoices/"+sub.latest_invoice);
 if(inv.subscription!==sub.id||inv.customer!==sub.customer||inv.livemode!==false)fail();
 if(!id(inv.charge,"ch"))return r;
 const ch=await stripe("/v1/charges/"+inv.charge);
 if(ch.id!==inv.charge||ch.livemode!==false)fail();
 if(ch.amount_refunded>0||ch.disputed)return block(d,r,"blocked");
 if(sub.status!=="active"||inv.status!=="paid")return r; // no extension for failed payment
 const period=invoiceEvidence(sub,inv,ch,price,r);
 if(Date.parse(period)<=Date.now()||["blocked","cancelled","expired"].includes(r.state))return r;
 return rpc(d,"pg_stripe_grant",{attempt:r.id,sub:sub.id,cust:sub.customer,inv:inv.id,period_end:period});
}
async function reconcileSession(d:any,r:any,s:any){
 checkSession(s,r);
 if(s.status==="expired"&&r.state==="open")return update(d,r,{state:"expired"});
 if(s.status!=="complete")return r;
 if(r.kind==="setup"){
  if(r.state==="verified")return r;
  if(!id(s.setup_intent,"seti"))fail();const si=await stripe("/v1/setup_intents/"+s.setup_intent);
  if(si.livemode!==false||si.status!=="succeeded"||!id(si.payment_method,"pm"))return r;
  const pm=await stripe("/v1/payment_methods/"+si.payment_method);
  if(pm.livemode!==false||pm.type!=="card")fail();
  return update(d,r,{state:"verified"}); // no PAN/CVV, no automatic charge
 }
 if(!id(s.subscription,"sub")||!id(s.customer,"cus"))fail();
 if(r.subscription_id&&r.subscription_id!==s.subscription||r.customer_id&&r.customer_id!==s.customer)fail();
 if(!r.subscription_id)r=await update(d,r,{subscription_id:s.subscription,customer_id:s.customer});
 return reconcileSubscription(d,r);
}
async function start(d:any,user:any,kind:string){
 const {data:commercial,error:ce}=await d.from("pg_commercial").select("enabled,terms_version").eq("singleton",true).single();if(ce||!commercial.enabled||commercial.terms_version!==TERMS)fail();
 if(kind==="subscription"){
  const {data:seats,error}=await d.from("pg_seats").select("pg_licenses!inner(id,valid_until,revoked_at)").eq("user_id",user.id).is("revoked_at",null).is("pg_licenses.revoked_at",null).gt("pg_licenses.valid_until",new Date().toISOString()).limit(1);
  if(error||seats?.length)fail();
 }
 let {data:r,error}=await d.from("pg_stripe_attempts").select("*").eq("user_id",user.id).eq("kind",kind).maybeSingle();if(error)fail();
 if(!r){const {error:e}=await d.from("pg_stripe_attempts").insert({user_id:user.id,kind});if(e&&e.code!=="23505")fail();const q=await d.from("pg_stripe_attempts").select("*").eq("user_id",user.id).eq("kind",kind).single();if(q.error)fail();r=q.data;}
 if(!["creating","open"].includes(r.state))return summary(r);
 let s;
 if(r.session_id)s=await stripe("/v1/checkout/sessions/"+r.session_id);
 else{
  // Never reuse an idempotency key after Stripe's retention window.
  if(Date.now()-Date.parse(r.created_at)>23*3600000)fail();
  s=await stripe("/v1/checkout/sessions",checkoutParams(r,price,origin+"/",user),r.id);
  checkSession(s,r);r=await update(d,r,{session_id:s.id,state:"open"});
 }
 if(s.status==="open")return {...summary(r),approval_url:approvedUrl(s)};
 return summary(await reconcileSession(d,r,s));
}
Deno.serve(async(req)=>{
 if(!staged){if(req.method==="GET"&&new URL(req.url).pathname.endsWith("/health"))return json({test_mode:false,deployment_configured:env("PG_DEPLOYMENT_ENV")==="staging",project_correct:url==="https://amvjjuebhcwojiqxxdwv.supabase.co",origin_correct:origin==="https://profgrader-staging-gerardblanquer.pages.dev",test_key_configured:key.startsWith("sk_test_"),price_configured:id(price,"price")});return json({error:"Stripe test configuration incomplete"},503);}
 // Public health response is intentionally limited to booleans and fixed offer; no identifiers or credentials.
 const path=new URL(req.url).pathname;
 if(req.method==="GET"&&path.endsWith("/health"))return json(await readiness());
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 if(!hook.startsWith("whsec_"))return json({error:"Webhook not configured"},503);
 try{
  const d=db(),raw=await req.text();if(raw.length>256000)return json({error:"Request too large"},413);
  if(path.endsWith("/webhook")){
   if(!await verifySignature(raw,req.headers.get("stripe-signature"),hook))return json({error:"Invalid signature"},401);
   const ev=JSON.parse(raw),o=ev.data?.object;if(ev.livemode!==false||!o)return json({error:"Wrong environment"},400);
   if(["checkout.session.completed","checkout.session.expired"].includes(ev.type)){
    let r=await get(d,"session_id",o.id);
    // Session callbacks can arrive before local binding; retry rather than acknowledge.
    if(!r&&o.metadata?.attempt_id)return json({error:"Session binding pending"},503);
    if(r)await reconcileSession(d,r,await stripe("/v1/checkout/sessions/"+o.id));
   }else if(["invoice.paid","invoice.payment_failed","customer.subscription.updated","customer.subscription.deleted","charge.refunded","charge.dispute.created"].includes(ev.type)){
    let sid=o.subscription;
    if(ev.type.startsWith("customer.subscription."))sid=o.id;
    if(ev.type==="charge.refunded"||ev.type==="charge.dispute.created"){
     const ch=ev.type==="charge.refunded"?await stripe("/v1/charges/"+o.id):await stripe("/v1/charges/"+o.charge);
     if(id(ch.invoice,"in"))sid=(await stripe("/v1/invoices/"+ch.invoice)).subscription;
    }
    if(id(sid,"sub")){const r=await get(d,"subscription_id",sid);if(r){if(ev.type==="charge.refunded"||ev.type==="charge.dispute.created")await block(d,r,"blocked");else await reconcileSubscription(d,r);}else{const s=await stripe("/v1/subscriptions/"+sid);if(s.metadata?.attempt_id)return json({error:"Subscription binding pending"},503);}}
   }
   return json({received:true});
  }
  if(req.headers.get("origin")&&req.headers.get("origin")!==origin)return json({error:"Origin rejected"},403);
  const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];if(!token)return json({error:"Verified account required"},401);
  const {data:{user},error}=await d.auth.getUser(token);if(error||!user?.email_confirmed_at)return json({error:"Verified account required"},401);
  const b=JSON.parse(raw);
  if(b.action==="start"&&["subscription","setup"].includes(b.kind)&&b.terms_version===TERMS){if(!(await readiness()).price_verified)fail();return json(await start(d,user,b.kind));}
  if(b.action==="reconcile"&&id(b.session_id,"cs")){const r=await get(d,"session_id",b.session_id);if(!r||r.user_id!==user.id)return json({error:"Session not found"},404);return json(summary(await reconcileSession(d,r,await stripe("/v1/checkout/sessions/"+r.session_id))));}
  return json({error:"Invalid request"},400);
 }catch{return json({error:"Stripe verification or processing failed; no access granted from this response"},503);}
});
