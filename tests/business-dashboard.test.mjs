import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const helper = await readFile(new URL('../business-dashboard.mjs', import.meta.url), 'utf8');
const module = await import(`data:text/javascript;base64,${Buffer.from(helper).toString('base64')}`);
const fixture = [
 {id:'a',status:'paid',pickupDate:'2026-05-03',createdAt:'2026-05-03T12:00:00Z',totalAmount:1200,customerEmail:'same@example.test',items:[{name:'Beef',quantity:2}]},
 {id:'b',status:'paid',pickupDate:'2026-05-03',createdAt:'2026-05-02T12:00:00Z',totalAmount:800,customerEmail:'same@example.test',items:[{name:'Chicken',quantity:1}]},
 {id:'c',status:'pending',paymentMethod:'pickup',pickupDate:'2026-05-03',createdAt:'2026-05-03T13:00:00Z',totalAmount:9999,items:[{name:'Beef',quantity:5}]}
];
const metrics=module.summarizeBusiness(fixture, new Date('2026-05-03T15:00:00Z'));
assert.equal(metrics.dailyPaidCents,1200); assert.equal(metrics.weeklyPaidCents,2000); assert.equal(metrics.monthlyPaidCents,2000);
assert.deepEqual({...metrics.jarCounts},{Beef:7,Chicken:1}); assert.equal(metrics.repeatCustomers,1);
const csv=module.toSafeCsv([{a:'=1+1',b:'ok'}],['a','b']); assert.ok(csv.startsWith('"a","b"')); assert.ok(csv.includes(`"'=1+1"`));
assert.match(module.marketPackingText(fixture,'2026-05-03'),/Beef: 7/);
assert.equal(module.summarizeBusiness([...fixture,{status:'cancelled',items:[{name:'Beef',quantity:9}]}],new Date('2026-05-03T15:00Z')).jarCounts.Beef,7);
assert.match(await readFile('admin.js','utf8'),/mountBusiness/);
