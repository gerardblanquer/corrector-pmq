export const PRICE=19600, VERSION='2024-06-20', TERMS='sandbox-stripe-annual-v1';
export const id=(s,p)=>typeof s==='string'&&new RegExp('^'+p+'_[A-Za-z0-9_]{5,200}$').test(s);
export function checkPrice(p,expected){
 if(!id(expected,'price')||p.id!==expected||p.livemode!==false||p.active!==true||p.currency!=='eur'||p.unit_amount!==PRICE||p.type!=='recurring'||p.recurring?.interval!=='year'||p.recurring?.interval_count!==1||p.recurring?.usage_type!=='licensed')throw Error('Incorrect test price');
 return true;
}
export function checkoutParams(row,price,url,user){
 const success=new URL(url),cancel=new URL(url);
 success.searchParams.set('pg_stripe','return'); cancel.searchParams.set('pg_stripe','cancel');
 const f=new URLSearchParams({mode:row.kind,success_url:success.href+'&session_id={CHECKOUT_SESSION_ID}',cancel_url:cancel.href,client_reference_id:row.id,'metadata[attempt_id]':row.id,payment_method_types:'card'});
 // Explicit indexed array; only cards, no delayed sources.
 f.delete('payment_method_types');f.set('payment_method_types[0]','card');
 if(row.kind==='subscription'){f.set('line_items[0][price]',price);f.set('line_items[0][quantity]','1');f.set('subscription_data[metadata][attempt_id]',row.id);f.set('customer_email',user.email);}
 else {f.set('customer_email',user.email);}
 return f;
}
export function checkSession(s,row){
 if(!id(s.id,'cs')||!s.id.startsWith('cs_test_')||s.livemode!==false||s.client_reference_id!==row.id||s.metadata?.attempt_id!==row.id||s.mode!==row.kind||(row.session_id&&s.id!==row.session_id))throw Error('Checkout binding mismatch');
 return s;
}
export function approvedUrl(s){const u=new URL(s.url);if(u.origin!=='https://checkout.stripe.com'||u.username||u.password||!u.pathname.startsWith('/c/pay/'))throw Error('Checkout URL rejected');return u.href}
export function invoiceEvidence(sub,inv,charge,price,row){
 if(sub.livemode!==false||sub.id!==row.subscription_id||sub.customer!==row.customer_id||sub.metadata?.attempt_id!==row.id||sub.items?.data?.length!==1||sub.items.data[0].price?.id!==price||sub.items.data[0].quantity!==1)throw Error('Subscription binding mismatch');
 if(sub.status!=='active'||inv.livemode!==false||inv.id!==sub.latest_invoice||inv.subscription!==sub.id||inv.customer!==sub.customer||inv.status!=='paid'||inv.paid!==true||inv.currency!=='eur'||inv.amount_paid!==PRICE||inv.amount_due!==PRICE||inv.lines?.has_more!==false)throw Error('Unconfirmed invoice');
 const line=inv.lines.data.filter(x=>x.price?.id===price&&x.quantity===1&&x.amount===PRICE&&!x.proration);
 if(line.length!==1||inv.lines.data.length!==1||line[0].period.end!==sub.current_period_end)throw Error('Invoice period mismatch');
 if(!charge||charge.id!==inv.charge||charge.livemode!==false||charge.paid!==true||charge.captured!==true||charge.status!=='succeeded'||charge.amount!==PRICE||charge.currency!=='eur'||charge.amount_refunded!==0||charge.disputed!==false)throw Error('Charge not settled or under dispute');
 return new Date(line[0].period.end*1000).toISOString();
}
export async function verifySignature(body,header,secret,now=Date.now()){
 if(!header||!secret)return false;const fields=header.split(',').map(p=>p.split('='));const t=fields.find(x=>x[0]==='t')?.[1];
 if(!/^\d+$/.test(t??'')||Math.abs(now/1000-Number(t))>300)return false;
 const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 const bytes=new Uint8Array(await crypto.subtle.sign('HMAC',k,new TextEncoder().encode(t+'.'+body)));const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
 return fields.some(([k,v])=>{if(k!=='v1'||!v||v.length!==hex.length)return false;let d=0;for(let i=0;i<hex.length;i++)d|=hex.charCodeAt(i)^v.charCodeAt(i);return d===0});
}
