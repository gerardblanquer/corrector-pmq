// Provision only the explicitly selected ProfGrader production prelaunch Pages project.
const account=process.env.CLOUDFLARE_ACCOUNT_ID||"",token=process.env.CLOUDFLARE_API_TOKEN||"";
const name="profgrader-production-gerardblanquer";
if(!/^[a-f0-9]{32}$/i.test(account)||!token)throw Error("Missing Cloudflare Pages deployment credentials");
const base="https://api.cloudflare.com/client/v4/accounts/"+account+"/pages/projects";
const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
let response=await fetch(base+"/"+name,{headers,signal:AbortSignal.timeout(20000)});
if(response.status===404){response=await fetch(base,{method:"POST",headers,body:JSON.stringify({name,production_branch:"main"}),signal:AbortSignal.timeout(20000)});}
if(!response.ok)throw Error("Cloudflare project setup failed (HTTP "+response.status+"). Check token and account ID.");
const data=await response.json(),p=data.result;
if(data.success!==true||p?.name!==name||p.production_branch!=="main"||p.source||!/^[-a-z0-9]+\.pages\.dev$/.test(p.subdomain||""))throw Error("Unexpected project configuration; refused to deploy.");
console.log("Production prelaunch site: https://"+p.subdomain);
