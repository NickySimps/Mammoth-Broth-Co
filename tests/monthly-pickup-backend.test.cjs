const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fixture, base } = require('./commerce-fixture.cjs');
const { createHash } = require('node:crypto');
const digest = value => createHash('sha256').update(value).digest('hex');
const stable = value => JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
function setup() {
  const f = fixture();
  f.records.set('products/prod_beef', { name: 'Beef', priceCents: 2500, active: true });
  f.records.set('products/prod_chicken', { name: 'Chicken', priceCents: 2500, active: true });
  f.records.set('products/mushroom', { name: 'Mushroom', priceCents: 4000, active: true });
  f.records.set('markets/atlantic', { name: 'Atlantic', active: true, day: 0, timezone: 'America/New_York', pickupWindowStartTime: '11:00', pickupWindowEndTime: '16:00' });
  f.records.set('markets/alternate', { name: 'Friday Market', active: true, weekday: 5, timezone: 'America/New_York', pickupWindowStartTime: '10:00', pickupWindowEndTime: '15:00' });
  return f;
}

function seedHistoricalMonthly(f, extra = {}) {
  const requestId = extra.requestId || base.requestId;
  const paymentMethod = extra.paymentMethod || 'pickup';
  const input = {
    requestId,
    cart: base.cart,
    customerName: base.customerName,
    customerEmail: base.customerEmail.toLowerCase(),
    customerUid: null,
    fulfillmentMethod: 'market_pickup',
    pickupType: 'monthly',
    marketId: base.marketId,
    pickupDate: base.pickupDate,
    specialNotes: '',
    deliveryAddress: null,
    paymentMethod,
  };
  const orderId = digest(requestId);
  const createdAt = Date.parse('2026-10-21T12:00:00Z');
  const order = {
    ...input,
    items: [{ productId: 'mushroom', name: 'Mushroom', quantity: 1, price: 4000, itemTotal: 4000 }],
    subtotal: 4000,
    discountAmount: 0,
    deliveryFee: 0,
    deliveryDate: null,
    totalAmount: 4000,
    currency: 'usd',
    marketName: 'Atlantic',
    pickupWindowStartAt: Date.parse('2026-10-25T15:00:00.000Z'),
    pickupWindowEndAt: Date.parse('2026-10-25T20:00:00.000Z'),
    marketTimezone: 'America/New_York',
    pickupRevision: 0,
    pickupReservationCounted: false,
    fingerprint: digest(stable(input)),
    orderName: `Mammoth-${orderId.slice(0, 8)}`,
    status: extra.status || (paymentMethod === 'stripe' ? 'paid' : 'pending'),
    paymentIntentId: paymentMethod === 'stripe' ? 'pi_historical_monthly' : null,
    paymentBinding: 'c'.repeat(64),
    receiptTokenHash: digest(base.receiptToken),
    receiptExpiresAt: createdAt + 30 * 86400000,
    receiptRevoked: false,
    createdAt,
    emailState: 'pending',
    emailVersion: 1,
    emailSentVersion: 0,
    emailCustomerSentVersion: 0,
    emailOperationsSentVersion: 0,
    ...extra.order,
  };
  f.records.set(`orders/${orderId}`, order);
  return {
    orderId,
    order,
    pickupType: order.pickupType,
    marketName: order.marketName,
    pickupDate: order.pickupDate,
    marketTimezone: order.marketTimezone,
    pickupWindowStartAt: new Date(order.pickupWindowStartAt).toISOString(),
    pickupWindowEndAt: new Date(order.pickupWindowEndAt).toISOString(),
  };
}

test('monthly pickup rejects new creation while historical monthly orders preserve configured full market hours', async () => {
  const f = setup();
  for (const method of ['createPaymentIntent', 'createPreorder']) {
    await assert.rejects(
      f.api[method]({ ...base, pickupType: 'monthly', ...(method === 'createPreorder' ? { paymentMethod: 'pickup' } : {}) }),
      e => e.code === 'failed-precondition' && /monthly pickup is unavailable/i.test(e.message),
    );
  }
  assert.equal([...f.records.keys()].some(key => key.startsWith('orders/')), false);
  assert.equal(f.payments.length, 0);

  const result = seedHistoricalMonthly(f);
  assert.equal(result.pickupType, 'monthly');
  assert.equal(result.marketName, 'Atlantic');
  assert.equal(result.pickupDate, base.pickupDate);
  assert.equal(result.marketTimezone, 'America/New_York');
  assert.equal(result.pickupWindowStartAt, '2026-10-25T15:00:00.000Z');
  assert.equal(result.pickupWindowEndAt, '2026-10-25T20:00:00.000Z');
  const order = f.records.get(`orders/${result.orderId}`);
  assert.equal(order.pickupRevision, 0);
  assert.equal(order.pickupType, 'monthly');
  assert.equal(order.pickupWindowEndAt - order.pickupWindowStartAt, 5 * 60 * 60 * 1000);
  const receipt = await f.api.getGuestReceipt({ orderId: result.orderId, token: base.receiptToken });
  assert.equal(receipt.pickupWindowStartAt, result.pickupWindowStartAt);
  assert.equal(receipt.pickupWindowEndAt, result.pickupWindowEndAt);
  assert.equal(receipt.marketTimezone, 'America/New_York');
  assert.equal(receipt.marketChangeEligible, true);
  assert.deepEqual(receipt.marketChangeOptions, [{ marketId: 'alternate', marketName: 'Friday Market' }]);
  await f.api.deliverOrderEmail({ orderId: result.orderId });
  assert.equal(f.mails.length, 2);
  assert.match(f.mails[0].text, /Pickup window: October 25, 2026 at 11:00 AM EDT to October 25, 2026 at 4:00 PM EDT/);
});

test('standard market orders retain their fingerprint without pickupType and cannot be rescheduled', async () => {
  const f = setup();
  const standard = await f.api.createPaymentIntent(base);
  assert.equal(standard.pickupType, undefined);
  assert.equal(f.records.get(`orders/${standard.orderId}`).pickupType, undefined);
  await assert.rejects(f.api.reschedulePickup({ orderId: standard.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 }), /monthly|one-time/i);
  const normalized = { requestId: base.requestId, cart: base.cart, customerName: base.customerName, customerEmail: base.customerEmail.toLowerCase(), customerUid: null, fulfillmentMethod: 'market_pickup', marketId: base.marketId, pickupDate: base.pickupDate, specialNotes: '', deliveryAddress: null, paymentMethod: 'stripe' };
  assert.equal(f.records.get(`orders/${standard.orderId}`).fingerprint, digest(stable(normalized)));
});

test('receipt capability can move one historical monthly order to a scheduled alternative once, idempotently', async () => {
  const f = setup();
  const created = seedHistoricalMonthly(f);
  const payload = { orderId: created.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 };
  const result = await f.api.reschedulePickup(payload);
  assert.equal(result.marketId, 'alternate');
  assert.equal(result.marketName, 'Friday Market');
  assert.equal(result.pickupDate, '2026-10-30');
  assert.equal(result.pickupWindowStartAt, '2026-10-30T14:00:00.000Z');
  assert.equal(result.pickupWindowEndAt, '2026-10-30T19:00:00.000Z');
  assert.equal(result.pickupRevision, 1);
  assert.deepEqual(await f.api.reschedulePickup(payload), result, 'same retry returns the already committed result');
  await assert.rejects(f.api.reschedulePickup({ ...payload, marketId: 'atlantic' }), /already|change/i);
  const order = f.records.get(`orders/${created.orderId}`);
  assert.equal(order.marketId, 'alternate');
  assert.equal(order.pickupDate, '2026-10-30');
  assert.equal(order.marketChangeUsed, true);
  assert.equal(order.emailVersion, 2, 'reschedule schedules updated customer and operations email');
  const receipt = await f.api.getGuestReceipt({ orderId: created.orderId, token: base.receiptToken });
  assert.equal(receipt.marketName, 'Friday Market');
  assert.equal(receipt.marketChangeEligible, false);
  await f.api.deliverOrderEmail({ orderId: created.orderId });
  assert.equal(f.mails.length, 2);
  assert.match(f.mails[0].text, /Market: Friday Market/);
  assert.match(f.mails[0].text, /Pickup window: October 30, 2026 at 10:00 AM EDT to October 30, 2026 at 3:00 PM EDT/);
  assert.match(f.mails[0].text, /market change has been used/);

  const paid = setup();
  const paidMonthly = seedHistoricalMonthly(paid, { requestId: 'paid-monthly-request-1234', paymentMethod: 'stripe', status: 'paid' });
  const movedPaid = await paid.api.reschedulePickup({ orderId: paidMonthly.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 });
  assert.equal(movedPaid.marketId, 'alternate');
  assert.equal(movedPaid.pickupDate, '2026-10-30');
  assert.equal(movedPaid.pickupRevision, 1);
});

test('reschedule rejects forged capabilities, stale revisions, invalid markets and a closed original window', async () => {
  const f = setup();
  const created = seedHistoricalMonthly(f);
  const baseRequest = { orderId: created.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 };
  for (const bad of [
    { ...baseRequest, receiptToken: 'b'.repeat(64) },
    { ...baseRequest, expectedPickupRevision: 1 },
    { ...baseRequest, marketId: 'missing' },
    { ...baseRequest, unexpected: true },
  ]) await assert.rejects(f.api.reschedulePickup(bad));
  f.setNow('2026-10-25T20:01:00Z');
  await assert.rejects(f.api.reschedulePickup(baseRequest), /window|eligible|expired/i);
  const order = f.records.get(`orders/${created.orderId}`);
  assert.equal(order.marketId, base.marketId);
  assert.equal(order.pickupRevision, 0);
  assert.equal(order.marketChangeUsed, undefined);
});

test('collected, disputed or reconciliation orders never expose a customer market-change control', async () => {
  for (const extra of [{ fulfillmentStatus: 'collected' }, { collectedAt: 0 }, { disputeStatus: 'open' }, { reconciliationRequired: true }]) {
    const f = setup();
    const created = seedHistoricalMonthly(f);
    Object.assign(f.records.get(`orders/${created.orderId}`), extra);
    const receipt = await f.api.getGuestReceipt({ orderId: created.orderId, token: base.receiptToken });
    assert.equal(receipt.marketChangeEligible, false, JSON.stringify(extra));
    assert.deepEqual(receipt.marketChangeOptions, []);
    await assert.rejects(f.api.reschedulePickup({ orderId: created.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 }));
  }
});

test('monthly pickup reschedule uses configured market-local full hours', async () => {
  const f = setup();
  Object.assign(f.records.get('markets/alternate'), { pickupWindowStartTime: '12:15', pickupWindowEndTime: '17:45' });
  const created = seedHistoricalMonthly(f, { requestId: 'request-2345678901' });
  const result = await f.api.reschedulePickup({ orderId: created.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 });
  assert.equal(result.marketTimezone, 'America/New_York');
  assert.equal(result.pickupWindowStartAt, '2026-10-30T16:15:00.000Z');
  assert.equal(result.pickupWindowEndAt, '2026-10-30T21:45:00.000Z');
});

test('monthly pickup reschedule fails closed when timezone or either configured hour is missing', async () => {
  for (const fields of [
    { timezone: undefined }, { pickupWindowStartTime: undefined },
    { pickupWindowEndTime: undefined }, { pickupWindowStartTime: '18:00', pickupWindowEndTime: '17:00' },
  ]) {
    const f = setup();
    const created = seedHistoricalMonthly(f);
    Object.assign(f.records.get('markets/alternate'), fields);
    await assert.rejects(
      f.api.reschedulePickup({ orderId: created.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 }),
      e => e.code === 'failed-precondition' && /timezone|start time|end time/i.test(e.message),
      JSON.stringify(fields),
    );
    const order = f.records.get(`orders/${created.orderId}`);
    assert.equal(order.marketId, base.marketId);
    assert.equal(order.pickupRevision, 0);
  }
});

test('monthly pickup reschedule rejects zero-length and overnight windows', async () => {
  const f = setup();
  const created = seedHistoricalMonthly(f);
  Object.assign(f.records.get('markets/alternate'), { pickupWindowStartTime: '09:30', pickupWindowEndTime: '09:30' });
  await assert.rejects(
    f.api.reschedulePickup({ orderId: created.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 }),
    e => e.code === 'failed-precondition' && /end time/i.test(e.message),
  );
  assert.equal(f.records.get(`orders/${created.orderId}`).marketId, base.marketId);
  const bad = setup();
  const createdBad = seedHistoricalMonthly(bad);
  Object.assign(bad.records.get('markets/alternate'), { pickupWindowStartTime: '23:00', pickupWindowEndTime: '01:00' });
  await assert.rejects(
    bad.api.reschedulePickup({ orderId: createdBad.orderId, receiptToken: base.receiptToken, marketId: 'alternate', expectedPickupRevision: 0 }),
    e => e.code === 'failed-precondition' && /end time/i.test(e.message),
  );
  assert.equal(bad.records.get(`orders/${createdBad.orderId}`).marketId, base.marketId);
});

// Historical monthly recovery: an authorized, exactly matching retry of a persisted monthly
// record must replay that record without opening new provider, mail, budget or capacity work.
function historicalPayload(extra = {}) {
  return { ...base, pickupType: 'monthly', ...extra };
}
function sideEffectSnapshot(f) {
  return {
    records: structuredClone([...f.records.entries()].sort(([a], [b]) => a.localeCompare(b))),
    payments: f.payments.length,
    sessions: f.sessions.length,
    mails: f.mails.length,
  };
}

test('authorized exact retry of a historical monthly pay-at-pickup order replays it without new work', async () => {
  const f = setup();
  Object.assign(f.records.get('markets/atlantic'), { capacity: 5, reservedCount: 2 });
  const seeded = seedHistoricalMonthly(f);
  const before = sideEffectSnapshot(f);
  const result = await f.api.createPreorder(historicalPayload({ paymentMethod: 'pickup' }));
  assert.equal(result.orderId, seeded.orderId);
  assert.equal(result.orderName, seeded.order.orderName);
  assert.equal(result.receiptToken, base.receiptToken);
  assert.equal(result.totalAmount, 4000);
  assert.equal(result.pickupType, 'monthly');
  assert.equal(result.pickupWindowStartAt, seeded.pickupWindowStartAt);
  assert.equal(result.pickupWindowEndAt, seeded.pickupWindowEndAt);
  assert.equal(result.emailState, 'pending');
  assert.deepEqual(sideEffectSnapshot(f), before, 'no order, budget, capacity, provider or mail writes');
  assert.deepEqual(await f.api.createPreorder(historicalPayload({ paymentMethod: 'pickup' })), result, 'stable replay');
  assert.deepEqual(sideEffectSnapshot(f), before);
});

test('historical monthly recovery rejects unauthorized or non-matching retries without writes', async () => {
  const f = setup();
  const seeded = seedHistoricalMonthly(f);
  const before = sideEffectSnapshot(f);
  await assert.rejects(f.api.createPreorder(historicalPayload({ paymentMethod: 'pickup', receiptToken: 'b'.repeat(64) })),
    e => e.code === 'permission-denied');
  await assert.rejects(f.api.createPreorder(historicalPayload({ paymentMethod: 'pickup', customerName: 'Mallory' })),
    e => e.code === 'failed-precondition' && /conflict/i.test(e.message));
  await assert.rejects(f.api.createPreorder({ ...base, paymentMethod: 'pickup' }),
    e => e.code === 'failed-precondition' && /conflict/i.test(e.message), 'dropping pickupType does not match');
  await assert.rejects(f.api.createPaymentIntent(historicalPayload()),
    e => e.code === 'failed-precondition' && /conflict/i.test(e.message), 'payment method is part of the match');
  f.records.get(`orders/${seeded.orderId}`).receiptRevoked = true;
  await assert.rejects(f.api.createPreorder(historicalPayload({ paymentMethod: 'pickup' })), e => e.code === 'permission-denied');
  f.records.get(`orders/${seeded.orderId}`).receiptRevoked = false;
  f.setNow('2026-11-21T12:00:01Z');
  await assert.rejects(f.api.createPreorder(historicalPayload({ paymentMethod: 'pickup' })), e => e.code === 'permission-denied');
  assert.deepEqual(sideEffectSnapshot(f), before);
});

test('new monthly requests remain unavailable even when a different historical monthly record exists', async () => {
  const f = setup();
  seedHistoricalMonthly(f);
  const before = sideEffectSnapshot(f);
  for (const [method, extra] of [['createPreorder', { paymentMethod: 'pickup' }], ['createPaymentIntent', {}]])
    await assert.rejects(f.api[method](historicalPayload({ requestId: 'new-monthly-request-5678', ...extra })),
      e => e.code === 'failed-precondition' && /monthly pickup is unavailable/i.test(e.message), method);
  assert.deepEqual(sideEffectSnapshot(f), before);
});

test('historical monthly card order with an existing intent replays its client secret without provider calls', async () => {
  const f = setup();
  const seeded = seedHistoricalMonthly(f, { requestId: 'paid-monthly-request-1234', paymentMethod: 'stripe',
    status: 'awaiting_payment', order: { clientSecret: 'secret_historical' } });
  const before = sideEffectSnapshot(f);
  const result = await f.api.createPaymentIntent(historicalPayload({ requestId: 'paid-monthly-request-1234' }));
  assert.equal(result.orderId, seeded.orderId);
  assert.equal(result.clientSecret, 'secret_historical');
  assert.equal(result.pickupType, 'monthly');
  assert.deepEqual(sideEffectSnapshot(f), before);
});

test('historical monthly card order without an intent fails closed and never initiates provider work', async () => {
  const f = setup();
  seedHistoricalMonthly(f, { requestId: 'unpaid-monthly-request-1234', paymentMethod: 'stripe',
    status: 'awaiting_payment', order: { paymentIntentId: null } });
  const before = sideEffectSnapshot(f);
  await assert.rejects(f.api.createPaymentIntent(historicalPayload({ requestId: 'unpaid-monthly-request-1234' })),
    e => e.code === 'failed-precondition' && /owner reconciliation/i.test(e.message));
  assert.deepEqual(sideEffectSnapshot(f), before, 'no payment lease or provider call');
});

test('cash retirement and standard card checkout are unchanged by monthly recovery', async () => {
  const f = setup();
  await assert.rejects(f.api.createPreorder({ ...base, requestId: 'new-cash-request-12345', paymentMethod: 'pickup' }),
    e => e.code === 'failed-precondition' && /pay-at-pickup is retired/i.test(e.message));
  assert.equal([...f.records.keys()].some(key => key.startsWith('orders/')), false);
  const card = await f.api.createPaymentIntent(base);
  assert.equal(card.pickupType, undefined);
  assert.equal(f.payments.length, 1);
});
