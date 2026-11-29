// Runs the real shop controller (app.js) against an isolated fake DOM.
// Every provider boundary is a local stub: no Firebase, email, Stripe or network calls.
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import * as commerce from '../commerce-ui.mjs';
import * as rules from '../checkout-rules.mjs';

export async function loadShopController({
  orderingConfigured = true,
  stripeKey = 'pk_test_fixtureKey123',
  savedCart = JSON.stringify({ beef: 1 }),
  products = [{ id: 'beef', name: 'Beef Broth', price: 2000 }],
  markets = [{ id: 'market_a', name: 'Market A', timezone: 'America/New_York', pickupDates: ['2026-11-08'] }],
  loadFailure = false,
  checkoutImpl,
  paymentImpl,
  holdLoad = false,
} = {}) {
  const nodes = new Map();
  const node = id => {
    if (!nodes.has(id)) nodes.set(id, {
      id, value: '', hidden: false, disabled: false, checked: false, style: {}, dataset: {}, textContent: '', innerHTML: '', options: [], attrs: {}, focused: 0,
      setAttribute(key, value) { this.attrs[key] = String(value); }, removeAttribute(key) { delete this.attrs[key]; }, getAttribute(key) { return this.attrs[key] ?? null; },
      contains(target) { return target === this; }, focus() { this.focused++; context.document.activeElement = this; }, scrollIntoView() {},
      replaceChildren() { this.options = []; this.value = ''; }, appendChild(option) { this.options.push(option); },
      classList: { set: new Set(), add(name) { this.set.add(name); }, remove(name) { this.set.delete(name); }, contains(name) { return this.set.has(name); } },
      listeners: {}, addEventListener(type, callback) { this.listeners[type] = callback; },
    });
    return nodes.get(id);
  };
  // Seed the static attributes shop.html ships with.
  node('checkout-button').disabled = true;
  node('checkout-button').setAttribute('aria-describedby', 'ordering-availability');
  node('pickup-type-market').checked = true;
  node('pickup-type-monthly').disabled = true;
  node('ordering-availability').textContent = 'Checking whether secure ordering is available…';
  for (const id of ['cart-error', 'customer-name-error', 'customer-email-error', 'market-select-error', 'pickup-date-error']) node(id).hidden = true;
  const calls = { checkout: [], payments: [], confirms: [] };
  const storage = new Map(savedCart === null ? [] : [['mammothCart', savedCart]]);
  let initialize;
  let releaseLoad;
  const loadGate = holdLoad ? new Promise(resolve => { releaseLoad = resolve; }) : Promise.resolve();
  const loader = value => async () => { await loadGate; if (loadFailure) throw new Error('Synthetic catalog outage'); return value; };
  const context = vm.createContext({
    crypto: webcrypto, URL, URLSearchParams,
    sessionStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    ...commerce, ...rules,
    pickupDateOptions: market => commerce.pickupDateOptions(market, new Date('2026-11-05T12:00:00Z')),
    isOrderingConfigured: () => orderingConfigured,
    console: { error() {}, warn() {}, log() {} },
    document: {
      activeElement: null,
      getElementById: node,
      querySelector: () => null,
      createElement: () => ({ value: '', textContent: '' }),
      querySelectorAll: () => [],
      addEventListener: (type, callback) => { initialize = callback; },
    },
    window: { clearTimeout() {}, setTimeout() {}, location: { origin: 'https://shop.test', href: '' } },
    location: { hash: '' }, requestAnimationFrame: fn => fn(),
    getProducts: loader(products), getMarkets: loader(markets), getPromotionConfig: loader({}),
    renderProducts() {}, renderMarkets() {}, updateCartSummary() {},
    calculateCartTotal: () => ({ items: [], total: 2000, subtotal: 2000, discount: 0 }),
    checkout: async order => { calls.checkout.push(order); return checkoutImpl ? checkoutImpl(order) : order; },
    createPaymentIntent: async request => { calls.payments.push(request); return paymentImpl ? paymentImpl(request) : { data: { orderId: 'o-1', receiptToken: request.receiptToken, clientSecret: 'synthetic', totalAmount: 2000 } }; },
    STRIPE_PUBLISHABLE_KEY: stripeKey,
    Stripe: () => ({ elements: () => ({ create: () => ({ mount() {}, unmount() {} }) }), confirmPayment: async request => { calls.confirms.push(request); return { error: { message: 'Synthetic decline' } }; } }),
  });
  const source = (await readFile(new URL('../app.js', import.meta.url), 'utf8')).replace(/^import .*;\r?\n/gm, '');
  vm.runInContext(source, context);
  const ready = initialize();
  const h = {
    node, calls, storage, context, ready, release: () => releaseLoad?.(),
    submit: () => node('order-form').listeners.submit({ preventDefault() {} }),
    fillValid() {
      node('customer-name').value = 'Alex';
      node('customer-email').value = 'alex@example.com';
      node('market-select').value = 'market_a';
      node('market-select').listeners.change?.();
      node('pickup-date').value = node('pickup-date').options[1]?.value || '';
    },
    input(id) { node('order-form').listeners.input?.({ target: node(id) }); },
  };
  return h;
}
