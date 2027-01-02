/* Run: node tests/account-email.test.js
 * Executes the real account controller with a minimal DOM and mocked Auth.
 * No accounts, network, or emails are created. Real SMTP tests remain necessary.
 */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..'),source=fs.readFileSync(path.join(root,'accounts-v2.js'),'utf8'),html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
assert.equal(new Set(ids).size,ids.length,'DOM IDs must be unique');
class Element{
 constructor(){this.hidden=false;this.disabled=false;this.value='';this.textContent='';this.children=[];this.style={};this.checked=false;this.classList={toggle(){},add(){},remove(){}};}
 replaceChildren(...v){this.children=v;}
 append(...v){this.children.push(...v);}
 querySelector(selector){this.selectors??=new Map();if(!this.selectors.has(selector))this.selectors.set(selector,new Element());return this.selectors.get(selector);}
 setAttribute(){}
 removeAttribute(){}
 scrollIntoView(){}
 checkValidity(){return !this.value||/^[^\s@]+@[^\s@]+$/.test(this.value);}
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function setup({demo=false,verified=true,withSession=true,allowed=true,resendError=false,checkout=false,trial=false,production=false,serverMode=production?'live':'sandbox',legalVersion=production?'live-test-v1':'sandbox-test',guestEnabled=false}={}){
 const elements=new Map(ids.map(id=>[id,new Element()])),get=id=>{assert(elements.has(id),'Unknown DOM element '+id);return elements.get(id);};
 let user=withSession?{id:'test-user-1',email:'old@example.test',email_confirmed_at:verified?'2027-01-02T00:00:00Z':null,user_metadata:{full_name:'Test Teacher'}}:null;
 let callback,now=1000000,timers=[],sdkCalls=0,reloaded=false,assigned=null,remaining=30;
 const calls=[],session=()=>user?{user:{...user}}:null;
 const sdk={
  auth:{
   getSession:async()=>({data:{session:session()}}),
   getUser:async()=>({data:{user:user?{...user}:null}}),
   onAuthStateChange:fn=>{callback=fn;},
   updateUser:async(data,options)=>{calls.push(['updateUser',data,options]);user={...user,new_email:data.email};return{data:{user:{...user}},error:null};},
   resend:async data=>{calls.push(['resend',data]);return{error:resendError?{message:'Account does not exist: private error'}:null};},
   signUp:async data=>{calls.push(['signUp',data]);return{data:{session:null},error:null};},
   signOut:async()=>{calls.push(['signOut']);user=null;},
   resetPasswordForEmail:async(email,options)=>{calls.push(['resetPasswordForEmail',email,options]);return{error:null};}
  },
  functions:{invoke:async(name,options)=>{calls.push(['invoke',name,options]);if(options.body.action==='reserve_correction'){const pages=options.body.pages;const accepted=trial&&pages<=remaining;if(accepted)remaining-=pages;return{data:{allowed:accepted,pro:false,remaining},error:null};}if(name==='pmq-paypal')return{data:{state:'open',order_id:'TESTORDER',approval_url:'https://'+(serverMode==='live'?'www.paypal.com':'www.sandbox.paypal.com')+'/checkoutnow?token=TESTORDER'},error:null};return{data:{allowed,admin:false,pro:false,trial:{enabled:trial,remaining,limit:30},plans:checkout?[{code:'individual',price_cents:19600,months:12,seats:1,approved:true}]:[],checkout:{lifetime:true,enabled:checkout,mode:serverMode},commercial:{enabled:checkout,terms_version:legalVersion}},error:null};}}
 };
 const hostname=demo?'gerardblanquer.github.io':'profgrader.example.test';
 const location={hostname,origin:'https://'+hostname,pathname:demo?'/corrector-pmq/':'/',reload(){reloaded=true;},assign(url){assigned=url;}};
 const window={PMQ_CONFIG:{url:'https://test.supabase.co',anonKey:'test-only',environment:production?'production':'staging',guestEnabled,termsVersion:production?'live-test-v1':undefined},supabase:{createClient(){sdkCalls++;return sdk;}},addEventListener(){}};
 const storage=new Map();
 const document={getElementById:get,createElement:()=>new Element(),createTextNode:t=>t,addEventListener(){},hidden:false};
 class FakeDate extends Date{static now(){return now;}}
 const ctx={window,supabase:window.supabase,location,document,URL,sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},Date:FakeDate,setTimeout:(fn,delay=0)=>{timers.push({fn,at:now+delay});},setInterval(){},matchMedia:()=>({matches:false}),console,Option:class{},confirm:()=>true};
 vm.runInNewContext(source,ctx,{filename:'accounts-v2.js'});await flush();
 function advance(ms){now+=ms;const due=timers.filter(t=>t.at<=now);timers=timers.filter(t=>t.at>now);for(const t of due)t.fn();}
 async function emit(event){callback(event);advance(0);await flush();}
 return {get,calls,advance,emit,reserve:window.PGReserveCorrection,confirmEmail:email=>{user={...user,email,new_email:undefined,email_confirmed_at:'2027-01-02T01:00:00Z'};},sdkCalls:()=>sdkCalls,reloaded:()=>reloaded,assigned:()=>assigned,origin:location.origin+location.pathname};
}
const submit=async t=>t.get('settingsEmailForm').onsubmit({preventDefault(){}});
const api=(t,name)=>t.calls.filter(c=>c[0]===name);
(async()=>{
 const demo=await setup({demo:true});
 assert.equal(demo.sdkCalls(),0,'github.io must not initialize a configured Auth SDK');
 demo.get('demo').onclick();
 demo.get('loginPlans').children[0].children.find(x=>x.textContent==='Elegir Advanced Pro').onclick();
 const demoPay=demo.get('loginPayment').children[0].children.find(x=>x.className==='checkout-actions').children.find(x=>x.textContent==='Checkout no disponible todavía');
 assert.equal(demoPay.disabled,true);await demoPay.onclick();
 demo.get('free').onclick();
 assert.equal(demo.get('settingsNewEmail').disabled,true);
 assert.equal(demo.get('settingsSendEmail').disabled,true);
 assert.equal(demo.get('settingsEmailState').textContent,'No disponible en beta');
 demo.get('settingsNewEmail').value='example@example.test';
 await submit(demo);await demo.get('settingsResendEmail').onclick();await demo.get('resendSignup').onclick();
 assert.equal(demo.calls.length,0);
 console.log('PASS: public beta rejects email operations even with injected test config');
 const unverified=await setup({verified:false,resendError:true});
 assert.equal(unverified.get('workspace').hidden,true);
 assert.equal(api(unverified,'invoke').length,0);
 unverified.get('email').value='old@example.test';await unverified.get('resendSignup').onclick();
 assert.equal(api(unverified,'resend')[0][1].type,'signup');
 assert.equal(api(unverified,'resend')[0][1].options.emailRedirectTo,unverified.origin);
 assert(!unverified.get('accountStatus').textContent.includes('private error'));
 await unverified.get('resendSignup').onclick();assert.equal(api(unverified,'resend').length,1);
 console.log('PASS: unverified session cannot reach workspace, resend generic and throttled');
 const signup=await setup({withSession:false});
 signup.get('register').onclick();signup.get('email').value='first@example.test';signup.get('password').value='example-password';
 await signup.get('login').onclick();assert.equal(api(signup,'signUp').length,1);
 assert.equal(api(signup,'signUp')[0][1].options.emailRedirectTo,signup.origin);
 assert.equal(signup.get('password').value,'');
 assert.equal(signup.get('workspace').hidden,true);
 assert.equal(signup.get('resendSignup').disabled,true);
 signup.advance(61000);assert.equal(signup.get('resendSignup').disabled,false);
 console.log('PASS: registration requires confirmation; no workspace or password retention');
 const auth=await setup();
 assert.equal(auth.get('settingsEmail').textContent,'old@example.test');
 assert.equal(auth.get('settingsEmailState').textContent,'Verificado');
 assert.equal(auth.get('settingsNewEmail').disabled,false);
 auth.get('settingsNewEmail').value='wrong';await submit(auth);
 auth.get('settingsNewEmail').value='OLD@example.test';await submit(auth);
 assert.equal(api(auth,'updateUser').length,0);
 auth.get('settingsNewEmail').value='new@example.test';await submit(auth);
 const update=api(auth,'updateUser')[0];assert.equal(update[1].email,'new@example.test');
 assert.equal(update[2].emailRedirectTo,auth.origin);
 assert.equal(auth.get('settingsEmail').textContent,'old@example.test');
 assert.equal(auth.get('settingsEmailPending').hidden,false);
 assert.equal(auth.get('settingsPendingEmail').textContent,'new@example.test');
 assert.equal(auth.get('settingsNewEmail').value,'');
 await auth.get('settingsResendEmail').onclick();assert.equal(api(auth,'resend').length,0);
 auth.advance(61000);assert.equal(auth.get('settingsResendEmail').disabled,false);
 auth.get('settingsNewEmail').value='untrusted@example.test';await auth.get('settingsResendEmail').onclick();
 const resend=api(auth,'resend')[0][1];assert.equal(resend.type,'email_change');assert.equal(resend.email,'new@example.test');
 auth.confirmEmail('new@example.test');await auth.emit('USER_UPDATED');
 assert.equal(auth.get('settingsEmail').textContent,'new@example.test');
 assert.equal(auth.get('settingsEmailPending').hidden,true);
 await auth.get('settingsPassword').onclick();
 assert.equal(api(auth,'resetPasswordForEmail')[0][1],'new@example.test');
 await auth.get('accountToggle').onclick();
 assert(auth.reloaded());assert.equal(auth.get('settingsNewEmail').disabled,true);
 console.log('PASS: validated change, retained old address, trusted pending resend, confirmation refresh and logout');
 const denied=await setup({allowed:false});assert.equal(denied.get('workspace').hidden,true);await submit(denied);assert.equal(api(denied,'updateUser').length,0);
 console.log('PASS: unlicensed users cannot enter grading workspace');
 const pay=await setup({allowed:false,checkout:true});
 pay.get('loginPlans').children[0].children.find(x=>x.textContent==='Elegir Advanced Pro').onclick();
 const checkoutPanel=pay.get('loginPayment').children[0],choices=checkoutPanel.children.find(x=>x.className==='payment-choices'),actions=checkoutPanel.children.find(x=>x.className==='checkout-actions');
 const checkoutButton=actions.children.find(x=>x.textContent==='Continuar a PayPal Sandbox'),accept=actions.children[0].children[0];
 assert.equal(checkoutButton.disabled,false);await checkoutButton.onclick();
 assert.equal(pay.calls.filter(c=>c[0]==='invoke'&&c[1]==='pmq-paypal').length,0);
 choices.children[1].onclick();accept.checked=true;await checkoutButton.onclick();
 const req=pay.calls.find(c=>c[0]==='invoke'&&c[1]==='pmq-paypal');assert.equal(req[2].body.choice,'card');assert.equal(req[2].body.terms_version,'sandbox-test');
 assert.equal(pay.assigned(),'https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER');
 console.log('PASS: checkout preview inert, staging card choice requires terms and redirects only to Sandbox');
 const trial=await setup({trial:true});
 assert.equal(trial.get('trialUsage').hidden,false);assert(trial.get('trialUsage').textContent.includes('30 de 30'));
 await assert.rejects(trial.reserve(31,'batch-too-large'),/30 hojas gratuitas/);
 await trial.reserve(30,'batch-30');assert(trial.get('trialUsage').textContent.includes('0 de 30'));
 await assert.rejects(trial.reserve(1,'batch-1'),/0 hojas gratuitas/);
 assert.equal((await demo.reserve(150,'beta-batch')).demo,true);assert.equal(demo.calls.length,0);
 console.log('PASS: staging trial checks server before processing and shows remaining sheets; demo remains offline');
 const livePay=await setup({allowed:false,checkout:true,production:true});
 livePay.get('loginPlans').children[0].children.find(x=>x.textContent==='Elegir Advanced Pro').onclick();
 const liveActions=livePay.get('loginPayment').children[0].children.find(x=>x.className==='checkout-actions');
 const liveButton=liveActions.children.find(x=>x.textContent==='Continuar al pago seguro');
 assert.equal(liveButton.disabled,false);await liveButton.onclick();
 assert.equal(livePay.calls.filter(c=>c[0]==='invoke'&&c[1]==='pmq-paypal').length,0);
 liveActions.children[0].children[0].checked=true;await liveButton.onclick();
 assert.equal(livePay.calls.find(c=>c[0]==='invoke'&&c[1]==='pmq-paypal')[2].body.choice,'card');
 assert.equal(livePay.assigned(),'https://www.paypal.com/checkoutnow?token=TESTORDER');
 for(const bad of [{production:true,serverMode:'sandbox'},{production:true,legalVersion:'live-other-v2'}]){
  const blocked=await setup({allowed:false,checkout:true,...bad});blocked.get('loginPlans').children[0].children.find(x=>x.textContent==='Elegir Advanced Pro').onclick();
  const a=blocked.get('loginPayment').children[0].children.find(x=>x.className==='checkout-actions');assert.equal(a.children.find(x=>x.textContent==='Checkout no disponible todavía').disabled,true);
 }
 console.log('PASS: live guest card flow only with matching environment and accepted legal version');
 const guest=await setup({withSession:false,guestEnabled:true});
 assert.equal(guest.get('demo').hidden,false);assert.equal(guest.get('demo').textContent,'Continuar como invitado');
 guest.get('demo').onclick();assert.equal(guest.get('workspace').hidden,false);assert.equal(guest.get('adminTab').hidden,true);assert.equal(guest.get('guestSignup').hidden,false);
 assert.equal((await guest.reserve(50,'guest-batch')).guest,true);assert.equal(guest.calls.length,0);
 guest.get('guestSignup').onclick();assert.equal(guest.get('workspace').hidden,true);assert.equal(guest.get('welcome').querySelector('h2').textContent,'Crea tu cuenta');
 const noGuest=await setup({withSession:false,guestEnabled:false});assert.equal(noGuest.get('demo').hidden,true);
 await assert.rejects(noGuest.reserve(1,'guest-disabled'));
 console.log('PASS: optional local guest access, no account/checkout/administration permissions, switch to email registration');
 console.log('9 account/checkout/trial-flow suites passed (mocked Auth/PayPal, no real mail or payments)');
})().catch(err=>{console.error(err);process.exitCode=1;});
