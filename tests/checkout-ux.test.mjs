import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { loadShopController } from './shop-controller-fixture.mjs';
import { galleryMarkup, enhanceGallery } from '../product-gallery.mjs';

const html = readFileSync(new URL('../shop.html', import.meta.url), 'utf8');

test('each checkout field is programmatically associated with its own inline error slot', () => {
  for (const [control, error] of [['customer-name', 'customer-name-error'], ['customer-email', 'customer-email-error'], ['market-select', 'market-select-error'], ['pickup-date', 'pickup-date-error'], ['cart-summary', 'cart-error']]) {
    const tag = html.match(new RegExp(`<[a-z]+\\b[^>]*id="${control}"[^>]*>`))?.[0] || html.match(new RegExp(`<input\\s+[^>]*?id="${control}"[\\s\\S]*?/>`))?.[0] || '';
    assert.match(tag, new RegExp(`aria-describedby="[^"]*\\b${error}\\b`), `${control} describes ${error}`);
    assert.match(html, new RegExp(`id="${error}"[^>]*hidden`), `${error} starts hidden`);
  }
  assert.match(html, /id="customer-name"[\s\S]*?autocomplete="name"/);
  assert.match(html, /id="customer-email"[\s\S]*?autocomplete="email"/);
  assert.match(html, /<form id="order-form" novalidate/);
  const checkoutButton = html.match(/<button\b[^>]*id="checkout-button"[^>]*>/)?.[0] || '';
  assert.match(checkoutButton, /\bdisabled\b/, 'checkout button starts disabled until availability is verified');
  assert.match(checkoutButton, /aria-describedby="ordering-availability"/);
  assert.doesNotMatch(html, /id="payment-options"|id="payment-pickup"|id="payment-online"|id="pay-at-pickup-button"/, 'no cash or pay-at-pickup controls in prepaid-only checkout');
});

test('invalid submission shows inline errors, marks controls invalid, focuses the first, and sends nothing', async () => {
  const h = await loadShopController();
  await h.ready;
  h.node('customer-email').value = 'not-an-email';
  await h.submit();
  assert.equal(h.calls.checkout.length, 0);
  assert.equal(h.calls.payments.length, 0);
  assert.equal(h.calls.confirms.length, 0);
  for (const id of ['customer-name', 'customer-email', 'market-select', 'pickup-date']) {
    assert.equal(h.node(`${id}-error`).hidden, false, `${id} error visible`);
    assert.ok(h.node(`${id}-error`).textContent.length > 0);
    assert.equal(h.node(id).getAttribute('aria-invalid'), 'true');
  }
  assert.match(h.node('customer-email-error').textContent, /valid email/i);
  assert.equal(h.context.document.activeElement, h.node('customer-email'), 'first invalid field receives focus');
  assert.match(h.node('payment-message').textContent, /Enter your name/);
});

test('editing a field clears only its stale error; a valid resubmit clears all and prepares prepaid checkout once', async () => {
  const h = await loadShopController();
  await h.ready;
  await h.submit();
  h.node('customer-name').value = 'Alex';
  h.input('customer-name');
  assert.equal(h.node('customer-name-error').hidden, true);
  assert.equal(h.node('customer-name').getAttribute('aria-invalid'), null);
  assert.equal(h.node('customer-email-error').hidden, false, 'unrelated errors remain until fixed');
  h.fillValid();
  await h.submit();
  assert.equal(h.calls.payments.length, 1);
  assert.equal(h.calls.checkout.length, 0, 'prepaid-only checkout never creates a cash/pay-at-pickup order');
  assert.equal(h.calls.confirms.length, 0, 'preparing payment fields never charges immediately');
  for (const id of ['customer-name', 'customer-email', 'market-select', 'pickup-date']) {
    assert.equal(h.node(`${id}-error`).hidden, true, `${id} error cleared`);
    assert.equal(h.node(id).getAttribute('aria-invalid'), null);
  }
});

test('quantity and 12-jar limit errors are shown at the product and cleared after a later successful change', async () => {
  const h = await loadShopController({ savedCart: JSON.stringify({ beef: 10 }) });
  await h.ready;
  h.context.handleAddToCart('beef', 1.5);
  assert.equal(h.node('quantity-error-beef').hidden, false);
  assert.match(h.node('quantity-error-beef').textContent, /whole number/i);
  h.context.handleAddToCart('beef', 5);
  assert.match(h.node('quantity-error-beef').textContent, /12 jars.*up to 2 more/i);
  assert.match(h.node('payment-message').textContent, /12 jars/);
  assert.deepEqual(JSON.parse(h.storage.get('mammothCart')), { beef: 10 }, 'rejected quantity does not enter the cart');
  h.context.handleAddToCart('beef', 2);
  assert.equal(h.node('quantity-error-beef').hidden, true, 'stale product error cleared');
  assert.equal(h.node('quantity-error-beef').textContent, '');
  assert.equal(h.node('payment-message').textContent, '', 'stale cart-limit message cleared');
  assert.deepEqual(JSON.parse(h.storage.get('mammothCart')), { beef: 12 });
});

test('empty cart disables checkout and clear actions; adding a jar re-enables them truthfully', async () => {
  const h = await loadShopController({ savedCart: '{}' });
  await h.ready;
  assert.equal(h.node('checkout-button').disabled, true);
  assert.equal(h.node('clear-cart-button').disabled, true);
  h.fillValid();
  await h.submit();
  assert.equal(h.calls.payments.length, 0);
  assert.equal(h.calls.checkout.length, 0);
  h.context.handleAddToCart('beef', 1);
  assert.equal(h.node('checkout-button').disabled, false);
  assert.equal(h.node('clear-cart-button').disabled, false);
  h.context.handleClearCart();
  assert.equal(h.node('checkout-button').disabled, true);
  assert.equal(h.node('clear-cart-button').disabled, true);
});

test('prepaid checkout marks the form busy, blocks double submission, preserves cart on failure, and stays closed when unconfigured', async () => {
  let failSetup;
  const h = await loadShopController({ paymentImpl: () => new Promise((_, reject) => { failSetup = reject; }) });
  await h.ready;
  h.fillValid();
  const pending = h.submit();
  assert.equal(h.node('order-form').getAttribute('aria-busy'), 'true');
  assert.equal(h.node('checkout-button').disabled, true);
  assert.match(h.node('checkout-status').textContent, /Preparing secure payment fields.*Nothing is charged/i);
  await h.submit();
  assert.equal(h.calls.payments.length, 1, 'busy state blocks double submission');
  assert.equal(h.calls.checkout.length, 0, 'no cash/pay-at-pickup fallback');
  failSetup(new Error('Synthetic provider refusal'));
  await pending;
  assert.equal(h.node('order-form').getAttribute('aria-busy'), null);
  assert.equal(h.node('checkout-button').disabled, false);
  assert.match(h.node('payment-message').textContent, /No payment was requested/i);
  assert.deepEqual(JSON.parse(h.storage.get('mammothCart')), { beef: 1 });

  const unconfigured = await loadShopController({ stripeKey: 'pk_test_YOUR_KEY' });
  await unconfigured.ready;
  assert.equal(unconfigured.node('checkout-button').disabled, true);
  assert.equal(unconfigured.node('checkout-button').getAttribute('aria-describedby'), 'online-payment-availability');
  assert.equal(unconfigured.node('online-payment-availability').hidden, false);
  unconfigured.fillValid();
  await unconfigured.submit();
  assert.equal(unconfigured.calls.payments.length, 0);
  assert.equal(unconfigured.calls.checkout.length, 0);
  assert.match(unconfigured.node('payment-message').textContent, /not configured.*No order or payment/i);
});

test('prepaid card handoff stays distinct: preparing fields never confirms and announces no charge yet', async () => {
  let finish;
  const h = await loadShopController({ stripeKey: 'pk_test_fixtureKey123', paymentImpl: () => new Promise(resolve => { finish = resolve; }) });
  await h.ready;
  h.fillValid();
  assert.equal(h.node('checkout-button').hidden, false);
  const pending = h.submit();
  assert.match(h.node('checkout-status').textContent, /Preparing secure payment fields.*Nothing is charged/i);
  assert.equal(h.node('order-form').getAttribute('aria-busy'), 'true');
  finish({ data: { orderId: 'o-1', receiptToken: h.calls.payments[0].receiptToken, clientSecret: 'synthetic', totalAmount: 2000 } });
  await pending;
  assert.equal(h.calls.confirms.length, 0, 'mounting fields is not a charge');
  assert.equal(h.calls.checkout.length, 0, 'card flow never creates a pay-at-pickup order');
  assert.match(h.node('checkout-status').textContent, /Review the total, then click Pay/);
  assert.equal(h.node('checkout-button').textContent, 'Pay $20.00');
  assert.equal(h.node('payment-element').hidden, false);
  assert.equal(h.calls.payments[0].paymentMethod, undefined, 'card setup uses its own callable, not a pickup path');
  assert.equal(h.calls.payments[0].pickupType, 'market');
  await h.submit();
  assert.equal(h.calls.confirms.length, 1, 'second submit confirms the prepared payment');
  assert.equal(h.calls.checkout.length, 0);
  assert.match(h.node('payment-message').textContent, /Payment could not be completed/i);
  assert.deepEqual(JSON.parse(h.storage.get('mammothCart')), { beef: 1 }, 'cart is retained until webhook verification');
});

test('monthly option is disabled in markup and runtime; forged monthly selection creates no order', async () => {
  const monthlyInput = html.match(/<input id="pickup-type-monthly"[^>]*>/)?.[0] || '';
  assert.match(monthlyInput, /\bdisabled\b/, 'monthly pickup input is disabled');
  const label = html.match(/<label><input id="pickup-type-monthly"[^>]*>([^<]*)<\/label>/)?.[1] || '';
  assert.match(label, /not yet available/i);
  const help = html.match(/<p id="monthly-pickup-help"[^>]*>([\s\S]*?)<\/p>/)?.[1] || '';
  assert.match(help, /not yet available.*disabled.*cannot be checked out/i);
  assert.match(help, /Do not submit a one-time order expecting recurring/i);
  const steps = html.match(/<section id="monthly-pickup-steps"[\s\S]*?<\/section>/)?.[0] || '';
  assert.match(steps, /Not available yet/i);
  assert.match(steps, /explicitly disabled/i);
  assert.doesNotMatch(html, /Pay at Pickup|pay online or at pickup/i, 'prepaid-only copy does not offer new cash checkout');
  assert.doesNotMatch(html, /Your Cache|cache is empty/, 'consistent cart terminology');

  const h = await loadShopController();
  await h.ready;
  assert.equal(h.node('pickup-type-monthly').disabled, true, 'controller keeps monthly pickup disabled');
  h.fillValid();
  h.node('pickup-type-monthly').checked = true;
  await h.submit();
  assert.equal(h.calls.payments.length, 0, 'forged monthly selection never creates a payment intent');
  assert.equal(h.calls.checkout.length, 0, 'forged monthly selection never creates a cash order');
  assert.equal(h.calls.confirms.length, 0);
  assert.match(h.node('payment-message').textContent, /Monthly pickup is not available.*No order was created/i);
});

test('gallery markup has real controls, slide semantics and a live position region; no tabindex on a plain div', () => {
  const markup = galleryMarkup('Beef <Broth>', [{ src: 'a.webp', alt: 'Lead' }, { src: 'b.webp', alt: 'Display' }]);
  assert.match(markup, /^<section class="product-gallery" aria-roledescription="carousel" aria-label="Beef &lt;Broth&gt; product photos"/);
  assert.doesNotMatch(markup, /<div[^>]*tabindex/);
  assert.equal((markup.match(/aria-roledescription="slide"/g) || []).length, 2);
  assert.match(markup, /<button type="button" class="product-gallery-prev"[^>]*aria-label="Previous photo of Beef &lt;Broth&gt;"[^>]*disabled/);
  assert.match(markup, /<button type="button" class="product-gallery-next"[^>]*aria-label="Next photo of Beef &lt;Broth&gt;"/);
  assert.equal((markup.match(/class="product-gallery-dot"/g) || []).length, 2);
  assert.match(markup, /aria-label="Show photo 1 of 2" aria-current="true"/);
  assert.match(markup, /class="product-gallery-status visually-hidden" aria-live="polite"/);
  const single = galleryMarkup('Mushroom', [{ src: 'a.webp', alt: 'Only' }]);
  assert.doesNotMatch(single, /product-gallery-(prev|next|dot)/, 'no dead controls for a single photo');
});

function fakeGallery(count) {
  const make = cls => ({ cls, attrs: {}, disabled: false, textContent: '', listeners: {}, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, addEventListener(t, fn) { this.listeners[t] = fn; } });
  const track = Object.assign(make('track'), { clientWidth: 300, scrollLeft: 0, scrolls: [], scrollTo(options) { this.scrolls.push(options); this.scrollLeft = options.left; } });
  const slides = Array.from({ length: count }, () => make('slide'));
  const dots = Array.from({ length: count }, () => make('dot'));
  const prev = make('prev'); const next = make('next'); const status = make('status');
  const root = Object.assign(make('root'), {
    querySelector: s => ({ '.product-gallery-track': track, '.product-gallery-prev': prev, '.product-gallery-next': next, '.product-gallery-status': status })[s] || null,
    querySelectorAll: s => s === '.product-gallery-slide' ? slides : s === '.product-gallery-dot' ? dots : [],
  });
  return { root, track, prev, next, dots, status };
}

test('gallery controls move, update indicators and announce position without autoplay', () => {
  const g = fakeGallery(3);
  const controller = enhanceGallery(g.root);
  assert.equal(g.prev.disabled, true);
  assert.equal(g.next.disabled, false);
  g.next.listeners.click();
  assert.equal(controller.index, 1);
  assert.equal(g.track.scrolls.at(-1).left, 300);
  assert.equal(g.dots[1].attrs['aria-current'], 'true');
  assert.equal(g.dots[0].attrs['aria-current'], undefined);
  assert.equal(g.status.textContent, 'Photo 2 of 3');
  g.dots[2].listeners.click();
  assert.equal(g.next.disabled, true);
  g.root.listeners.keydown({ key: 'ArrowLeft', preventDefault() {} });
  assert.equal(controller.index, 1);
  g.track.scrollLeft = 0;
  globalThis.requestAnimationFrame = fn => fn();
  try { g.track.listeners.scroll(); } finally { delete globalThis.requestAnimationFrame; }
  assert.equal(controller.index, 0, 'native swipe keeps indicators truthful');
  assert.equal(g.dots[0].attrs['aria-current'], 'true');
  assert.equal(enhanceGallery(fakeGallery(1).root), null);
  const source = readFileSync(new URL('../product-gallery.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source.replace(/^\s*\/\/.*$/gm, ''), /\bsetInterval\s*\(|\bautoplay\b/i);
});

test('rendered product cards use the accessible gallery and associate quantity errors', () => {
  const productList = { innerHTML: '', children: [], appendChild(child) { this.children.push(child); } };
  const context = vm.createContext({
    document: { getElementById: id => id === 'product-list' ? productList : { innerHTML: '' }, createElement: () => ({ querySelector: () => null }), querySelectorAll: () => [] },
    window: { dispatchEvent() {} }, CustomEvent: class {}, calculateCartTotal: () => ({ items: [], total: 0, discount: 0 }), pickupDateOptions: () => [],
    resolveProductImage: () => 'a.webp', resolveProductImages: product => [{ src: 'a.webp', alt: `${product.name} lead` }, { src: 'b.webp', alt: `${product.name} display` }],
    galleryMarkup, enhanceGallery,
  });
  vm.runInContext(readFileSync(new URL('../ui.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replaceAll('export function', 'function'), context);
  context.renderProducts([{ id: 'beef', name: 'Beef Broth', price: 2000, description: 'x' }], () => {});
  const card = productList.children[0].innerHTML;
  assert.match(card, /aria-roledescription="carousel"/);
  assert.match(card, /class="product-gallery-next"/);
  assert.match(card, /aria-describedby="quantity-error-beef"/);
  assert.match(card, /id="quantity-error-beef" class="field-error" role="alert" hidden/);
  assert.match(card, />Add to cart</);
});
