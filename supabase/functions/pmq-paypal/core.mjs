// PayPal environment-isolated helpers. No client-supplied price, merchant, or redirect.
// All card entry occurs on PayPal's own domain.
export const PRICE=19600,CURRENCY='EUR',PLAN='individual',MONTHS=12;
export const providerId=v=>typeof v==='string'&&/^[A-Z0-9]{1,20}$/.test(v);
export const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export function cents(value){
 if(typeof value!=='string'||!/^\d{1,8}\.\d{2}$/.test(value))throw Error('Invalid monetary value');
 const [a,b]=value.split('.');return Number(a)*100+Number(b);
}
export function configFrom(env){
 const mode=env('PG_PAYPAL_MODE'),deployment=env('PG_DEPLOYMENT_ENV'),origin=env('PG_APP_ORIGIN'),appUrl=env('PG_APP_URL');
 const sandbox=deployment==='staging'&&mode==='sandbox',production=deployment==='production'&&mode==='live';
 if(env('PG_PAYPAL_ENABLED')!=='true'||(!sandbox&&!production)||!origin||!appUrl)return null;
 const prefix=production?'PAYPAL_LIVE_':'PAYPAL_';
 const client=env(prefix+'CLIENT_ID'),secret=env(prefix+'CLIENT_SECRET'),merchant=env(prefix+'MERCHANT_ID'),webhook=env(prefix+'WEBHOOK_ID');
 if(!client||!secret||!providerId(merchant)||!webhook)return null;
 try{
  const o=new URL(origin),a=new URL(appUrl);
  if(o.protocol!=='https:'||o.origin!==origin||o.hostname.endsWith('.github.io')||a.origin!==origin||a.search||a.hash||a.username||a.password)return null;
  let termsVersion=null;
  if(production){
   const ref=env('PG_PRODUCTION_PROJECT_REF'),supabase=new URL(env('SUPABASE_URL')||'');
   termsVersion=env('PG_LIVE_TERMS_VERSION');
   // Live must be an explicitly approved, separately provisioned project and host.
   if(env('PG_LIVE_APPROVED')!=='true'||!/^[a-z0-9]{20}$/.test(ref||'')||ref==='amvjjuebhcwojiqxxdwv'||supabase.origin!=='https://'+ref+'.supabase.co'||o.hostname.includes('staging')||!termsVersion||!/^live-[a-zA-Z0-9._-]{3,100}$/.test(termsVersion))return null;
  }
  return {mode,origin,appUrl,client,secret,merchant,webhook,termsVersion,base:production?'https://api-m.paypal.com':'https://api-m.sandbox.paypal.com'};
 }catch{return null;}
}
export function orderBody(row,cfg){
 if(!uuid(row?.id)||row.amount_cents!==PRICE||row.currency!==CURRENCY||row.months!==MONTHS&&row.months!==null||row.plan!==PLAN||row.mode!==cfg.mode||!['paypal','card'].includes(row.choice)||!providerId(cfg.merchant))throw Error('Invalid checkout record');
 const back=new URL(cfg.appUrl),cancel=new URL(cfg.appUrl);
 back.searchParams.set('pg_payment','return');cancel.searchParams.set('pg_payment','cancel');
 // BILLING requests the card/guest experience; PayPal decides actual eligibility.
 return {intent:'CAPTURE',purchase_units:[{reference_id:'advanced-pro',custom_id:row.id,description:row.months===null?'ProfGrader Advanced Pro - acceso vitalicio, pago unico':'ProfGrader Advanced Pro - 12 meses (sin renovacion automatica)',amount:{currency_code:CURRENCY,value:'196.00'},payee:{merchant_id:cfg.merchant}}],
  payment_source:{paypal:{experience_context:{brand_name:'ProfGrader',shipping_preference:'NO_SHIPPING',landing_page:row.choice==='card'?'BILLING':'LOGIN',user_action:'PAY_NOW',return_url:back.href,cancel_url:cancel.href}}}};
}
export function checkOrder(order,row,cfg){
 if(row.mode!==cfg.mode||!providerId(order?.id)||(row.order_id&&order.id!==row.order_id)||order.intent!=='CAPTURE'||!Array.isArray(order.purchase_units)||order.purchase_units.length!==1)throw Error('Order identity mismatch');
 const u=order.purchase_units[0];
 if(u.reference_id!=='advanced-pro'||u.custom_id!==row.id||u.payee?.merchant_id!==cfg.merchant||u.amount?.currency_code!==row.currency||cents(u.amount?.value)!==row.amount_cents||row.amount_cents!==PRICE||row.currency!==CURRENCY)throw Error('Order evidence mismatch');
 return u;
}
export function approvalUrl(order,cfg={mode:'sandbox'}){
 const link=order.links?.find(x=>['approve','payer-action'].includes(x.rel)&&x.method==='GET');
 if(!link)return null;
 const u=new URL(link.href);
 if(u.protocol!=='https:'||!(cfg.mode==='live'?['www.paypal.com','paypal.com']:['www.sandbox.paypal.com','sandbox.paypal.com']).includes(u.hostname)||u.username||u.password||u.port||u.searchParams.get('token')!==order.id)throw Error('Invalid PayPal approval URL');
 return u.href;
}
export function captureEvidence(order,capture,row,cfg,forced=null){
 const unit=checkOrder(order,row,cfg),captures=unit.payments?.captures;
 if(!Array.isArray(captures)||captures.length!==1||!providerId(capture?.id)||captures[0].id!==capture.id||capture.amount?.currency_code!==row.currency||cents(capture.amount?.value)!==row.amount_cents)throw Error('Capture evidence mismatch');
 if(row.capture_id&&row.capture_id!==capture.id)throw Error('Capture identity mismatch');
 const linked=capture.supplementary_data?.related_ids?.order_id;
 if(linked&&linked!==order.id)throw Error('Capture order mismatch');
 const map={COMPLETED:'paid',PENDING:'pending',DECLINED:'failed',FAILED:'failed',DENIED:'failed',REFUNDED:'refunded',PARTIALLY_REFUNDED:'refunded'};
 const verdict=forced&&['refunded','reversed'].includes(forced)?forced:map[capture.status];
 if(!verdict)throw Error('Unknown capture status');
 return {checkout:row.id,provider_order:order.id,provider_capture:capture.id,verdict,paid_cents:row.amount_cents,paid_currency:row.currency};
}
export function eventReferences(event,cfg={mode:'sandbox'}){
 const r=event?.resource??{},ids=r.supplementary_data?.related_ids??{},kind=event?.event_type;
 if(kind==='CHECKOUT.ORDER.APPROVED')return {orderId:providerId(r.id)?r.id:null,captureId:null,force:null,approve:true};
 const accepted=['PAYMENT.CAPTURE.COMPLETED','PAYMENT.CAPTURE.PENDING','PAYMENT.CAPTURE.DENIED','PAYMENT.CAPTURE.DECLINED','PAYMENT.CAPTURE.REFUNDED','PAYMENT.CAPTURE.REVERSED'];
 if(!accepted.includes(kind))return null;
 const force=kind==='PAYMENT.CAPTURE.REFUNDED'?'refunded':kind==='PAYMENT.CAPTURE.REVERSED'?'reversed':null;
 let captureId=ids.capture_id;
 if(!providerId(captureId)){
  for(const l of r.links??[]){
   if(l?.rel!=='up')continue;
   try{const u=new URL(l.href),match=u.pathname.match(/^\/v2\/payments\/captures\/([A-Z0-9]{1,20})$/);if(u.protocol==='https:'&&(cfg.mode==='live'?['api-m.paypal.com','api.paypal.com']:['api-m.sandbox.paypal.com','api.sandbox.paypal.com']).includes(u.hostname)&&match){captureId=match[1];break;}}catch{}
  }
 }
 if(!providerId(captureId)&&force!=='refunded')captureId=r.id;
 return {orderId:providerId(ids.order_id)?ids.order_id:null,captureId:providerId(captureId)?captureId:null,force,approve:false};
}
export function webhookVerification(headers,event,webhook,cfg={mode:'sandbox'}){
 const fields={auth_algo:'paypal-auth-algo',cert_url:'paypal-cert-url',transmission_id:'paypal-transmission-id',transmission_sig:'paypal-transmission-sig',transmission_time:'paypal-transmission-time'};
 const body={webhook_id:webhook,webhook_event:event};
 for(const [k,h] of Object.entries(fields)){const v=headers.get(h);if(!v||v.length>1000)throw Error('Missing PayPal signature');body[k]=v;}
 // Do not fetch a caller-supplied URL ourselves. PayPal performs signature verification.
 const cert=new URL(body.cert_url);
 if(cert.protocol!=='https:'||!(cfg.mode==='live'?['api.paypal.com','api-m.paypal.com']:['api.sandbox.paypal.com','api-m.sandbox.paypal.com']).includes(cert.hostname)||!cert.pathname.startsWith('/v1/notifications/certs/'))throw Error('Unsupported PayPal cert URL');
 if(typeof event?.id!=='string'||typeof event?.event_type!=='string')throw Error('Invalid event');
 return body;
}
export function publicOrder(row){
 return {state:row.state,order_id:row.order_id,choice:row.choice,amount_cents:row.amount_cents,currency:row.currency,months:row.months,lifetime:row.months===null};
}
