(()=>{'use strict';const el=id=>document.getElementById(id),cfg=window.PMQ_CONFIG||{},pagesHost=location.hostname.endsWith('.github.io'),configured=!pagesHost&&!!(cfg.url||cfg.anonKey),live=!pagesHost&&!!(cfg.url&&cfg.anonKey&&window.supabase),client=live?supabase.createClient(cfg.url,cfg.anonKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}}):null;
let signup=false,recovery=false,current=null,session=null,revision=0,mfaFactor=null,userPage=1,dataPage=1;
const status=t=>el('accountStatus').textContent=t,adminStatus=t=>el('adminStatus').textContent=t;
const redirectTo=location.origin+location.pathname;
const production=cfg.environment==='production',expectedMode=production?'live':'sandbox';
const guestEnabled=!!(live&&cfg.guestEnabled===true);let guestMode=guestEnabled&&sessionStorage.getItem('pmq_guest')==='1';
const testSuffix=production?'':'. No se ha cargado dinero real.';
const normalizeEmail=v=>String(v??'').trim();
const sameEmail=(a,b)=>normalizeEmail(a).toLowerCase()===normalizeEmail(b).toLowerCase();
const validEmail=(v,input)=>v.length>0&&v.length<=254&&input.checkValidity()&&/^[^\s@]+@[^\s@]+$/.test(v);
let emailViewUser=null,emailBusy=false,emailCooldown=0,signupMailBusy=false,signupCooldown=0;
const emailStatus=t=>el('emailSettingsStatus').textContent=t;
function pendingEmail(u){const v=normalizeEmail(u?.new_email);return v&&!sameEmail(v,u?.email)?v:'';}
function emailButtons(){
 const active=!!(live&&emailViewUser?.email_confirmed_at&&emailViewUser?.id===session?.user?.id);
 const waiting=emailBusy||Date.now()<emailCooldown;
 el('settingsNewEmail').disabled=!active||waiting;
 el('settingsSendEmail').disabled=!active||waiting;
 el('settingsResendEmail').disabled=!active||waiting||!pendingEmail(emailViewUser);
 el('resendSignup').disabled=!live||recovery||signupMailBusy||Date.now()<signupCooldown;
}
function renderEmail(u){
 const prior=emailViewUser;
 if(prior?.id!==u?.id){emailStatus('');el('settingsNewEmail').value='';}
 else if(prior?.email&&u?.email&&!sameEmail(prior.email,u.email)){el('settingsNewEmail').value='';emailStatus('El correo de tu cuenta se ha actualizado y verificado.');}
 emailViewUser=u??null;
 const verified=!!(live&&u?.email_confirmed_at),pending=verified?pendingEmail(u):'';
 el('settingsEmail').textContent=u?.email||'Sin cuenta · beta';
 el('settingsEmailState').textContent=verified?'Verificado':u?'Sin verificar':'No disponible en beta';
 el('settingsEmailState').classList.toggle('verified',verified);
 el('emailSettingsHint').textContent=verified?'El correo actual seguirá siendo válido hasta completar la confirmación de seguridad. Revisa tanto el buzón actual como el nuevo.':u?'Confirma primero tu correo de registro.':'Disponible cuando activemos las cuentas. En la beta no se registran correos reales ni se envían mensajes.';
 el('settingsEmailPending').hidden=!pending;
 el('settingsPendingEmail').textContent=pending;
 emailButtons();
}
function coolDown(kind){
 if(kind==='signup')signupCooldown=Date.now()+60000;else emailCooldown=Date.now()+60000;
 setTimeout(emailButtons,60050);
}
async function accountEmailAction(resend){
 if(!live||!session?.user?.id||emailBusy||Date.now()<emailCooldown)return;
 const actor=session.user.id,field=el('settingsNewEmail'),requested=normalizeEmail(field.value);
 if(!resend&&!validEmail(requested,field)){emailStatus('Introduce un correo electrónico válido.');return;}
 emailBusy=true;emailButtons();
 try{
  // Resolve the current account and its pending address from Auth, not user editable metadata.
  const {data:{user},error}=await client.auth.getUser();
  if(error||!user?.email_confirmed_at||user.id!==actor||session?.user?.id!==actor){emailStatus('Verifica tu sesión y el correo actual antes de continuar.');return;}
  if(resend){
   const next=pendingEmail(user);
   if(!next){renderEmail(user);emailStatus('No hay ningún cambio pendiente de confirmación.');return;}
   const {error:sendError}=await client.auth.resend({type:'email_change',email:next,options:{emailRedirectTo:redirectTo}});
   if(sendError)throw sendError;
   if(session?.user?.id!==actor)return;
   renderEmail(user);emailStatus('Confirmación solicitada de nuevo. Revisa ambos buzones y la carpeta de spam.');
  }else{
   if(sameEmail(requested,user.email)){emailStatus('Ese correo ya es el de tu cuenta.');return;}
   if(sameEmail(requested,pendingEmail(user))){renderEmail(user);emailStatus('El cambio ya está pendiente. Usa Reenviar enlace si lo necesitas.');return;}
   const {data,error:updateError}=await client.auth.updateUser({email:requested},{emailRedirectTo:redirectTo});
   if(updateError)throw updateError;
   if(session?.user?.id!==actor)return;
   if(data?.user?.id===actor)renderEmail(data.user);
   field.value='';
   if(data?.user?.email&&sameEmail(data.user.email,requested)&&data.user.email_confirmed_at){emailStatus('El servicio informa de que el correo ya se ha actualizado.');}
   else{emailStatus('Solicitud registrada. Revisa el correo actual y el nuevo para confirmar el cambio. Podrás reenviar el enlace en un minuto.');}
  }
  coolDown('email');
 }catch{if(session?.user?.id===actor){emailStatus('No se pudo solicitar la confirmación. Comprueba el correo y vuelve a intentarlo más tarde.');coolDown('email');}}
 finally{emailBusy=false;emailButtons();}
}
el('settingsEmailForm').onsubmit=e=>{e.preventDefault();return accountEmailAction(false);};
el('settingsResendEmail').onclick=()=>accountEmailAction(true);
el('resendSignup').onclick=async()=>{
 if(!live||recovery||signupMailBusy||Date.now()<signupCooldown)return;
 const field=el('email'),email=normalizeEmail(field.value);
 if(!validEmail(email,field)){status('Introduce el correo con el que te registraste.');return;}
 signupMailBusy=true;emailButtons();coolDown('signup');
 try{
  await client.auth.resend({type:'signup',email,options:{emailRedirectTo:redirectTo}});
  // Generic response prevents disclosing whether an account exists.
  status('Si tienes un registro pendiente y el envío está disponible, recibirás un enlace de confirmación. Revisa también el spam.');
 }catch{status('Si tienes un registro pendiente y el envío está disponible, recibirás un enlace de confirmación. Revisa también el spam.');}
 finally{signupMailBusy=false;emailButtons();}
};

const plans=[{code:'individual',seats:1,price_cents:19600,months:12},{code:'group',seats:6,price_cents:60000,months:null},{code:'entity',seats:100,price_cents:300000,months:null}],labels={individual:'Advanced Pro',group:'Grupo',entity:'Entidad'};
const money=n=>(n/100).toLocaleString('es-ES',{style:'currency',currency:'EUR'}),date=t=>t==='infinity'||t==='Infinity'?'Vitalicio':t?new Date(t).toLocaleDateString('es-ES'):'—';
function node(tag,text){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;}
function screen(mode){el('account').hidden=mode==='work';el('workspace').hidden=mode!=='work';el('topbar').hidden=mode!=='work';el('plan').hidden=mode!=='plan';el('authControls').hidden=mode!=='auth';el('welcome').hidden=mode!=='auth';el('demo').hidden=(configured&&!guestEnabled)||mode!=='auth'||signup||recovery;el('demoArea').hidden=el('demo').hidden;el('demo').textContent=guestEnabled?'Continuar como invitado':'Continuar a la prueba gratuita';el('logout').hidden=true;}
function clearAdmin(){el('adminTab').hidden=true;el('adminPanel').hidden=true;el('adminContent').hidden=true;el('adminMfa').hidden=false;for(const id of ['adminUsers','adminLicenses','adminPayments','adminUser','adminLicense','adminPayment'])el(id).replaceChildren();el('mfaChallenge').hidden=true;el('mfaSecret').textContent='';el('mfaQr').removeAttribute('src');el('mfaCode').value='';mfaFactor=null;}
function form(isSignup){clearAdmin();signup=isSignup;guestMode=false;sessionStorage.removeItem('pmq_guest');screen('auth');el('nameField').hidden=!signup;el('welcome').querySelector('h2').textContent=signup?'Crea tu cuenta':'Inicia sesión';el('welcome').querySelector('p').textContent=signup?'Regístrate con correo y contraseña. Confirma tu email para empezar.':'Accede a tu espacio de profesor.';el('login').textContent=signup?'Crear mi cuenta':'Iniciar sesión';el('register').hidden=signup;el('backLogin').hidden=!signup;el('reset').hidden=signup||recovery;el('login').hidden=recovery;el('register').hidden=signup||recovery;el('backLogin').hidden=!signup||recovery;el('resendSignup').hidden=recovery;el('changePassword').hidden=!recovery;el('password').autocomplete=signup||recovery?'new-password':'current-password';emailButtons();status(live?'':configured?'Servicio de cuentas no disponible.':'Beta gratuita sin cuentas reales. No introduzcas contraseñas reales.');}
function perks(host,values){const ul=node('ul');ul.className='perk-list';for(const value of values)ul.append(node('li',value));host.append(ul);}
function inviteBox(state){const box=node('div');box.className='coupon-box';const label=node('label','¿Tienes un código de invitación?'),input=node('input');input.type='password';input.placeholder='Introduce el código';input.autocomplete='off';input.maxLength=128;label.append(input);const button=node('button','Canjear código · 0 €'),msg=node('p','');msg.setAttribute('role','status');const eligible=!!(live&&session?.user?.email_confirmed_at&&state?.inviteEnabled&&!state.pro);button.disabled=!eligible&&!guestMode;input.disabled=!eligible;button.onclick=async()=>{if(guestMode){form(true);return;}if(!eligible||button.disabled)return;const code=input.value;input.value='';if(!code){msg.textContent='Introduce el código.';return;}button.disabled=true;try{const r=await call('redeem_invite',{code});if(!r?.ok)throw Error('No se pudo canjear el código.');msg.textContent='¡Acceso vitalicio activado!';await refresh();}catch(e){msg.textContent=e.message;}finally{button.disabled=false;}};if(!eligible)msg.textContent=state?.pro?'Ya tienes acceso activo.':guestMode?'Crea una cuenta para canjear el código.':'Canje disponible en producción con cuenta verificada.';box.append(label,button,msg);return box;}
function displayPlans(target,state){const host=el(target);host.replaceChildren();const paymentTarget=target==='loginPlans'?'loginPayment':'workspacePayment';for(const p of (state?.plans??plans).slice().sort((a,b)=>['individual','group','entity'].indexOf(a.code)-['individual','group','entity'].indexOf(b.code))){
 const s=node('section'),h=node('h3',labels[p.code]??p.code),price=node('p',money(p.price_cents)),desc=node('p',p.seats+' '+(p.seats===1?'profesor':'profesores'));price.className='price';desc.className='muted';s.append(h,price,desc);
 if(p.code==='individual'){s.append(node('p','Pago único · acceso vitalicio'));perks(s,['Generación de hojas sin cuota de prueba','Corrección sin cuota de prueba','Estadísticas completas y valores atípicos','Exportación Excel, PDF y ZIP','Una cuenta de profesor']);s.classList.add('plan-individual');const b=node('button',guestMode?'Crear cuenta para contratar':'Elegir Advanced Pro');b.type='button';b.onclick=()=>guestMode?form(true):paymentForm(paymentTarget,state,true);s.append(b);}else{s.classList.add('plan-coming');perks(s,['Todas las funciones de Advanced Pro',p.seats+' cuentas individuales','Gestión de licencias y plazas']);const soon=node('span','Pronto disponible… · precio propuesto');soon.className='coming-label';s.append(soon);s.setAttribute('aria-disabled','true');}
 host.append(s);
}
 const trial=node('section');trial.className='plan-trial';const amount=node('p','0 €');amount.className='price';trial.append(node('h3','Prueba gratuita'),amount,node('p','Una cuenta · sin cobro automático'));perks(trial,['30 hojas de alumnos para generar','30 hojas para corregir','Estadísticas y exportaciones completas','Verificación de tarjeta antes de empezar']);const action=node('button',guestMode?'Crear cuenta':state?.trial?.enabled?'Prueba disponible en staging':'Verificación de tarjeta próximamente');action.type='button';action.disabled=!guestMode;action.onclick=()=>form(true);trial.append(action);host.append(trial);
 host.append(inviteBox(state));
}
let checkoutNotice='',returnHandled=false,checkoutBusy=false;
const checkoutText={creating:'Preparando pedido',open:'Pendiente de autorización',pending:'Pago pendiente de confirmación',paid:production?'Pago confirmado · licencia activada':'Pago de prueba confirmado · licencia activada',cancelled:'Checkout cancelado',failed:'Pago no completado',refunded:'Pago reembolsado · licencia revocada',reversed:'Pago revertido · licencia revocada'};
function renderCheckoutNotice(){for(const id of ['checkoutNoticePlan','checkoutNoticeWorkspace']){el(id).hidden=!checkoutNotice;el(id).textContent=checkoutNotice;}}
function setCheckoutNotice(t){checkoutNotice=t;renderCheckoutNotice();}
async function checkoutCall(action,data={}){
 if(!live||!session?.user?.email_confirmed_at)throw Error('Inicia sesión con un correo verificado.');
 const {data:r,error}=await client.functions.invoke('pmq-paypal',{body:{action,...data}});
 if(error){let message='No se pudo completar la comprobación. Si autorizaste el pago, comprueba su estado antes de reintentar.';try{message=(await error.context?.json())?.error||message;}catch{}throw Error(message);}
 if(!r||!checkoutText[r.state])throw Error('Respuesta de checkout no válida.');
 return r;
}
function redirectApproval(result){
 if(!result.approval_url)return false;
 const u=new URL(result.approval_url);
 if(u.protocol!=='https:'||!(production?['www.paypal.com','paypal.com']:['www.sandbox.paypal.com','sandbox.paypal.com']).includes(u.hostname)||u.username||u.password||u.port||u.searchParams.get('token')!==result.order_id)throw Error('Enlace de pago no válido.');
 location.assign(u.href);return true;
}
async function settleCheckout(action,orderId){
 if(checkoutBusy)return;
 checkoutBusy=true;setCheckoutNotice('Comprobando el pedido con PayPal…');
 try{const r=await checkoutCall(action,{order_id:orderId});setCheckoutNotice(checkoutText[r.state]+(production?'.':testSuffix));}
 catch(e){setCheckoutNotice(e.message);}
 finally{checkoutBusy=false;await refresh();}
}
function handlePayPalReturn(){
 if(returnHandled||!live||!session?.user?.email_confirmed_at||!location.search?.includes('pg_payment='))return;
 const u=new URL(location.href),mode=u.searchParams.get('pg_payment'),id=u.searchParams.get('token');
 if(!['return','cancel'].includes(mode))return;
 returnHandled=true;
 for(const param of ['pg_payment','token','PayerID'])u.searchParams.delete(param);
 history.replaceState(null,'',u.href);
 if(!/^[A-Z0-9]{1,20}$/.test(id??'')){setCheckoutNotice('No hay un pedido de PayPal válido. Puedes comprobar su estado en Mi suscripción.');return;}
 void settleCheckout(mode==='cancel'?'cancel':'reconcile',id);
}
function paymentForm(target,state,open=false){
 const host=el(target);host.replaceChildren();host.hidden=!open;if(!open)return;
 const p=(state?.plans??plans).find(x=>x.code==='individual')??plans[0],latest=state?.checkout?.latest;
 const active=!!(live&&session?.user?.email_confirmed_at&&state?.checkout?.enabled&&state.checkout.mode===expectedMode&&state.commercial?.enabled&&(!production||state.commercial.terms_version===cfg.termsVersion)&&p.approved&&p.price_cents===19600&&state.checkout.lifetime===true&&!state.pro);
 const form=node('div');form.className='checkout-preview checkout-v3';
 const head=node('h3','Advanced Pro');const detail=node('p','196,00 € · Acceso vitalicio · 1 profesor');detail.className='pay-details';
 const renewal=node('p','Pago único. Sin cargos recurrentes ni renovación automática.');renewal.className='muted checkout-renewal';
 const assurance=node('p',active?(production?'Pago seguro en PayPal. Acceso vitalicio.':'Entorno de pruebas de PayPal (Sandbox). No se cobra dinero real.'):state?.pro?'Ya tienes una licencia activa.':'Vista previa: el checkout real todavía no está activado.');assurance.className='checkout-assurance';
 const subtitle=node('h4','Elige cómo pagar'),choice=node('div');choice.className='payment-choices';
 const msg=node('p','Completa el pago en la página segura de PayPal. ProfGrader no solicita datos de tarjeta.');msg.className='payment-message';
 const actions=node('div');actions.className='checkout-actions';let selected='card';
 const options=[['paypal','PayPal','Tu cuenta o saldo PayPal'],['card','Tarjeta de crédito o débito','Visa / Mastercard · sin cuenta PayPal si está disponible']];const buttons=[];
 function choose(method){selected=method;for(const [id,b] of buttons){b.classList.toggle('payment-selected',id===method);b.setAttribute('aria-pressed',String(id===method));}msg.textContent=!active?'Este método está preparado para el checkout alojado por PayPal, pero no se pueden enviar datos ni realizar cobros en esta vista previa.':method==='card'?'Paga con tarjeta como invitado cuando PayPal lo permita. Si no está disponible, PayPal puede pedir que inicies sesión.':(production?'Serás redirigido a PayPal para autorizar el pago de 196 €.':'Serás redirigido a PayPal para autorizar el pago de 196 € de prueba.');}
 for(const [id,label,desc] of options){const b=node('button');b.type='button';b.setAttribute('aria-pressed','false');const copy=node('span');copy.append(node('strong',label),node('small',desc));b.append(copy,node('span','›'));b.onclick=()=>choose(id);buttons.push([id,b]);choice.append(b);}
 const terms=node('label'),check=node('input');check.type='checkbox';terms.className='checkout-terms';check.disabled=!active;
 terms.append(check,document.createTextNode(' Acepto las condiciones del pago único. '));const link=node('a','Consultar condiciones');link.href='legal.html';link.target='_blank';link.rel='noopener noreferrer';terms.append(link);actions.append(terms);
 const pay=node('button',active?(production?'Continuar al pago seguro':'Continuar a PayPal Sandbox'):'Checkout no disponible todavía');pay.type='button';pay.disabled=!active;
 if(latest?.state==='pending')pay.disabled=true;
 pay.onclick=async()=>{
  if(!active||checkoutBusy)return;
  if(!check.checked){msg.textContent='Acepta las condiciones para continuar.';return;}
  checkoutBusy=true;pay.disabled=true;msg.textContent=production?'Preparando el pago seguro…':'Preparando el pedido de prueba…';
  let navigating=false;try{const r=await checkoutCall('start',{choice:selected,terms_version:state.commercial.terms_version});navigating=redirectApproval(r);if(!navigating){setCheckoutNotice(checkoutText[r.state]+(production?'.':testSuffix));await refresh();}}catch(e){msg.textContent=e.message;}finally{if(!navigating){checkoutBusy=false;pay.disabled=!active;}}
 };
 actions.append(pay);
 if(latest?.order_id&&['open','pending','paid','refunded','reversed'].includes(latest.state)){
  const review=node('button','Comprobar estado del pago');review.type='button';review.className='secondary';review.disabled=!live||!(state?.checkout?.ready??state?.checkout?.enabled);review.onclick=()=>settleCheckout('reconcile',latest.order_id);actions.append(review);
  if(latest.state==='open'){const stop=node('button','Cancelar pedido pendiente');stop.type='button';stop.className='secondary';stop.onclick=()=>settleCheckout('cancel',latest.order_id);actions.append(stop);}
 }
 form.append(head,detail,renewal,assurance,subtitle,choice,msg,actions,inviteBox(state));
 if(latest?.state)form.append(node('p','Último pedido: '+(checkoutText[latest.state]??'Revisar estado')));
 host.append(form);choose(selected);
 host.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'nearest'});
}
function renderTrial(a){const trial=el("trialUsage");trial.hidden=!a?.trial?.enabled||!!a?.pro;trial.textContent=!trial.hidden?`Prueba gratuita · ${a.trial.remaining} de 30 correcciones disponibles. Cada página enviada a corrección consume una hoja, incluso si requiere revisión.`:"";if(a?.trial?.enabled&&!a.pro){el("planState").textContent=a.trial.remaining?"Prueba gratuita":"Prueba agotada";el("planDescription").textContent=`${a.trial.remaining} de 30 hojas disponibles. Activa Advanced Pro para continuar corrigiendo sin límite de la prueba. Generación: ${a.trial.generatedRemaining??30} de 30 hojas restantes.`;}}
window.PGReserveCorrection=async(pages,batchId)=>{if(!configured&&!live)return {allowed:true,demo:true};if(guestEnabled&&guestMode&&!session)return {allowed:true,guest:true};if(!live||!session?.user?.email_confirmed_at||!current?.allowed)throw Error("Inicia sesión con un correo verificado.");const r=await call("reserve_correction",{pages,batch_id:batchId});if(!r||typeof r.allowed!=="boolean")throw Error("No se pudo comprobar el acceso a la corrección.");if(current.trial?.enabled&&!r.pro&&Number.isInteger(r.remaining)){current.trial.remaining=r.remaining;renderTrial(current);}if(!r.allowed)throw Error(`Te quedan ${Number.isInteger(r.remaining)?r.remaining:0} hojas gratuitas. Reduce el lote o activa Advanced Pro en Mi suscripción.`);return r;};
window.PGReserveGeneration=async(pages,batchId)=>{if(!configured&&!live)return {allowed:true,demo:true};if(guestEnabled&&guestMode&&!session)return {allowed:true,guest:true};if(!live||!session?.user?.email_confirmed_at||!current?.allowed)throw Error("Inicia sesión con un correo verificado.");const r=await call("reserve_generation",{pages,batch_id:batchId});if(!r?.allowed)throw Error("Te quedan "+(r?.remaining??0)+" hojas gratuitas para generar. Activa Advanced Pro.");if(current.trial?.enabled&&!r.pro)current.trial.generatedRemaining=r.remaining;return r;};
function work(s,a){screen('work');window.PGActiveTourIdentity=s?.user?.id||'guest';window.PGStartTour?.(window.PGActiveTourIdentity);const u=s?.user,email=u?.email||'',name=u?.user_metadata?.full_name||email.split('@')[0]||(guestMode?'Invitado':'Profesor');el('userLabel').textContent=u?name.split(' ')[0]:'Mi cuenta';el('menuName').textContent=name;el('menuEmail').textContent=email||(guestMode?'Acceso gratuito de invitado':'Acceso beta');el('guestSignup').hidden=!guestMode;el('avatar').textContent=name[0].toUpperCase();renderEmail(u);if(guestMode){el('settingsEmailState').textContent='Sin cuenta';el('settingsEmail').textContent='Invitado';}el('settingsPassword').disabled=!u?.email_confirmed_at;el('planState').textContent=a?.pro?'Pro activo':'Beta gratuita';el('planDescription').textContent=a?.pro?'Acceso autorizado por el servidor. '+(a.licenses??[]).map(x=>labels[x.pg_licenses?.plan]+' · hasta '+date(x.pg_licenses?.valid_until)).join(' · '):'Durante la beta puedes crear y corregir exámenes sin realizar ningún pago.';renderTrial(a);if(guestMode){el('planState').textContent='Invitado';el('planDescription').textContent='Acceso gratuito temporal. Crea una cuenta para conservar una licencia individual.';}el('adminTab').hidden=!a?.admin;if(!a?.admin){const wasAdmin=!el('adminPanel').hidden;clearAdmin();if(wasAdmin)el('homeTab').click();}displayPlans('subscriptionPlans',a);paymentForm('workspacePayment',a);renderCheckoutNotice();el('settingsPassword').onclick=async()=>{const address=session?.user?.email;if(!client||!address||!session.user.email_confirmed_at)return;const button=el('settingsPassword');button.disabled=true;try{const {error}=await client.auth.resetPasswordForEmail(address,{redirectTo});el('settingsStatus').textContent=error?'No se pudo enviar la solicitud.':'Consulta tu correo para restablecer la contraseña.';}catch{el('settingsStatus').textContent='No se pudo enviar la solicitud.';}finally{button.disabled=!session?.user?.email_confirmed_at;}};}
function planScreen(a){screen('plan');displayPlans('loginPlans',a);paymentForm('loginPayment',a);el('free').hidden=!!configured;el('planLogout').hidden=!session;el('accessMessage').textContent=a?.checkout?.enabled?(production?'Checkout seguro de PayPal.':'Checkout PayPal Sandbox · No se realizan cobros reales.'):'Los cobros están desactivados.';renderCheckoutNotice();}
el('register').onclick=()=>form(true);el('backLogin').onclick=()=>form(false);el('demo').onclick=()=>{if(guestEnabled){++revision;guestMode=true;sessionStorage.setItem('pmq_guest','1');current=session=null;work(null,null);}else if(!configured){planScreen(null);status('Prueba gratuita sin cuenta real.');}};el('guestSignup').onclick=()=>{if(guestMode)form(true);};el('free').onclick=()=>{if(!configured){sessionStorage.setItem('pmq_demo','1');work(null,null);}};
async function logout(){++revision;current=session=null;checkoutNotice='';renderCheckoutNotice();renderEmail(null);clearAdmin();if(live)await client.auth.signOut();sessionStorage.removeItem('pmq_demo');sessionStorage.removeItem('pmq_guest');guestMode=false;location.reload();}
el('accountToggle').onclick=logout;el('planLogout').onclick=logout;
form(false);displayPlans('loginPlans',null);displayPlans('subscriptionPlans',null);paymentForm('workspacePayment',null);
if(!live){for(const id of ['email','password','fullName','login','register','reset'])el(id).disabled=true;el('login').onclick=()=>status('Las cuentas reales requieren configurar el servicio privado.');el('reset').onclick=()=>status('Recuperación aún no disponible.');if(!configured&&sessionStorage.getItem('pmq_demo')==='1')work(null,null);return;}
async function call(action,data={}){const {data:r,error}=await client.functions.invoke('pmq-account',{body:{action,...data}});if(error){let message='Operación no disponible. Comprueba tu sesión y permisos.';try{message=(await error.context?.json())?.error||message;}catch{}throw Error(message);}return r;}
async function refresh(){if(recovery)return;const tick=++revision;try{const {data:{session:s}}=await client.auth.getSession();if(tick!==revision)return;session=s;if(!s){current=null;renderEmail(null);if(guestEnabled&&guestMode){work(null,null);return;}form(false);return;}guestMode=false;sessionStorage.removeItem('pmq_guest');const {data:{user},error}=await client.auth.getUser();if(tick!==revision)return;if(error||!user||user.id!==s.user.id)throw Error('Sesión no verificada');session={...s,user};if(!user.email_confirmed_at){current=null;renderEmail(null);form(false);el('email').value=user.email||'';status('Confirma tu correo para continuar.');return;}const a=await call('status');if(tick!==revision)return;current=a;if(a.allowed)work(session,a);else{renderEmail(null);clearAdmin();planScreen(a);status(a.trial?.cardRequired?'Verifica una tarjeta cuando el servicio esté disponible, o canjea tu código de invitación.':'Accede mediante una licencia autorizada.');}handlePayPalReturn();}catch{if(tick!==revision)return;current=null;renderEmail(null);clearAdmin();planScreen(null);status('No se pudo verificar el acceso con el servidor. No se ha concedido acceso.');}}
el('login').onclick=async()=>{const field=el('email'),email=normalizeEmail(field.value),password=el('password').value,button=el('login');if(recovery||button.disabled)return;if(!validEmail(email,field)||password.length<8){status('Introduce un correo válido y una contraseña de al menos 8 caracteres.');return;}button.disabled=true;try{const r=signup?await client.auth.signUp({email,password,options:{data:{full_name:el('fullName').value},emailRedirectTo:redirectTo}}):await client.auth.signInWithPassword({email,password});if(r.error){if(signup&&r.error.code==='email_address_not_authorized'){status('El servicio de correo de pruebas todavía no admite ese destinatario. Prueba con un correo autorizado o contacta con soporte.');}else if(r.error.code==='over_email_send_rate_limit'){status('Se ha alcanzado temporalmente el límite de envíos de correo. Inténtalo más tarde.');}else{status('No se pudo autenticar la cuenta. Si falta verificar tu correo, puedes reenviar el enlace.');}}else if(r.data.session)await refresh();else{el('password').value='';coolDown('signup');emailButtons();status('Si tu registro es válido, recibirás un enlace para confirmar tu correo. Revisa también el spam.');}}catch{status('No se pudo conectar con el servicio de cuentas.');}finally{button.disabled=false;}};
el('reset').onclick=async()=>{const field=el('email'),email=normalizeEmail(field.value);if(!validEmail(email,field)){status('Introduce tu correo electrónico.');return;}try{await client.auth.resetPasswordForEmail(email,{redirectTo});}catch{}status('Si existe una cuenta y el envío está disponible, recibirás instrucciones en tu correo.');};
el('changePassword').onclick=async()=>{if(!recovery)return;const password=el('password').value;if(password.length<8){status('Introduce una contraseña de al menos 8 caracteres.');return;}try{const {error}=await client.auth.updateUser({password});if(error)throw error;el('password').value='';recovery=false;form(false);await refresh();}catch{status('No se pudo cambiar la contraseña.');}};
client.auth.onAuthStateChange(event=>{if(event==='PASSWORD_RECOVERY'){recovery=true;form(false);el('changePassword').hidden=false;status('Introduce tu nueva contraseña.');}else setTimeout(refresh,0);});
function table(target,headers,rows){const t=node('table'),h=t.createTHead().insertRow();for(const x of headers)h.append(node('th',x));const b=t.createTBody();for(const row of rows){const tr=b.insertRow();for(const v of row)tr.insertCell().textContent=v??'—';}el(target).replaceChildren(t);}
function select(target,list,label){const s=el(target),prev=s.value;s.replaceChildren(new Option('Selecciona…',''));for(const item of list)s.add(new Option(label(item),item.id));if([...s.options].some(o=>o.value===prev))s.value=prev;}
async function adminLoad(){if(!current?.admin)return;const actor=session?.user?.id;try{const [u,d]=await Promise.all([call('users',{page:userPage}),call('admin_data',{page:dataPage})]);if(!current?.admin||session?.user?.id!==actor)return;el('adminMfa').hidden=true;el('adminContent').hidden=false;const emails=new Map(u.users.map(x=>[x.id,x.email]));table('adminUsers',['Correo','Registro','Verificado','ID'],u.users.map(x=>[x.email,date(x.created_at),x.verified?'Sí':'No',x.id]));select('adminUser',u.users.filter(x=>x.verified),x=>x.email);el('userPrev').disabled=userPage===1;el('userNext').disabled=!u.more;table('adminLicenses',['Modalidad','Titular','Plazas activas','Cuentas asignadas (ID)','Vigencia','Estado','ID'],d.licenses.map(x=>[labels[x.plan],emails.get(x.owner_id)||x.owner_id,x.pg_seats.filter(s=>!s.revoked_at).length+'/'+x.capacity,x.pg_seats.filter(s=>!s.revoked_at).map(s=>emails.get(s.user_id)||s.user_id).join(', '),date(x.valid_until),x.revoked_at?'Revocada':new Date(x.valid_until)<=new Date()?'Vencida':'Activa',x.id]));select('adminLicense',d.licenses,x=>labels[x.plan]+' · '+(emails.get(x.owner_id)||x.owner_id||'Sin titular')+' · '+x.id.slice(0,8));el('dataPrev').disabled=dataPage===1;el('dataNext').disabled=!d.more;table('adminPayments',['Cuenta','Plan','Método','Importe','Solicitud'],d.payments.map(x=>[emails.get(x.user_id)||x.user_id,labels[x.plan],x.method,money(x.amount_cents),x.id]));select('adminPayment',d.payments,x=>labels[x.plan]+' · '+money(x.amount_cents)+' · '+x.id.slice(0,8));adminStatus('Registro actualizado.');}catch(e){el('adminContent').hidden=true;el('adminMfa').hidden=false;adminStatus(e.message);}}
window.addEventListener('pg:admin-open',async()=>{if(!current?.admin)return;const {data}=await client.auth.mfa.getAuthenticatorAssuranceLevel();if(data?.currentLevel==='aal2')await adminLoad();else{el('adminMfa').hidden=false;el('adminContent').hidden=true;}});
el('adminMfaStart').onclick=async()=>{try{const {data,error}=await client.auth.mfa.listFactors();if(error)throw error;const existing=data.totp.find(x=>x.status==='verified');el('mfaQr').hidden=true;el('mfaSecret').textContent='';if(existing)mfaFactor=existing.id;else{const {data:f,error:e}=await client.auth.mfa.enroll({factorType:'totp',friendlyName:'ProfGrader Admin'});if(e)throw e;mfaFactor=f.id;el('mfaQr').src=f.totp.qr_code;el('mfaQr').hidden=false;el('mfaSecret').textContent='Clave manual: '+f.totp.secret;}el('mfaChallenge').hidden=false;el('mfaStatus').textContent='Introduce el código de tu aplicación de autenticación.';}catch{adminStatus('No se pudo configurar la verificación.');}};
el('mfaVerify').onclick=async()=>{if(!mfaFactor||!/^\d{6}$/.test(el('mfaCode').value))return;const {error}=await client.auth.mfa.challengeAndVerify({factorId:mfaFactor,code:el('mfaCode').value});if(error){adminStatus('Código incorrecto o caducado.');return;}el('mfaChallenge').hidden=true;el('mfaSecret').textContent='';el('mfaQr').removeAttribute('src');el('mfaCode').value='';await adminLoad();};
for(const [id,delta,key] of [['userPrev',-1,'u'],['userNext',1,'u'],['dataPrev',-1,'d'],['dataNext',1,'d']])el(id).onclick=()=>{if(key==='u')userPage=Math.max(1,userPage+delta);else dataPage=Math.max(1,dataPage+delta);adminLoad();};
const args=()=>({user_id:el('adminUser').value,license_id:el('adminLicense').value});
async function mutate(action,data,prompt){if(!current?.admin||!confirm(prompt))return;try{await call(action,data);adminStatus('Operación registrada.');await adminLoad();}catch(e){adminStatus(e.message);}}
el('createLicense').onclick=()=>mutate('create_license',{user_id:el('adminUser').value,plan:el('adminPlan').value,valid_until:el('adminExpiry').value?new Date(el('adminExpiry').value+'T23:59:59').toISOString():null},'¿Conceder acceso Pro sin pago a esta cuenta?');
for(const [id,action,question] of [['assignSeat','assign_seat','¿Asignar una plaza?'],['revokeSeat','revoke_seat','¿Revocar esta plaza?'],['revokeLicense','revoke_license','¿Revocar toda la licencia y sus plazas?']])el(id).onclick=()=>mutate(action,action==='revoke_license'?{license_id:args().license_id}:args(),question);
el('confirmPayment').onclick=()=>{const raw=el('paymentAmount').value,amount=Number(raw);if(!raw||!Number.isFinite(amount)||amount<=0||!el('paymentVerified').checked){adminStatus('Verifica el ingreso y el importe.');return;}mutate('confirm_payment',{payment_id:el('adminPayment').value,reference:el('paymentRef').value,amount_cents:Math.round(amount*100),currency:'EUR',verified:true},'¿Confirmas que los fondos se recibieron y que coinciden con la solicitud?');};
el('rejectPayment').onclick=()=>mutate('reject_payment',{payment_id:el('adminPayment').value},'¿Rechazar esta solicitud?');
refresh();setInterval(()=>{if(session&&!document.hidden)refresh();},60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden&&session)refresh();});
})();
