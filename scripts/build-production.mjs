// Explicit, separate production build. Never used by the staging workflow.
import {mkdirSync,readFileSync,writeFileSync,copyFileSync,rmSync} from "node:fs";
import {resolve} from "node:path";
const url=process.env.PG_SUPABASE_URL||"",key=process.env.PG_SUPABASE_PUBLISHABLE_KEY||"",origin=process.env.PG_PRODUCTION_ORIGIN||"",termsVersion=process.env.PG_LIVE_TERMS_VERSION||"",legalPath=process.env.PG_APPROVED_LEGAL_HTML||"";
if(process.env.PG_PRODUCTION_APPROVED!=="true"||!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)||url==="https://amvjjuebhcwojiqxxdwv.supabase.co"||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)||!/^live-[a-zA-Z0-9._-]{3,100}$/.test(termsVersion)||!legalPath)throw Error("Production requires a separate Supabase project, publishable key, approval, final versioned terms and an approved legal HTML file.");
let o;try{o=new URL(origin);}catch{throw Error("Set exact production HTTPS origin.");}
if(o.protocol!=="https:"||o.origin!==origin||o.hostname.endsWith(".github.io")||o.hostname.includes("staging"))throw Error("Production host must be distinct from GitHub Pages and staging.");
const legal=readFileSync(resolve(legalPath),"utf8");
if(!legal.includes(termsVersion)||!/<!doctype html>/i.test(legal)||legal.length<300)throw Error("Approved legal HTML must be a complete document and contain the exact live terms version.");
const out=resolve("dist-production");rmSync(out,{force:true,recursive:true});mkdirSync(out,{recursive:true});
for(const f of ["brand.css","brand.js","accounts-v2.js","pg-metadata.js","pg-omr.js","exam-builder-v4.js","pg-correction-v3.js","index.html"])copyFileSync(f,resolve(out,f));
writeFileSync(resolve(out,"config.js"),"window.PMQ_CONFIG="+JSON.stringify({url,anonKey:key,environment:"production",termsVersion,guestEnabled:process.env.PG_GUEST_ENABLED==="true"})+";\n");
writeFileSync(resolve(out,"legal.html"),legal);
writeFileSync(resolve(out,"_headers"),"/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  X-Frame-Options: DENY\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n");
console.log("Production frontend prepared (no server secrets). No deployment performed.");
