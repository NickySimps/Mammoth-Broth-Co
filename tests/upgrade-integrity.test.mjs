import test from 'node:test';
import assert from 'node:assert/strict';
import {pickupCalendar,prepareCustomerReorder} from '../customer-orders.mjs';
import {summarizeBusiness} from '../business-dashboard.mjs';
test('all day calendar is exclusive and rejects cancelled pickup',()=>{
 const order={id:'qa',status:'paid',fulfillmentMethod:'market_pickup',pickupDate:'2032-02-29'};
 assert.match(pickupCalendar(order),/DTEND;VALUE=DATE:20320301/);
 assert.throws(()=>pickupCalendar({...order,status:'cancelled'}));
});
test('refuse partially unavailable reorder rather than silently dropping jars',()=>{
 assert.throws(()=>prepareCustomerReorder({customerUid:'u',items:[{productId:'a',quantity:1},{productId:'b',quantity:1}]},'u',[{id:'a',price:2000}]));
});
test('Eastern boundary and collected jar exclusion',()=>{
 const rows=[{status:'paid',paidAt:Date.parse('2026-05-01T02:00Z'),totalAmount:2500,fulfillmentStatus:'collected',items:[{name:'Beef',quantity:1}]}];
 const summary=summarizeBusiness(rows,new Date('2026-05-01T08:00Z'));
 assert.equal(summary.monthlyPaidCents,0);assert.deepEqual({...summary.jarCounts},{});
});