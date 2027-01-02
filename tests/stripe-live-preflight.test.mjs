import assert from 'node:assert/strict';
import {isLiveAnnualPrice,accountReadiness,verifySignature} from '../supabase/functions/pmq-stripe-live/core.mjs';
const p={id:'price_fixture',livemode:true,active:true,currency:'eur',unit_amount:19600,type:'recurring',recurring:{interval:'year',interval_count:1,usage_type:'licensed'}};
assert(isLiveAnnualPrice(p,p.id));for(const bad of [{livemode:false},{active:false},{unit_amount:196},{currency:'sgd'},{recurring:{interval:'month',interval_count:1,usage_type:'licensed'}}])assert(!isLiveAnnualPrice({...p,...bad},p.id));
assert.deepEqual(accountReadiness({charges_enabled:true,payouts_enabled:false,capabilities:{card_payments:'active'},details_submitted:true,email:'private@example.invalid'}),{charges_enabled:true,payouts_enabled:false,card_payments_active:true,details_submitted:true});
assert.equal(await verifySignature('{}','t=1,v1=invalid','whsec_fixture'),false);
console.log('PASS live annual offer validation, privacy-safe account readiness, invalid signature rejection');
