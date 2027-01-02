import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
const origin=Deno.env.get("PG_APP_ORIGIN")||"";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json","Cache-Control":"no-store","Vary":"Origin"};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const assert=(error:unknown)=>{if(error)throw new Error("Database operation failed");};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
Deno.serve(async req=>{
  if(!origin||!origin.startsWith("https://")||new URL(origin).hostname.endsWith(".github.io"))return json({error:"Production origin not configured"},503);
  if(req.method==="OPTIONS")return new Response(null,{headers});
  if(req.method!=="POST")return json({error:"Method not allowed"},405);
  if(req.headers.get("origin")&&req.headers.get("origin")!==origin)return json({error:"Origin not allowed"},403);
  const token=req.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if(!token)return json({error:"Authentication required"},401);
  try{
    const url=Deno.env.get("SUPABASE_URL"),secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!url||!secret)return json({error:"Service unavailable"},503);
    const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:{user},error:authError}=await db.auth.getUser(token);
    if(authError||!user||!user.email_confirmed_at)return json({error:"Verified account required"},401);
    const {data:admin,error:adminErr}=await db.from("pmq_admins").select("user_id").eq("user_id",user.id).maybeSingle();assert(adminErr);
    const raw=await req.text();if(raw.length>16000)return json({error:"Solicitud demasiado grande"},413);
    const body=JSON.parse(raw);const action=body.action;
    const deployment=Deno.env.get("PG_DEPLOYMENT_ENV"),projectRef=Deno.env.get("PG_PRODUCTION_PROJECT_REF");
    const production=deployment==="production"&&/^[a-z0-9]{20}$/.test(projectRef||"")&&projectRef!=="amvjjuebhcwojiqxxdwv"&&url==="https://"+projectRef+".supabase.co"&&!new URL(origin).hostname.includes("staging");
    const staging=deployment==="staging";
    if(!staging&&!production)return json({error:"Environment not configured"},503);
    // Staging is a no-payment test. Production trials remain closed until provider-verified card setup is implemented.
    const stripeReady=staging&&url==="https://amvjjuebhcwojiqxxdwv.supabase.co"&&(Deno.env.get("STRIPE_TEST_SECRET_KEY")||"").startsWith("sk_test_")&&/^price_[A-Za-z0-9]+$/.test(Deno.env.get("STRIPE_TEST_PRICE_ID")||"")&&(Deno.env.get("STRIPE_TEST_WEBHOOK_SECRET")||"").startsWith("whsec_");
    let stripeRows:any[]=[];
    if(staging){const {data,error}=await db.from("pg_stripe_attempts").select("kind,state,session_id,paid_until").eq("user_id",user.id);assert(error);stripeRows=data??[];}
    const stripeVerified=stripeRows.some(r=>r.kind==="setup"&&r.state==="verified");
    const trialEnabled=staging&&(!stripeReady||stripeVerified);
    const inviteSecret=Deno.env.get("PG_INVITE_CODE")||"";
    const inviteEnabled=production&&inviteSecret.length>=8;
    async function hasLicense(){if(admin)return true;const {data,error}=await db.from("pg_seats").select("pg_licenses!inner(id,valid_until,revoked_at)").eq("user_id",user.id).is("revoked_at",null).is("pg_licenses.revoked_at",null).gt("pg_licenses.valid_until",new Date().toISOString()).limit(1);assert(error);return !!data?.length;}
    if(action==="redeem_invite"){
      if(!inviteEnabled)return json({error:"Código de invitación aún no disponible."},403);
      const supplied=typeof body.code==="string"&&body.code.length<=128?body.code:"";
      const dig=async(v:string)=>new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v)));
      const [a,b]=await Promise.all([dig(supplied),dig(inviteSecret)]);let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];
      const {data,error}=await db.rpc("pg_redeem_invite",{actor:user.id,code_matches:diff===0});
      if(error||!data?.ok)return json({error:"Código no válido, agotado o no disponible para esta cuenta."},403);
      return json({ok:true});
    }
    if(action==="reserve_generation"){
      if(!trialEnabled&&!await hasLicense())return json({error:"Se necesita una licencia activa o una prueba con tarjeta verificada."},403);
      if(!uuid.test(String(body.batch_id))||!Number.isInteger(body.pages)||body.pages<1||body.pages>10000)return json({error:"Lote no válido"},400);
      const {data,error}=await db.rpc("pg_generation_reserve",{actor:user.id,batch:body.batch_id,sheets:body.pages});
      if(error||!data)return json({error:"No se pudo reservar el lote de generación"},503);return json(data);
    }
    const mode=production?"live":"sandbox",prefix=production?"PAYPAL_LIVE_":"PAYPAL_",settingsColumn=production?"live_enabled":"sandbox_enabled";
    const liveTerms=Deno.env.get("PG_LIVE_TERMS_VERSION")||"";
    const checkoutReady=Deno.env.get("PG_PAYPAL_ENABLED")==="true"&&Deno.env.get("PG_PAYPAL_MODE")===mode&&!!Deno.env.get("PG_APP_URL")&&!!Deno.env.get(prefix+"CLIENT_ID")&&!!Deno.env.get(prefix+"CLIENT_SECRET")&&!!Deno.env.get(prefix+"MERCHANT_ID")&&!!Deno.env.get(prefix+"WEBHOOK_ID")&&(!production||(Deno.env.get("PG_LIVE_APPROVED")==="true"&&/^live-[a-zA-Z0-9._-]{3,100}$/.test(liveTerms)));
    if(action==="reserve_correction"){
      if(!trialEnabled&&!await hasLicense())return json({error:"Se necesita una licencia activa o una prueba con tarjeta verificada."},403);
      if(!uuid.test(String(body.batch_id))||!Number.isInteger(body.pages)||body.pages<1||body.pages>10000)return json({error:"Lote no válido"},400);
      const {data,error}=await db.rpc("pg_trial_reserve",{actor:user.id,batch:body.batch_id,sheets:body.pages});
      if(error||!data)return json({error:"No se pudo reservar el lote de corrección"},503);
      return json(data);
    }
    if(action==="status"){
      const {data:seats,error}=await db.from("pg_seats").select("pg_licenses!inner(id,plan,valid_until,revoked_at)").eq("user_id",user.id).is("revoked_at",null).is("pg_licenses.revoked_at",null).gt("pg_licenses.valid_until",new Date().toISOString());assert(error);
      const {data:commercial,error:ce}=await db.from("pg_commercial").select("enabled,terms_version").eq("singleton",true).single();assert(ce);
      const {data:plans,error:pe}=await db.from("pg_plans").select("code,seats,price_cents,months,approved");assert(pe);
      const {data:payments,error:payErr}=await db.from("pg_payments").select("id,plan,method,state,created_at").eq("user_id",user.id).order("created_at",{ascending:false}).limit(25);assert(payErr);
      const beta=staging&&!stripeReady&&Deno.env.get("PG_BETA_ENABLED")==="true";
      let trial={enabled:false,remaining:0,limit:30,generatedRemaining:0,cardRequired:production||stripeReady};
      if(trialEnabled){const {data:usage,error:ue}=await db.from("pg_trial_usage").select("used").eq("user_id",user.id).maybeSingle();assert(ue);const {data:g,error:ge}=await db.from("pg_generation_usage").select("used").eq("user_id",user.id).maybeSingle();assert(ge);trial={enabled:true,remaining:30-(usage?.used??0),limit:30,generatedRemaining:30-(g?.used??0),cardRequired:false};}
      let checkout={enabled:false,ready:false,mode,lifetime:false,latest:null as unknown};
      if(checkoutReady){
        const {data:settings,error:se}=await db.from("pg_paypal_settings").select(settingsColumn).eq("singleton",true).maybeSingle();
        if(!se&&settings){
          const {data:orders,error:oe}=await db.from("pg_paypal_orders").select("state,order_id,choice,amount_cents,currency,months").eq("user_id",user.id).eq("mode",mode).order("created_at",{ascending:false}).limit(1);
          if(!oe){const individual=plans?.find(p=>p.code==="individual");const lifetime=individual?.months===null&&(production?/^live-lifetime-[a-zA-Z0-9._-]{1,100}$/:/^sandbox-lifetime-[a-zA-Z0-9._-]{1,100}$/).test(commercial?.terms_version??"");checkout={enabled:lifetime&&!!individual?.approved&&!!commercial?.enabled&&!!(settings as Record<string,unknown>)[settingsColumn]&&(!production||commercial?.terms_version===liveTerms),ready:true,mode,lifetime,latest:orders?.[0]??null};}
        }
      }
      return json({inviteEnabled,offer:"annual",stripe:{enabled:stripeReady,verified:stripeVerified,mode:"test",latest:stripeRows.find(r=>r.kind==="subscription")??null,setup:stripeRows.find(r=>r.kind==="setup")??null},allowed:!!admin||!!seats?.length||beta||trial.enabled,admin:!!admin,pro:!!admin||!!seats?.length,beta,trial,licenses:seats??[],commercial,plans,payments,checkout});
    }
    if(action==="request_payment"){
      return json({error:"La suscripción anual aún no está habilitada."},503);
      if(checkoutReady||production)return json({error:"Usa el checkout autorizado."},409);
      const {data,error}=await db.rpc("pg_act",{actor:user.id,operation:action,args:{plan:body.plan,method:body.method,terms_version:body.terms_version}});
      if(error)return json({error:"Solicitud no disponible o ya pendiente."},400);
      return json(data);
    }
    if(!admin)return json({error:"Forbidden"},403);
    // The operator must explicitly enroll MFA and use AAL2 to read PII or mutate permissions.
    const claims=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(token.split(".")[1].replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(token.split(".")[1].length/4)*4,"=")),c=>c.charCodeAt(0))));
    if(claims.aal!=="aal2")return json({error:"Administrator MFA required"},403);
    if(action==="users"){
      const page=Math.max(1,Math.min(100000,Number(body.page)||1)),perPage=50;
      const {data,error}=await db.auth.admin.listUsers({page,perPage});assert(error);
      return json({users:data.users.map(u=>({id:u.id,email:u.email,created_at:u.created_at,verified:!!u.email_confirmed_at})),page,more:data.users.length===perPage});
    }
    if(action==="admin_data"){
      const page=Math.max(1,Math.min(100000,Number(body.page)||1)),from=(page-1)*50;
      const [licenses,payments]=await Promise.all([
        db.from("pg_licenses").select("id,plan,owner_id,capacity,valid_until,revoked_at,source,pg_seats(user_id,revoked_at)").order("created_at",{ascending:false}).range(from,from+49),
        db.from("pg_payments").select("id,user_id,plan,method,amount_cents,currency,state,created_at").eq("state","pending").order("created_at",{ascending:false}).range(from,from+49)
      ]);assert(licenses.error);assert(payments.error);return json({licenses:licenses.data,payments:payments.data,more:licenses.data?.length===50||payments.data?.length===50});
    }
    if(["create_license","assign_seat","revoke_seat","revoke_license","confirm_payment","reject_payment"].includes(action)){
      for(const field of ["user_id","license_id","payment_id"])if(body[field]!==undefined&&!uuid.test(String(body[field])))return json({error:"Invalid ID"},400);
      const {data,error}=await db.rpc("pg_act",{actor:user.id,operation:action,args:body});
      if(error)return json({error:"Operación rechazada: comprueba la licencia, límites, vigencia o datos del pago."},400);
      return json(data);
    }
    return json({error:"Unknown action"},400);
  }catch{return json({error:"Service unavailable"},503);}
});
