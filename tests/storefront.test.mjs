import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import * as rules from '../checkout-rules.mjs';
import * as commerce from '../commerce-ui.mjs';
import { webcrypto } from 'node:crypto';

// Exercise the real shop handlers with isolated DOM/provider boundaries.
// No Firebase writes, emails, or payment requests are made by these tests.
async function loadShop({ failCheckout = false, paymentImpl, savedCart = JSON.stringify({ beef: 1 }), orderingConfigured = true, stripeKey = 'pk_test_configured', markets = [{ id: 'market_atlantic', name: 'Atlantic Beach', timezone: 'America/New_York', pickupDates: ['2026-11-08'] }] } = {}) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {
      value: '', hidden: false, disabled: false, checked: false, required: false, style: {},
      dataset: {}, selectedOptions: [], textContent: '', options: [], attrs: {},
      setAttribute(key, value) { this.attrs[key] = value; }, removeAttribute(key) { delete this.attrs[key]; },
      getAttribute(key) { return this.attrs[key] ?? null; },
      contains(target) { return target === this; }, focus() {},
      replaceChildren() { this.options = []; this.value = ''; }, appendChild(option) { this.options.push(option); },
      classList: { add() {}, remove() {} },
      listeners: {}, addEventListener(type, callback) { this.listeners[type] = callback; }
    });
    return nodes.get(id);
  };
  const calls = [];
  const confirms = [];
  const storage = new Map([['mammothCart', savedCart]]);
  let rendered = false;
  let initialize;
  const context = vm.createContext({
    crypto: webcrypto, URL, URLSearchParams, Math, Array,
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    ...commerce, pickupDateOptions: market => commerce.pickupDateOptions(market, new Date('2026-11-05T12:00:00Z')), isOrderingConfigured: () => orderingConfigured,
    console, Date, JSON, Number, Object, String, Boolean,
    document: {
      getElementById: node,
      querySelector: () => null,
      createElement: () => ({ value: '', textContent: '' }),
      querySelectorAll: () => [],
      addEventListener: (type, callback) => { initialize = callback; }
    },
    window: { location: { origin: 'https://shop.example', href: '' }, clearTimeout() {}, setTimeout() {} },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    getProducts: async () => [{ id: 'beef', name: 'Beef Broth', price: 2000 }],
    getMarkets: async () => markets, getPromotionConfig: async () => ({}),
    renderProducts() { rendered = true; }, renderMarkets() {}, updateCartSummary() {},
    calculateCartTotal: () => ({ items: [], total: 2000, subtotal: 2000, discount: 0 }),
    STRIPE_PUBLISHABLE_KEY: stripeKey,
    Stripe: () => ({
      elements: () => ({ create: () => ({ mount() {}, unmount() {} }) }),
      confirmPayment: async request => { confirms.push(request); return { paymentIntent: { status: 'succeeded' } }; }
    }),
    createPaymentIntent: async request => {
      calls.push(request);
      if (paymentImpl) return await paymentImpl(request);
      if (failCheckout) throw new Error('provider failed');
      return { data: { orderId: 'order-1', orderName: 'Mammoth-1', receiptToken: request.receiptToken, clientSecret: 'secret_1', totalAmount: 2000 } };
    },
    ...rules
  });
  const source = (await readFile(new URL('../app.js', import.meta.url), 'utf8')).replace(/^import .*;\r?\n/gm, '');
  vm.runInContext(source, context);
  await initialize();
  node('customer-name').value = 'Alex';
  node('customer-email').value = 'alex@example.com';
  node('market-select').value = 'market_atlantic';
  node('market-select').selectedOptions = [{ textContent: 'Atlantic Beach', dataset: { weekday: '0' } }];
  node('market-select').listeners.change();
  node('pickup-date').value = node('pickup-date').options[1]?.value || '';
  return { node, calls, confirms, storage, context, rendered };
}

const shop = await loadShop();
await shop.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(shop.calls.length, 1, 'Valid pickup must reach createPaymentIntent, not fail fulfillment validation');
assert.equal(shop.calls[0].fulfillmentMethod, 'market_pickup');
assert.equal(shop.calls[0].pickupType, 'market');
assert.equal(shop.calls[0].marketId, 'market_atlantic');
assert.equal(shop.calls[0].pickupDate, '2026-11-08');
assert.equal(shop.confirms.length, 0, 'First submit mounts card fields without immediately charging');
assert.equal(shop.node('payment-element').hidden, false);
await shop.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(shop.confirms.length, 1, 'Second submit confirms mounted payment element');
assert.match(shop.context.window.location.href, /receipt\.html#order=order-1&token=[a-f0-9]{64}/);
assert.deepEqual(JSON.parse(shop.storage.get('mammothCart')), { beef: 1 }, 'Retain cart until server webhook verifies paid status');

const failed = await loadShop({ failCheckout: true });
await failed.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(failed.calls.length, 1);
assert.equal(failed.confirms.length, 0);
assert.equal(failed.node('payment-element').hidden, true);
assert.deepEqual(JSON.parse(failed.storage.get('mammothCart')), { beef: 1 });

const online = await loadShop({ stripeKey: 'pk_test_YOUR_REAL_PUBLISHABLE_KEY' });
await online.node('order-form').listeners.submit({ preventDefault() {} });
assert.match(online.node('payment-message').textContent, /online checkout is not configured/i);
assert.equal(online.node('checkout-button').disabled, true, 'Do not enable unconfigured Stripe checkout');
assert.equal(online.node('online-payment-availability').hidden, false);
assert.equal(online.calls.length, 0, 'Unconfigured Stripe must never submit an order');
assert.equal(online.confirms.length, 0);

const cleared = await loadShop();
cleared.node('market-select').selectedOptions = [];
cleared.node('market-select').value = '';
cleared.node('market-select').listeners.change();
assert.equal(cleared.node('pickup-date').value, '', 'Clearing market selection must clear pickup date without throwing');

const dates = await loadShop();
assert.deepEqual(dates.node('pickup-date').options.map(option => option.value), ['', '2026-11-08'], 'Only the next approved date is offered in the picker');
assert.equal(dates.node('pickup-date').disabled, false);
const unlisted = await loadShop();
unlisted.node('pickup-date').value = '2026-11-09';
await unlisted.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(unlisted.calls.length, 0, 'A tampered date must not bypass the listed schedule');
assert.match(unlisted.node('payment-message').textContent, /available listed pickup date/i);

const badQuantity = await loadShop({ savedCart: '{}' });
for (const quantity of [-1, 0, 1.5, NaN]) {
  vm.runInContext(`handleAddToCart('beef', ${String(quantity)})`, badQuantity.context);
}
assert.deepEqual(JSON.parse(badQuantity.storage.get('mammothCart')), {}, 'Invalid product quantities must not enter the cart');

const damagedCart = await loadShop({ savedCart: 'not-json' });
assert.equal(damagedCart.rendered, true, 'Corrupt cached cart must not prevent catalog rendering');

const keyboardSubmit = await loadShop();
await keyboardSubmit.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(keyboardSubmit.calls.length, 1, 'Enter should prepare prepaid pickup payment when configured');
assert.equal(keyboardSubmit.calls[0]?.fulfillmentMethod, 'market_pickup');
assert.equal(keyboardSubmit.confirms.length, 0);

let release;
const busy = await loadShop({ paymentImpl: () => new Promise(resolve => { release = resolve; }) });
const first = busy.node('order-form').listeners.submit({ preventDefault() {} });
const second = busy.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(busy.calls.length, 1, 'Concurrent checkout events must not submit twice');
release({ data: { orderId: 'order-1', orderName: 'Mammoth-1', receiptToken: busy.calls[0].receiptToken, clientSecret: 'secret_1', totalAmount: 2000 } });
await Promise.all([first, second]);
assert.equal(busy.calls.length, 1);
assert.equal(busy.confirms.length, 0);

const unavailable = await loadShop({ orderingConfigured: false });
assert.equal(unavailable.node('checkout-button').disabled, true, 'Unavailable ordering must not appear actionable');
assert.equal(unavailable.node('ordering-availability').hidden, false);
await unavailable.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(unavailable.calls.length, 0, 'Form submit must not send an unconfigured order');
assert.equal(unavailable.confirms.length, 0);
assert.deepEqual(JSON.parse(unavailable.storage.get('mammothCart')), { beef: 1 });
assert.match(unavailable.node('payment-message').textContent, /ordering.*unavailable/i);

const holiday = await loadShop({ markets: [{ id: 'market_atlantic', timezone: 'America/New_York', pickupDates: ['2026-12-24', '2026-11-25'] }] });
assert.deepEqual(holiday.node('pickup-date').options.map(option => option.value), ['', '2026-11-25'], 'Real controller must offer only the earliest approved holiday date');
assert.equal(holiday.node('pickup-date').value, '2026-11-25');
const inactive = await loadShop({ markets: [{ id: 'market_atlantic', active: false, timezone: 'America/New_York', pickupDates: ['2026-11-08'] }] });
assert.equal(inactive.node('pickup-date').value, '');
assert.equal(inactive.node('pickup-date').disabled, true);
await inactive.node('order-form').listeners.submit({ preventDefault() {} });
assert.equal(inactive.calls.length, 0, 'An inactive market cannot submit a pickup order');
const unscheduled = await loadShop({ markets: [{ id: 'market_atlantic', name: 'Sunday' }] });
assert.equal(unscheduled.node('pickup-date').value, '');
console.log('storefront handler regression tests passed');
