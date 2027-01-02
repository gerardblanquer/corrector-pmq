// Build only the approved static frontend. No private server source or test data in output.
import {mkdirSync,readFileSync,writeFileSync,copyFileSync,rmSync} from "node:fs";
import {resolve} from "node:path";
const url=process.env.PG_SUPABASE_URL||"",key=process.env.PG_SUPABASE_PUBLISHABLE_KEY||"";
if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key))throw Error("Set PG_SUPABASE_URL and PG_SUPABASE_PUBLISHABLE_KEY (publishable only) for the staging build.");
const out=resolve("dist");
rmSync(out,{force:true,recursive:true});mkdirSync(out,{recursive:true});
const assets=["brand.css","brand.js","accounts-v2.js","pg-metadata.js","pg-omr.js","exam-builder-v4.js","pg-correction-v3.js"];
for(const file of assets)copyFileSync(file,resolve(out,file));
const banner='<div style="background:#edf5f4;color:#214c48;padding:9px 16px;text-align:center;font:14px Arial,sans-serif;border-radius:8px;margin-bottom:12px" role="status">Entorno de pruebas · Solo datos ficticios · PayPal Sandbox (sin cobros reales)</div>';
writeFileSync(resolve(out,"index.html"),readFileSync("index.html","utf8").replace("<main>","<main>"+banner));
writeFileSync(resolve(out,"config.js"),"window.PMQ_CONFIG="+JSON.stringify({url,anonKey:key,environment:"staging"})+";\n");
writeFileSync(resolve(out,"legal.html"),'<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ProfGrader · Condiciones de pruebas</title><link rel="stylesheet" href="brand.css"><body><main style="max-width:740px;margin:48px auto;padding:24px;font-family:Arial,sans-serif"><a href="./">Volver a ProfGrader</a><h1>Condiciones del entorno de pruebas</h1><p>Versión de validación técnica. No representa una oferta comercial. Utiliza exclusivamente cuentas de prueba y hojas sintéticas, nunca datos de estudiantes ni tarjetas reales.</p><h2>Pagos</h2><p>El checkout de PayPal Sandbox simula un único pago de 196 EUR por una licencia individual de 12 meses sin renovación automática. No se cobra dinero ni se concede acceso de producción. Las licencias y registros de este entorno son de prueba.</p><h2>Cuenta y privacidad</h2><p>Supabase gestiona autenticación, permisos y registros técnicos de este entorno; el navegador procesa las hojas. No introduzcas documentos personales. El registro de prueba incluye el correo de prueba, identificadores, cuotas y fechas; PayPal gestiona sus datos de prueba. Contacto: <a href="mailto:gerard.blanquer3@gmail.com">soporte</a>.</p><h2>Prueba gratuita</h2><p>Se contabiliza una hoja por página enviada a corrección; las hojas que requieren revisión también cuentan. El acceso de prueba no es una suscripción real y puede restablecerse al finalizar la validación.</p></main></body></html>');
writeFileSync(resolve(out,"_headers"),"/*\n  X-Robots-Tag: noindex, nofollow\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n");
writeFileSync(resolve(out,"robots.txt"),"User-agent: *\nDisallow: /\n");
console.log("Staging frontend built. No secrets included.");
