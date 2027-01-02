// Separate production PRELAUNCH. No real payments, no final terms, no public student data.
import {mkdirSync,readFileSync,writeFileSync,copyFileSync,rmSync} from "node:fs";
import {resolve} from "node:path";
const url=process.env.PG_SUPABASE_URL||"",key=process.env.PG_SUPABASE_PUBLISHABLE_KEY||"";
if(url!=="https://hunegzkfqeqjzwqjqsrp.supabase.co"||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))throw Error("Use the dedicated production project's browser-publishable key.");
const out=resolve("dist-prelaunch");rmSync(out,{force:true,recursive:true});mkdirSync(out,{recursive:true});
for(const f of ["brand.css","brand.js","accounts-v2.js","pg-metadata.js","pg-omr.js","exam-builder-v4.js","pg-correction-v3.js"])copyFileSync(f,resolve(out,f));
const banner='<div style="background:#edf5f4;color:#214c48;padding:9px 16px;text-align:center;font:14px Arial,sans-serif;border-radius:8px;margin-bottom:12px" role="status">Prelanzamiento · Solo datos ficticios · Pagos reales desactivados</div>';
writeFileSync(resolve(out,"index.html"),readFileSync("index.html","utf8").replace("<main>","<main>"+banner));
writeFileSync(resolve(out,"config.js"),"window.PMQ_CONFIG="+JSON.stringify({url,anonKey:key,environment:"production",termsVersion:"",guestEnabled:true})+";\n");
writeFileSync(resolve(out,"legal.html"),'<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ProfGrader · Prelanzamiento</title><link rel="stylesheet" href="brand.css"><body><main><a href="./">Volver a ProfGrader</a><h1>Prelanzamiento técnico</h1><p>Acceso de invitado para validar la aplicación con datos ficticios. El checkout real no está habilitado. Esta versión no constituye una oferta comercial. No utilices datos personales de estudiantes.</p><p>La verificación por correo está pendiente de un remitente SMTP autorizado. Contacto: <a href="mailto:gerard.blanquer3@gmail.com">soporte</a>.</p></main></body></html>');
writeFileSync(resolve(out,"_headers"),"/*\n  X-Robots-Tag: noindex, nofollow\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n");
writeFileSync(resolve(out,"robots.txt"),"User-agent: *\nDisallow: /\n");
console.log("Production prelaunch prepared; real checkout locked.");
