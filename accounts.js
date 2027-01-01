(()=>{const el=id=>document.getElementById(id), cfg=window.PMQ_CONFIG;
el('accountToggle').onclick=()=>el('account').hidden=!el('account').hidden;
for(const [zone,input] of [['keyDrop','keyfile'],['examDrop','files']]){const z=el(zone);z.ondragover=e=>{e.preventDefault();z.classList.add('over')};z.ondragleave=()=>z.classList.remove('over');z.ondrop=e=>{e.preventDefault();z.classList.remove('over');const dt=new DataTransfer();for(const f of e.dataTransfer.files)if(/\.pdf$/i.test(f.name)){dt.items.add(f);if(input==='keyfile')break;}el(input).files=dt.files;el(input).dispatchEvent(new Event('change'));};}
if(!cfg?.url||!cfg?.anonKey){el('accountStatus').textContent='Modo de pruebas gratuito. Las cuentas y los pagos aún no están activos.';return;}
const client=supabase.createClient(cfg.url,cfg.anonKey);const status=t=>el('accountStatus').textContent=t;
el('workspace').hidden=true;el('account').hidden=false;el('authControls').hidden=false;
async function call(action,data={}){const {data:result,error}=await client.functions.invoke('pmq-account',{body:{action,...data}});if(error)throw error;return result;}
async function refresh(){el('workspace').hidden=true;el('admin').hidden=true;el('subscribe').disabled=true;el('paypal').disabled=true;const {data:{session}}=await client.auth.getSession();el('logout').hidden=!session;el('login').hidden=!!session;if(!session){status('Inicia sesión con tu correo.');return;}try{const a=await call('status');el('workspace').hidden=!a.allowed;el('admin').hidden=!a.admin;el('subscribe').disabled=a.allowed;el('paypal').disabled=a.allowed;status(a.allowed?'Acceso activo':'Necesitas una suscripción anual o una invitación.');}catch(e){status('No se pudo verificar el acceso.');}}
el('login').onclick=async()=>{const {error}=await client.auth.signInWithOtp({email:el('email').value,emailRedirectTo:undefined,options:{emailRedirectTo:location.origin+location.pathname}});status(error?error.message:'Consulta tu correo para acceder.');};
el('logout').onclick=async()=>{await client.auth.signOut();await refresh();};
el('subscribe').onclick=async()=>{try{const r=await call('checkout');location.assign(r.url);}catch(e){status(e.message);}};
el('paypal').onclick=async()=>{try{const r=await call('paypal-checkout');location.assign(r.url);}catch(e){status(e.message);}};
for(const [id,action] of [['grant','grant'],['revoke','revoke']])el(id).onclick=async()=>{try{await call(action,{email:el('inviteEmail').value,expires:el('expiry').value||null});status('Acceso actualizado.');}catch(e){status(e.message);}};
client.auth.onAuthStateChange(()=>setTimeout(refresh,0));refresh();
})();