const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { fixture, base, admin } = require('./commerce-fixture.cjs');
const { createHash } = require('node:crypto');
const digest = value => createHash('sha256').update(value).digest('hex');

function existingPickup(f, payload, method = 'pickup') {
  const normalized = { requestId: payload.requestId, cart: payload.cart,
    customerName: payload.customerName.trim(), customerEmail: payload.customerEmail.trim().toLowerCase(),
    customerUid: null, fulfillmentMethod: 'market_pickup', marketId: payload.marketId,
    pickupDate: payload.pickupDate, specialNotes: '', deliveryAddress: null, paymentMethod: method };
  const id = digest(payload.requestId);
  const order = { ...normalized, fingerprint: digest(JSON.stringify(Object.fromEntries(Object.entries(normalized).sort()))),
    status: 'pending', paymentMethod: method, paymentIntentId: null, paymentBinding: 'legacy',
    receiptTokenHash: digest(payload.receiptToken), receiptExpiresAt: Date.parse('2026-12-01T00:00:00Z'),
    receiptRevoked: false, orderName: 'Legacy pickup', totalAmount: 2500, currency: 'usd',
    items: [{ productId: 'mushroom', name: 'Legacy', quantity: 1, price: 2500, itemTotal: 2500 }] };
  f.records.set(`orders/${id}`, order);
  return { id, order };
}

test('retired preorder refuses new requests without writes or provider work', async () => {
  const f = fixture();
  const payload = { ...base, paymentMethod: 'pickup', receiptToken: randomBytes(32).toString('hex') };
  const before = structuredClone([...f.records]);
  await assert.rejects(f.api.createPreorder(payload, { app: { appId: 'verified-fixture' } }), e => e.code === 'failed-precondition');
  assert.deepEqual([...f.records], before);
  assert.equal(f.payments.length + f.sessions.length + f.mails.length, 0);
});

test('unauthorized pickup ledger action cannot read or write an existing order', async () => {
  const f = fixture();
  const payload = { ...base, receiptToken: randomBytes(32).toString('hex') };
  const { id } = existingPickup(f, payload);
  const before = structuredClone([...f.records]);
  let reads = 0;
  const get = f.records.get.bind(f.records);
  f.records.get = (...args) => { reads++; return get(...args); };
  await assert.rejects(f.api.recordMarketPickupAction({ orderId: id, operationId: '9ec5b49e-4422-4ae3-9365-f10f2d4cfb52', action: 'record_payment', expectedRevision: 0, expectedTotalAmount: 2500, expectedCurrency: 'usd' }), e => e.code === 'permission-denied');
  assert.equal(reads, 0);
  assert.deepEqual([...f.records], before);
});

test('new monthly pickup is rejected after only the historical-record lookup, without writes or provider calls', async () => {
  for (const method of ['createPaymentIntent', 'createPreorder']) {
    const f = fixture();
    const payload = { ...base, pickupType: 'monthly', paymentMethod: method === 'createPreorder' ? 'pickup' : 'stripe', receiptToken: randomBytes(32).toString('hex') };
    const before = structuredClone([...f.records]);
    let transactions = 0, reads = [], writes = 0;
    const runTransaction = f.db.runTransaction;
    f.db.runTransaction = (cb) => { transactions++; return runTransaction(tx => cb({
      get: r => { reads.push(r.path); return tx.get(r); },
      set: (...a) => { writes++; return tx.set(...a); },
      update: (...a) => { writes++; return tx.update(...a); },
    })); };
    await assert.rejects(f.api[method](payload, { app: { appId: 'verified-fixture' } }), e => e.code === 'failed-precondition' && /monthly pickup is unavailable/i.test(e.message));
    assert.equal(transactions, 1, 'single read-only historical lookup');
    assert.deepEqual(reads, [`orders/${digest(payload.requestId)}`], 'no market, product or budget reads');
    assert.equal(writes, 0);
    assert.deepEqual([...f.records], before);
    assert.equal(f.payments.length + f.sessions.length + f.mails.length, 0);
  }
});

test('prepaid card intent remains accepted for new market pickup', async () => {
  const f = fixture();
  const payload = { ...base, receiptToken: randomBytes(32).toString('hex'), paymentMethod: 'stripe' };
  const result = await f.api.createPaymentIntent(payload, { app: { appId: 'verified-fixture' } });
  const order = f.records.get(`orders/${result.orderId}`);
  assert.equal(order.paymentMethod, 'stripe');
  assert.equal(order.status, 'awaiting_payment');
  assert.equal(f.payments.length, 1);
  assert.equal(f.payments[0].p.amount, order.totalAmount);
});

test('capability-proven matching historical pickup order can still be recovered without new provider work', async () => {
  const f = fixture();
  const payload = { ...base, receiptToken: randomBytes(32).toString('hex') };
  const { id, order } = existingPickup(f, payload);
  const before = structuredClone(order);
  const result = await f.api.createPreorder({ ...payload, paymentMethod: 'pickup' }, { app: undefined });
  assert.equal(result.orderId, id);
  assert.deepEqual(f.records.get(`orders/${id}`), before);
  assert.equal(f.payments.length + f.sessions.length, 0);
  await assert.rejects(f.api.createPreorder({ ...payload, paymentMethod: 'pickup', customerName: 'Different' }), /conflict/i);
  await assert.rejects(f.api.createPreorder({ ...payload, paymentMethod: 'pickup', receiptToken: '0'.repeat(64) }), e => e.code === 'permission-denied');
});

test('historical online pickup order still returns its bound card intent unchanged', async () => {
  const f = fixture();
  const payload = { ...base, receiptToken: randomBytes(32).toString('hex') };
  const { id, order } = existingPickup(f, payload, 'stripe');
  Object.assign(order, { status: 'awaiting_payment', paymentIntentId: 'pi_legacy', clientSecret: 'legacy_secret' });
  const before = structuredClone(order);
  const result = await f.api.createPaymentIntent(payload, { app: undefined });
  assert.equal(result.clientSecret, 'legacy_secret');
  assert.deepEqual(f.records.get(`orders/${id}`), before);
  assert.equal(f.payments.length, 0);
});
