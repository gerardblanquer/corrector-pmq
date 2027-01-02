/* Node >=22.13: test the actual Edge Function handler with mocked PayPal and DB.
 * No keys, actual payments, or real network connections. SQL tests are separate. */
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {configFrom,orderBody,checkOrder,approvalUrl,captureEvidence,eventReferences,webhookVerification} from '../supabase/functions/pmq-paypal/core.mjs';
const isLive=process.env.PG_TEST_LIVE==='1';
const mode=isLive?'live':'sandbox',origin=isLive?'https://profgrader.example':'https://staging.profgrader.example',appUrl=origin+'/';
const merchant='MERCHANT123',terms=isLive?'live-test-v1':'sandbox-test',apiHost=isLive?'api-m.paypal.com':'api-m.sandbox.paypal.com',approvalHost=isLive?'www.paypal.com':'www.sandbox.paypal.com',certHost=isLive?'api.paypal.com':'api.sandbox.paypal.com';
const env={PG_PAYPAL_ENABLED:'true',PG_PAYPAL_MODE:mode,PG_DEPLOYMENT_ENV:isLive?'production':'staging',PG_APP_ORIGIN:origin,PG_APP_URL:appUrl,SUPABASE_URL:isLive?'https://testingproduction123.supabase.co':'https://test.example',SUPABASE_SERVICE_ROLE_KEY:'fake-role'};
Object.assign(env,isLive?{PG_LIVE_APPROVED:'true',PG_LIVE_TERMS_VERSION:terms,PG_PRODUCTION_PROJECT_REF:'testingproduction123',PAYPAL_LIVE_CLIENT_ID:'fake-client',PAYPAL_LIVE_CLIENT_SECRET:'fake-secret',PAYPAL_LIVE_MERCHANT_ID:merchant,PAYPAL_LIVE_WEBHOOK_ID:'fake-webhook'}:{PAYPAL_CLIENT_ID:'fake-client',PAYPAL_CLIENT_SECRET:'fake-secret',PAYPAL_MERCHANT_ID:merchant,PAYPAL_WEBHOOK_ID:'fake-webhook'});
const cfg=configFrom(k=>env[k]);assert(cfg);assert.equal(cfg.mode,mode);assert.equal(new URL(cfg.base).hostname,apiHost);
for(const [key,val] of [['PG_PAYPAL_MODE',isLive?'sandbox':'live'],['PG_DEPLOYMENT_ENV',isLive?'staging':'production'],['PG_PAYPAL_ENABLED','false'],[isLive?'PAYPAL_LIVE_CLIENT_SECRET':'PAYPAL_CLIENT_SECRET',''],['PG_APP_ORIGIN','https://foo.github.io'],['PG_APP_URL','https://other.example/']])
 assert.equal(configFrom(k=>k===key?val:env[k]),null);
if(isLive)for(const [key,val] of [['PG_LIVE_APPROVED','false'],['PG_LIVE_TERMS_VERSION','sandbox-test'],['PG_PRODUCTION_PROJECT_REF','amvjjuebhcwojiqxxdwv'],['SUPABASE_URL','https://amvjjuebhcwojiqxxdwv.supabase.co'],['PG_APP_ORIGIN','https://staging.profgrader.example']])assert.equal(configFrom(k=>k===key?val:env[k]),null);
const r={id:'11111111-1111-4111-8111-111111111111',user_id:'u1',plan:'individual',choice:'card',amount_cents:19600,currency:'EUR',months:12,mode,state:'open',order_id:'ORDER123',capture_id:null};
const body=orderBody(r,cfg);assert.equal(body.purchase_units[0].amount.value,'196.00');assert.equal(body.payment_source.paypal.experience_context.landing_page,'BILLING');
assert.equal(orderBody({...r,choice:'paypal'},cfg).payment_source.paypal.experience_context.landing_page,'LOGIN');
assert.throws(()=>orderBody({...r,amount_cents:1},cfg));
assert.throws(()=>orderBody({...r,mode:isLive?'sandbox':'live'},cfg));
const order={id:r.order_id,intent:'CAPTURE',status:'COMPLETED',purchase_units:[{...body.purchase_units[0],payments:{captures:[{id:'CAPTURE1'}]}}]};
const cap={id:'CAPTURE1',status:'COMPLETED',amount:{currency_code:'EUR',value:'196.00'},supplementary_data:{related_ids:{order_id:r.order_id}}};
assert.equal(captureEvidence(order,cap,r,cfg).verdict,'paid');
assert.equal(captureEvidence(order,{...cap,status:'PENDING'},r,cfg).verdict,'pending');
assert.equal(captureEvidence(order,{...cap,status:'PARTIALLY_REFUNDED'},r,cfg).verdict,'refunded');
for(const wrong of [{...cap,amount:{currency_code:'USD',value:'196.00'}},{...cap,amount:{currency_code:'EUR',value:'1.00'}},{...cap,id:'OTHER'},{...cap,supplementary_data:{related_ids:{order_id:'OTHER'}}}])assert.throws(()=>captureEvidence(order,wrong,r,cfg));
assert.throws(()=>checkOrder({...order,purchase_units:[{...order.purchase_units[0],payee:{merchant_id:'OTHER'}}]},r,cfg));
assert.throws(()=>checkOrder({...order,purchase_units:[{...order.purchase_units[0],custom_id:'OTHER'}]},r,cfg));
assert.throws(()=>approvalUrl({...order,links:[{rel:'approve',method:'GET',href:'https://evil.example/?token=ORDER123'}]},cfg));
assert.throws(()=>approvalUrl({...order,links:[{rel:'approve',method:'GET',href:'https://'+approvalHost+'/checkoutnow?token=OTHER'}]},cfg));
assert.throws(()=>webhookVerification(new Headers(),{id:'x',event_type:'PAYMENT.CAPTURE.COMPLETED'},'fake-webhook',cfg));
assert.equal(eventReferences({event_type:'PAYMENT.CAPTURE.REFUNDED',resource:{id:'REFUND1',links:[{rel:'up',href:'https://'+certHost+'/v2/payments/captures/CAPTURE1'}]}},cfg).captureId,'CAPTURE1');
assert.throws(()=>approvalUrl({...order,links:[{rel:'approve',method:'GET',href:'https://'+(isLive?'www.sandbox.paypal.com':'www.paypal.com')+'/checkoutnow?token=ORDER123'}]},cfg));
console.log('PASS: '+mode+' gates, fixed price, merchant/account binding, capture state, safe links, signature fields');

let handler,orders=[],provider=new Map(),seq=0,captureCalls=0,grants=0,revocations=0,createCalls=0;
globalThis.Deno={env:{get:k=>env[k]},serve:fn=>{handler=fn;}};
const mockDb={auth:{getUser:async token=>({data:{user:token==='u1'||token==='u2'||token==='u3'?{id:token,email_confirmed_at:'confirmed'}:null},error:null})},
 from:()=>({select(){return this;},eq(k,v){this.k=k;this.v=v;return this;},maybeSingle(){return {data:orders.find(o=>o[this.k]===this.v)??null,error:null};}}),
 async rpc(name,args){
  let row=orders.find(o=>o.id===args.checkout);
  if(name==='pg_paypal_begin'){
   if(args.accepted_terms!==terms)return {data:null,error:'terms'};
   row=orders.find(o=>o.user_id===args.actor&&['creating','open','pending'].includes(o.state));
   if(!row){row={...r,id:'11111111-1111-4111-8111-'+String(++seq).padStart(12,'0'),user_id:args.actor,choice:args.method_choice,state:'creating',order_id:null,capture_id:null};orders.push(row);}
  }else if(name==='pg_paypal_bind'){row.order_id=args.provider_order;row.state='open';}
  else if(name==='pg_paypal_claim'){if(!['open','pending'].includes(row.state))return{error:'closed'};row.state='pending';}
  else if(name==='pg_paypal_abandon'){if(row.state==='open')row.state='cancelled';}
  else if(name==='pg_paypal_apply'){
   assert.equal(args.paid_cents,19600);assert.equal(args.paid_currency,'EUR');assert.equal(args.provider_order,row.order_id);
   if(['refunded','reversed'].includes(row.state))return {data:{...row}};
   if(['refunded','reversed'].includes(args.verdict)){if(row.state==='paid')revocations++;row.state=args.verdict;}
   else if(row.state!=='paid'){if(args.verdict==='paid')grants++;row.state=args.verdict;}
   row.capture_id=args.provider_capture;
  }
  return {data:row?{...row}:null,error:null};
 }};
globalThis.__fakeClient=()=>mockDb;
const originalFetch=globalThis.fetch;
globalThis.fetch=async (url,options={})=>{
 assert.equal(new URL(url).hostname,apiHost,'no real API / arbitrary network');
 const path=new URL(url).pathname,response=x=>new Response(JSON.stringify(x),{status:200});
 if(path==='/v1/oauth2/token')return response({access_token:'fake-token',expires_in:3600});
 if(path==='/v1/notifications/verify-webhook-signature'){const x=JSON.parse(options.body);return response({verification_status:x.transmission_sig==='VALID'?'SUCCESS':'FAILURE'});}
 if(path==='/v2/checkout/orders'){
  createCalls++;const id='ORDER'+String(createCalls),x=JSON.parse(options.body);
  assert.equal(x.purchase_units[0].amount.value,'196.00');assert.equal(x.purchase_units[0].payee.merchant_id,merchant);
  const p={id,intent:'CAPTURE',status:'PAYER_ACTION_REQUIRED',purchase_units:x.purchase_units,links:[{rel:'payer-action',method:'GET',href:'https://'+approvalHost+'/checkoutnow?token='+id}]};
  provider.set(id,{order:p,capture:null,nextStatus:'COMPLETED',wrongAmount:false});return response(p);
 }
 const match=path.match(/^\/v2\/checkout\/orders\/(ORDER\d+)(\/capture)?$/);
 if(match){const p=provider.get(match[1]);assert(p);if(match[2]){captureCalls++;assert.equal(p.order.status,'APPROVED');const capture={id:'CAPTURE'+match[1].slice(5),status:p.nextStatus,amount:{currency_code:'EUR',value:p.wrongAmount?'1.00':'196.00'},supplementary_data:{related_ids:{order_id:match[1]}}};p.capture=capture;p.order.status='COMPLETED';p.order.purchase_units[0].payments={captures:[{id:capture.id}]};}
 return response(p.order);}
 const cm=path.match(/^\/v2\/payments\/captures\/(CAPTURE\d+)$/);
 if(cm){const p=[...provider.values()].find(x=>x.capture?.id===cm[1]);assert(p);return response(p.capture);}
 throw Error('Unexpected mocked route '+path);
};
const coreURL=new URL('../supabase/functions/pmq-paypal/core.mjs',import.meta.url).href;
let code=readFileSync(new URL('../supabase/functions/pmq-paypal/index.ts',import.meta.url),'utf8').replace(/import \{ createClient \} from "[^"]+";/,'const createClient=globalThis.__fakeClient;').replace('"./core.mjs"',JSON.stringify(coreURL));
await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(code)).toString('base64'));
assert(handler);
const req=async (body,token='u1',extra={})=>{const res=await handler(new Request(origin+'/functions/v1/pmq-paypal',{method:'POST',headers:{origin,authorization:'Bearer '+token,'content-type':'application/json',...extra},body:JSON.stringify(body)}));return {status:res.status,data:await res.json()};};
const wh=async (event,sig='VALID')=>{const res=await handler(new Request(origin+'/functions/v1/pmq-paypal/webhook',{method:'POST',headers:{'content-type':'application/json','paypal-auth-algo':'SHA256withRSA','paypal-cert-url':'https://'+certHost+'/v1/notifications/certs/TEST','paypal-transmission-id':'transmission-id','paypal-transmission-sig':sig,'paypal-transmission-time':'2027-01-02T00:00:00Z'},body:JSON.stringify({id:'EVENTID',...event})}));return res.status;};
// Assert the deployed handler refuses every obsolete annual checkout. Historical
// settlement regression below uses a synthetic, in-memory-only legacy handler.
assert.equal((await req({action:'start',choice:'card',terms_version:terms})).status,503);
assert.equal(createCalls,0);console.log('PASS: new annual purchases locked in this release');
const guard='return json({error:"El pago único de acceso vitalicio aún no está habilitado."},503);';
assert(code.includes(guard));await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(code.replace(guard,''))).toString('base64'));
try{
 assert.equal((await req({action:'start',choice:'card',terms_version:terms},'bad')).status,401);
 assert.equal((await req({action:'start',choice:'card',terms_version:'wrong'})).status,503);
 const create=await req({action:'start',choice:'card',terms_version:terms,amount_cents:1,currency:'USD'});
 assert.equal(create.status,200);assert.equal(create.data.amount_cents,19600);const id=create.data.order_id;
 assert(create.data.approval_url.includes(id));assert.equal(grants,0);
 assert.equal((await req({action:'reconcile',order_id:id},'u2')).status,404);
 assert.equal((await req({action:'reconcile',order_id:id})).data.state,'open');assert.equal(captureCalls,0);
 assert.equal((await req({action:'start',choice:'paypal',terms_version:terms})).data.order_id,id);assert.equal(createCalls,1);
 provider.get(id).order.status='APPROVED';
 assert.equal(await wh({event_type:'CHECKOUT.ORDER.APPROVED',resource:{id}},'FORGED'),401);assert.equal(captureCalls,0);
 assert.equal(await wh({event_type:'CHECKOUT.ORDER.APPROVED',resource:{id}}),200);assert.equal(grants,1);assert.equal(captureCalls,1);
 assert.equal((await req({action:'reconcile',order_id:id})).data.state,'paid');assert.equal(grants,1);assert.equal(captureCalls,1);
 const capId=provider.get(id).capture.id;
 assert.equal(await wh({event_type:'PAYMENT.CAPTURE.REFUNDED',resource:{id:'REFUND1',supplementary_data:{related_ids:{capture_id:capId,order_id:id}}}}),200);assert.equal(revocations,1);
 assert.equal(await wh({event_type:'PAYMENT.CAPTURE.COMPLETED',resource:{id:capId,supplementary_data:{related_ids:{order_id:id}}}}),200);assert.equal(grants,1);
 console.log('PASS: verified checkout, cross-account rejection, approval-only no grant, forged webhook rejection, idempotent capture, refund and replay');
 const second=await req({action:'start',choice:'paypal',terms_version:terms},'u2'),id2=second.data.order_id;
 provider.get(id2).order.status='APPROVED';provider.get(id2).nextStatus='PENDING';
 assert.equal((await req({action:'reconcile',order_id:id2},'u2')).data.state,'pending');assert.equal(grants,1);
 provider.get(id2).capture.status='COMPLETED';assert.equal((await req({action:'reconcile',order_id:id2},'u2')).data.state,'paid');assert.equal(grants,2);
 const third=await req({action:'start',choice:'card',terms_version:terms},'u3'),id3=third.data.order_id;
 assert.equal((await req({action:'cancel',order_id:id3},'u3')).data.state,'cancelled');
 provider.get(id3).order.status='APPROVED';assert.equal(await wh({event_type:'CHECKOUT.ORDER.APPROVED',resource:{id:id3}}),200);assert.equal(grants,2);
 const fourth=await req({action:'start',choice:'card',terms_version:terms},'u3'),id4=fourth.data.order_id;
 provider.get(id4).order.status='APPROVED';provider.get(id4).wrongAmount=true;
 assert.equal((await req({action:'reconcile',order_id:id4},'u3')).status,503);assert.equal(grants,2);
 console.log('PASS: pending, completed later, cancellation, amount mismatch fails closed');
}finally{globalThis.fetch=originalFetch;}

if(!isLive){const {spawnSync}=await import('node:child_process');const run=spawnSync(process.execPath,[new URL(import.meta.url).pathname],{env:{...process.env,PG_TEST_LIVE:'1'},stdio:'inherit'});if(run.status!==0)process.exitCode=1;}
