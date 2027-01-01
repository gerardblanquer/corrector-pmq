import {createClient} from "https://esm.sh/@supabase/supabase-js@2";
const env=(k:string)=>Deno.env.get(k)||"";
const origin=env("PMQ_ORIGIN")||"https://gerardblanquer.github.io";
const base=origin+"/corrector-pmq/";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json"};
const out=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers});
const db=createClient(env("SUPABASE_URL"),env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false}});
async function checked(p:any){const r=await p;if(r.error)throw r.error;return r.data;}
async function provider(url:string,init:RequestInit){const r=await fetch(url,init);const j=await r.json();if(!r.ok)throw Error("Proveedor de pago no disponible");return j;}
Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers});
 if(req.method!=="POST")return out({error:"Method"},405);
 try{
 const token=req.headers.get("Authorization")?.replace(/^Bearer /i,"")||"";
 const {data:{user},error}=await db.auth.getUser(token);
 if(error||!user||!user.email||!user.email_confirmed_at)return out({error:"Sesión no válida"},401);
 const email=user.email.toLowerCase(),now=new Date().toISOString();
 const admin=!!await checked(db.from("pmq_admins").select("user_id").eq("user_id",user.id).maybeSingle());
 const grant=await checked(db.from("pmq_grants").select("expires_at").eq("email",email).maybeSingle());
 const paid=await checked(db.from("pmq_subscriptions").select("external_id").eq("user_id",user.id).eq("active",true).gt("valid_until",now).limit(1));
 const allowed=admin||!!(grant&&(!grant.expires_at||grant.expires_at>now))||paid.length>0;
 const body=await req.json();
 if(body.action==="status")return out({allowed,admin});
 if(body.action==="grant"||body.action==="revoke"){
 if(!admin)return out({error:"No autorizado"},403);
 const target=String(body.email||"").trim().toLowerCase();
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target))return out({error:"Correo inválido"},400);
 if(body.action==="revoke")await checked(db.from("pmq_grants").delete().eq("email",target));
 else {const expires=body.expires?new Date(body.expires+"T23:59:59Z").toISOString():null;await checked(db.from("pmq_grants").upsert({email:target,expires_at:expires}));}
 return out({ok:true});
 }
 if(allowed)return out({error:"Ya tienes acceso"},409);
 if(body.action==="checkout"){
 if(!env("STRIPE_SECRET_KEY")||!env("STRIPE_PRICE_ID"))return out({error:"Stripe pendiente de configuración"},503);
 const form=new URLSearchParams({"mode":"subscription","line_items[0][price]":env("STRIPE_PRICE_ID"),"line_items[0][quantity]":"1","customer_email":email,"client_reference_id":user.id,"subscription_data[metadata][user_id]":user.id,"success_url":base+"?payment=return","cancel_url":base});
 const r=await provider("https://api.stripe.com/v1/checkout/sessions",{method:"POST",headers:{Authorization:"Bearer "+env("STRIPE_SECRET_KEY"),"Content-Type":"application/x-www-form-urlencoded"},body:form});
 return out({url:r.url});
 }
 if(body.action==="paypal-checkout"){
 if(!env("PAYPAL_CLIENT_ID")||!env("PAYPAL_SECRET")||!env("PAYPAL_PLAN_ID"))return out({error:"PayPal pendiente de configuración"},503);
 const host=env("PAYPAL_MODE")==="live"?"https://api-m.paypal.com":"https://api-m.sandbox.paypal.com";
 const t=await provider(host+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(env("PAYPAL_CLIENT_ID")+":"+env("PAYPAL_SECRET")),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials"});
 const r=await provider(host+"/v1/billing/subscriptions",{method:"POST",headers:{Authorization:"Bearer "+t.access_token,"Content-Type":"application/json"},body:JSON.stringify({plan_id:env("PAYPAL_PLAN_ID"),custom_id:user.id,application_context:{brand_name:"ProfGrader",return_url:base+"?payment=return",cancel_url:base,user_action:"SUBSCRIBE_NOW"}})});
 const url=r.links?.find((x:any)=>x.rel==="approve")?.href;if(!url)throw Error("No approval link");return out({url});
 }
 return out({error:"Acción desconocida"},400);
 }catch(e){console.error(e);return out({error:"No se pudo completar la operación"},500);}
});
