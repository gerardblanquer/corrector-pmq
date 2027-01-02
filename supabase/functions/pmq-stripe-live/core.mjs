export function isLiveAnnualPrice(p,id){
 return !!p&&p.id===id&&p.livemode===true&&p.active===true&&p.currency==='eur'&&p.unit_amount===19600&&p.type==='recurring'&&p.recurring?.interval==='year'&&p.recurring?.interval_count===1&&p.recurring?.usage_type==='licensed';
}
export function accountReadiness(a){
 return {charges_enabled:a?.charges_enabled===true,payouts_enabled:a?.payouts_enabled===true,card_payments_active:a?.capabilities?.card_payments==='active',details_submitted:a?.details_submitted===true};
}
export async function verifySignature(body,header,secret,now=Date.now()){
 if(!header||!secret)return false;const fields=header.split(',').map(p=>p.split('='));const t=fields.find(x=>x[0]==='t')?.[1];
 if(!/^\d+$/.test(t??'')||Math.abs(now/1000-Number(t))>300)return false;
 const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=new Uint8Array(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(t+'.'+body)));const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 return fields.some(([k,v])=>{if(k!=='v1'||!v||v.length!==hex.length)return false;let d=0;for(let i=0;i<hex.length;i++)d|=hex.charCodeAt(i)^v.charCodeAt(i);return d===0});
}
