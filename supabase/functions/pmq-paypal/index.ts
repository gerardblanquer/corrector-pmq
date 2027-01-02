import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { configFrom, providerId, orderBody, checkOrder, approvalUrl, captureEvidence, eventReferences, webhookVerification, publicOrder } from "./core.mjs";

const cfg=configFrom((k:string)=>Deno.env.get(k));
const origin=cfg?.origin??"";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
type AnyRecord=Record<string,any>;
let accessToken="",tokenExpires=0;
async function oauth(){
  if(!cfg)throw Error("Disabled");
  if(accessToken&&Date.now()<tokenExpires)return accessToken;
  const r=await fetch(cfg.base+"/v1/oauth2/token",{method:"POST",headers:{Authorization:"Basic "+btoa(cfg.client+":"+cfg.secret),"Content-Type":"application/x-www-form-urlencoded"},body:"grant_type=client_credentials",signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error("PayPal authentication failed");
  const x=await r.json();
  if(typeof x.access_token!=="string"||!x.access_token||!Number.isFinite(x.expires_in))throw Error("Missing token");
  accessToken=x.access_token;tokenExpires=Date.now()+Math.max(0,x.expires_in-60)*1000;return accessToken;
}
async function paypal(path:string,method="GET",body?:unknown,requestId?:string){
  if(!cfg||!path.startsWith("/v")||path.includes(".."))throw Error("Disabled");
  const token=await oauth();
  const h:Record<string,string>={Authorization:"Bearer "+token,Accept:"application/json"};
  if(method==="POST"){h["Content-Type"]="application/json";h["Prefer"]="return=representation";}
  if(requestId)h["PayPal-Request-Id"]=requestId;
  const r=await fetch(cfg.base+path,{method,headers:h,body:method==="POST"?JSON.stringify(body??{}):undefined,signal:AbortSignal.timeout(20000)});
  if(!r.ok){if(r.status===401){accessToken="";tokenExpires=0;}throw Error("PayPal API failed ("+r.status+")");}
  return await r.json();
}
const orderPath=(id:string)=>{if(!providerId(id))throw Error("Invalid order");return "/v2/checkout/orders/"+id;};
const capturePath=(id:string)=>{if(!providerId(id))throw Error("Invalid capture");return "/v2/payments/captures/"+id;};
async function rpc(db:any,name:string,args:AnyRecord){
  const {data,error}=await db.rpc(name,args);
  if(error||!data)throw Error("Database operation rejected");
  return data;
}
async function findOrder(db:any,field:"order_id"|"capture_id",value:string){
  if(!providerId(value))return null;
  const {data,error}=await db.from("pg_paypal_orders").select("*").eq(field,value).maybeSingle();
  if(error)throw Error("Order lookup failed");if(data&&data.mode!==cfg?.mode)throw Error("Order environment mismatch");return data;
}
async function reconcile(db:any,row:AnyRecord,allowCapture:boolean,expectedCapture?:string|null,force?:string|null){
  let order=await paypal(orderPath(row.order_id)),unit=checkOrder(order,row,cfg);
  if(!unit.payments?.captures?.length&&allowCapture&&order.status==="APPROVED"&&["open","pending"].includes(row.state)){
    // State is claimed before capture; simultaneous callbacks share the request ID.
    row=await rpc(db,"pg_paypal_claim",{checkout:row.id,provider_order:row.order_id});
    try{
      await paypal(orderPath(row.order_id)+"/capture","POST",{},row.id+"-p");
    }catch{
      // Network failures and already-captured errors may still mean the payment settled.
      // Retrieve provider evidence, never grant access from the error/redirect itself.
    }
    order=await paypal(orderPath(row.order_id));unit=checkOrder(order,row,cfg);
  }
  const captures=unit.payments?.captures??[];
  if(captures.length===0){
    if(expectedCapture||force)throw Error("Capture not visible yet");
    return row;
  }
  if(captures.length!==1||!providerId(captures[0].id)||(expectedCapture&&captures[0].id!==expectedCapture))throw Error("Unexpected captures");
  const capture=await paypal(capturePath(captures[0].id));
  const evidence=captureEvidence(order,capture,row,cfg,force);
  return await rpc(db,"pg_paypal_apply",evidence);
}
async function start(db:any,userId:string,body:AnyRecord){
  if(!cfg||(cfg.mode==="live"&&body.terms_version!==cfg.termsVersion))throw Error("Terms mismatch");
  const row=await rpc(db,"pg_paypal_begin",{actor:userId,method_choice:body.choice,accepted_terms:body.terms_version});
  if(row.mode!==cfg.mode||row.months!==null)throw Error("Order environment or lifetime offer mismatch");
  let order:AnyRecord;
  if(!row.order_id){
    const created=await paypal("/v2/checkout/orders","POST",orderBody(row,cfg),row.id+"-c");
    if(!providerId(created.id))throw Error("No order ID");
    order=await paypal(orderPath(created.id));
    checkOrder(order,row,cfg);
    row.order_id=created.id;
    const bound=await rpc(db,"pg_paypal_bind",{checkout:row.id,provider_order:created.id});
    Object.assign(row,bound);
    // The creation response may have the approval link even if the GET response does not.
    if(["CREATED","PAYER_ACTION_REQUIRED","SAVED"].includes(order.status)){
      const approval=approvalUrl(created,cfg)??approvalUrl(order,cfg);
      if(approval)return {...publicOrder(row),approval_url:approval};
    }
  }else{
    order=await paypal(orderPath(row.order_id));checkOrder(order,row,cfg);
  }
  if(["CREATED","PAYER_ACTION_REQUIRED","SAVED"].includes(order.status)&&row.state==="open"){
    const approval=approvalUrl(order,cfg);
    if(approval)return {...publicOrder(row),approval_url:approval};
  }
  if(order.status==="VOIDED"&&row.state==="open")return publicOrder(await rpc(db,"pg_paypal_abandon",{checkout:row.id,provider_order:row.order_id}));
  if(order.status==="APPROVED"||order.status==="COMPLETED")return publicOrder(await reconcile(db,row,true));
  return publicOrder(row);
}
async function webhook(req:Request,db:any){
  const raw=await req.text();
  if(raw.length>256000)return json({error:"Too large"},413);
  let event:AnyRecord,verification:AnyRecord;
  try{event=JSON.parse(raw);verification=webhookVerification(req.headers,event,cfg!.webhook,cfg!);}catch{return json({error:"Invalid signature fields"},400);}
  const verified=await paypal("/v1/notifications/verify-webhook-signature","POST",verification);
  if(verified.verification_status!=="SUCCESS")return json({error:"Invalid signature"},401);
  const ref=eventReferences(event,cfg!);
  if(!ref)return json({received:true});
  // No webhook payload alone grants an entitlement: resolve our private order and query PayPal.
  let row=ref.orderId?await findOrder(db,"order_id",ref.orderId):null;
  if(!row&&ref.captureId)row=await findOrder(db,"capture_id",ref.captureId);
  if(!row&&ref.captureId&&!ref.orderId){
    const c=await paypal(capturePath(ref.captureId)),id=c.supplementary_data?.related_ids?.order_id;
    if(providerId(id))row=await findOrder(db,"order_id",id);
  }
  if(!row){
    // Orders unrelated to ProfGrader can be safely ignored. Missing references are retryable.
    if(!ref.orderId&&!ref.captureId)return json({error:"Cannot resolve capture"},503);
    return json({received:true});
  }
  if(ref.orderId&&row.order_id!==ref.orderId)return json({error:"Order mismatch"},400);
  if(row.state==="cancelled"&&ref.approve)return json({received:true});
  await reconcile(db,row,ref.approve,ref.captureId,ref.force);
  return json({received:true});
}
Deno.serve(async req=>{
  // Explicit environment and approval gate. Sandbox and Live use separate projects and credentials.
  if(!cfg)return json({error:"Checkout no configurado"},503);
  const isWebhook=new URL(req.url).pathname.endsWith("/webhook");
  if(!isWebhook&&req.headers.get("origin")&&req.headers.get("origin")!==cfg.origin)return json({error:"Origen no permitido"},403);
  if(req.method==="OPTIONS"&&!isWebhook)return new Response(null,{headers});
  if(req.method!=="POST")return json({error:"Método no permitido"},405);
  try{
    const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!url||!key)return json({error:"Servicio no disponible"},503);
    const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    if(isWebhook)return await webhook(req,db);
    const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if(!token)return json({error:"Inicia sesión"},401);
    const {data:{user},error}=await db.auth.getUser(token);
    if(error||!user?.email_confirmed_at)return json({error:"Cuenta verificada requerida"},401);
    const raw=await req.text();if(raw.length>8192)return json({error:"Solicitud demasiado grande"},413);
    const body=JSON.parse(raw);
    if(body.action==="start"){
      if(typeof body.terms_version!=="string"||!(cfg.mode==="live"?/^live-lifetime-[a-zA-Z0-9._-]{1,100}$/:/^sandbox-lifetime-[a-zA-Z0-9._-]{1,100}$/).test(body.terms_version))return json({error:"Condiciones del acceso vitalicio requeridas."},503);
      if(!["paypal","card"].includes(body.choice)||typeof body.terms_version!=="string"||body.terms_version.length>200)return json({error:"Solicitud no válida"},400);
      return json(await start(db,user.id,body));
    }
    if(!["reconcile","cancel"].includes(body.action)||!providerId(body.order_id))return json({error:"Solicitud no válida"},400);
    const row=await findOrder(db,"order_id",body.order_id);
    if(!row||row.user_id!==user.id)return json({error:"Pedido no encontrado"},404);
    if(body.action==="cancel"){
      const order=await paypal(orderPath(row.order_id));const unit=checkOrder(order,row,cfg);
      if(!unit.payments?.captures?.length&&["CREATED","PAYER_ACTION_REQUIRED","SAVED","VOIDED"].includes(order.status)&&row.state==="open"){
        return json(publicOrder(await rpc(db,"pg_paypal_abandon",{checkout:row.id,provider_order:row.order_id})));
      }
      // A paid/pending or approved order cannot be cancelled by a browser redirect.
      return json(publicOrder(await reconcile(db,row,false)));
    }
    return json(publicOrder(await reconcile(db,row,true)));
  }catch{
    // Do not log request content, bearer tokens, PayPal responses, or customer data.
    return json({error:"No se pudo verificar el pago o iniciar el checkout. Si ya autorizaste un pago, comprueba su estado antes de reintentar."},503);
  }
});
