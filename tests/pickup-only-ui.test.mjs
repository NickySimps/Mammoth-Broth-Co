import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as commerce from '../commerce-ui.mjs';
import { createRequire } from 'node:module';
import { validateFulfillment } from '../checkout-rules.mjs';

test('pickup-only validation rejects other fulfillment and unlisted dates', () => {
  for (const method of ['local_delivery', 'special_order']) assert.ok(validateFulfillment({ method, totalJars: 6, notes: 'Previously valid request', deliveryAddress: { street: '1 Main', city: 'Town', state: 'FL', zip: '32202' } }).length);
  const input = { method: 'market_pickup', marketId: 'market', pickupDate: '2026-11-08', allowedPickupDates: ['2026-11-08'] };
  assert.deepEqual(validateFulfillment(input), []);
  assert.ok(validateFulfillment({ ...input, pickupDate: '2026-11-09' }).length);
  assert.ok(validateFulfillment({ ...input, allowedPickupDates: [] }).length);
});

const now = new Date('2026-11-05T17:00:00Z');
const base = { id: 'market', name: 'Listed market', timezone: 'America/New_York', weekday: 0 };

// Opt in with PICKUP_BROWSER_TEST=1 and NODE_PATH pointing to Playwright.
// All network responses are local fixtures, never live callables or providers.
async function browserFixture({ online = false, configured = true, preorder, payment, confirm, javaScriptEnabled = true } = {}) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const context = await browser.newContext({ javaScriptEnabled });
    const page = await context.newPage();
    await page.clock.install({ time: new Date('2026-11-05T16:59:00Z') });
    await page.clock.pauseAt(now);
    const calls = { preorder: [], payment: [], confirms: [], blocked: [], errors: [] };
    const fixtureProducts = [{ id: 'beef', name: 'Fixture Beef', description: 'Fixture', price: 2500 }, { id: 'chicken', name: 'Fixture Chicken', description: 'Fixture', price: 2500 }, { id: 'mushroom', name: 'Fixture Mushroom', description: 'Fixture', price: 4000 }];
    const fixtureMarkets = [base, { ...base, id: 'holiday', name: 'Listed holiday', pickupDates: ['2026-11-25', '2026-12-24'] }, { ...base, id: 'full', name: 'Full fixture', capacity: 1, reservedCount: 1, occurrenceDate: '2026-11-08' }, { ...base, id: 'closed', name: 'Closed fixture', active: false }];
    const allow = new Set(['shop.html', 'app.js', 'ui.js', 'product-gallery.mjs', 'product-images.mjs', 'checkout.js', 'commerce-ui.mjs', 'checkout-rules.mjs', 'schedule-helper.mjs', 'dialog.mjs', 'style.css', 'product-gallery.css', 'fire.css']);
    page.on('pageerror', error => calls.errors.push(error.message));
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      const file = url.pathname.slice(1);
      const fulfillJS = body => route.fulfill({ contentType: 'text/javascript', body });
      if (url.origin === 'https://js.stripe.com') return fulfillJS(`window.Stripe=()=>({elements:()=>({create:()=>({mount(selector){document.querySelector(selector).textContent='Synthetic provider fields';},unmount(){const node=document.querySelector('#payment-element');if(node)node.textContent='';}})}),confirmPayment:async request=>{const response=await fetch('/__fixture/confirm',{method:'POST',body:JSON.stringify({return_url:request.confirmParams.return_url})});return await response.json();}});`);
      if (url.origin !== 'https://pickup.test') { calls.blocked.push(url.href); return route.abort(); }
      if (file === 'stripe-config.mjs') return fulfillJS(`export const STRIPE_PUBLISHABLE_KEY=${JSON.stringify(online ? 'pk_test_fixture' : 'pk_test_YOUR_KEY')};`);
      if (file === 'store.js') return fulfillJS(`
        export const getProducts=async()=>${JSON.stringify(fixtureProducts)};
        export const getMarkets=async()=>${JSON.stringify(fixtureMarkets)};
        export const getPromotionConfig=async()=>({});
        export const isOrderingConfigured=()=>${configured};
        const send=async(path,data)=>{const response=await fetch('/__fixture/'+path,{method:'POST',body:JSON.stringify(data)});if(!response.ok)throw new Error('Synthetic refusal');return {data:await response.json()};};
        export const createPreorder=data=>send('preorder',data);
        export const createPaymentIntent=data=>send('payment',data);
        export const getDeliveryPolicy=async()=>null;
        export const getDeliveryQuote=async()=>{throw new Error('Forbidden fixture path');};
        export const getGuestReceipt=async()=>{throw new Error('Forbidden fixture path');};
        export function calculateCartTotal(cart, products){const count=Object.values(cart).reduce((a,b)=>a+b,0);let discount=0;const items=Object.entries(cart).map(([productId,quantity])=>{const p=products.find(p=>p.id===productId);const price=count>=6&&productId!=='mushroom'?2000:p.price;discount+=(p.price-price)*quantity;return {productId,name:p.name,quantity,price};});const total=items.reduce((n,p)=>n+p.price*p.quantity,0);return {items,total,discount,subtotal:total+discount};}
      `);
      if (file.startsWith('__fixture/')) {
        const kind = file.split('/')[1];
        const request = JSON.parse(route.request().postData());
        if (kind === 'confirm') {
          calls.confirms.push(request);
          if (confirm) return route.fulfill(await confirm(request, calls.confirms.length));
          return route.fulfill({ json: { error: { message: 'Synthetic decline' } } });
        }
        calls[kind].push(request);
        if (kind === 'preorder' && preorder) return route.fulfill(await preorder(request, calls[kind].length));
        if (kind === 'payment' && payment) return route.fulfill(await payment(request, calls[kind].length));
        return route.fulfill({ json: { orderId: 'synthetic-order', orderName: 'Fixture-42', receiptToken: request.receiptToken, totalAmount: 14000, marketName: 'Listed holiday', pickupDate: request.pickupDate, clientSecret: 'synthetic-secret', emailState: 'pending' } });
      }
      if (allow.has(file)) return route.fulfill({ contentType: file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL('../' + file, import.meta.url), 'utf8') });
      calls.blocked.push(url.href); return route.abort();
    });
    await page.goto('https://pickup.test/shop.html');
    if (javaScriptEnabled) await page.locator('#product-list .add-to-cart-btn').first().waitFor();
    return { browser, page, calls, async fill() {
      await page.locator('.quantity-input[data-id="beef"]').fill('3');
      await page.locator('.add-to-cart-btn[data-id="beef"]').click();
      await page.locator('.quantity-input[data-id="chicken"]').fill('2');
      await page.locator('.add-to-cart-btn[data-id="chicken"]').click();
      await page.locator('.add-to-cart-btn[data-id="mushroom"]').click();
      await page.locator('#customer-name').fill('Fixture Customer');
      await page.locator('#customer-email').fill('fixture@example.test');
      await page.locator('#market-select').selectOption('holiday');
    } };
  } catch (error) { await browser.close(); throw error; }
}

async function assertEventually(predicate) {
  const deadline = Date.now() + 5000;
  while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(predicate(), 'Expected fixture request was not observed');
}

const browserOptions = { skip: process.env.PICKUP_BROWSER_TEST !== '1' };
test('offline browser selects listed market/date and prepares prepaid pickup only after server acceptance', browserOptions, async () => {
  let accept;
  const h = await browserFixture({ online: true, payment: request => new Promise(resolve => { accept = () => resolve({ json: { orderId: 'synthetic-order', orderName: 'Fixture-42', receiptToken: request.receiptToken, totalAmount: 14000, marketName: 'Listed holiday', pickupDate: request.pickupDate, clientSecret: 'synthetic-secret', emailState: 'pending' } }); }) });
  try {
    assert.equal(await h.page.locator('#checkout-button').isDisabled(), true);
    assert.equal(await h.page.locator('#clear-cart-button').isDisabled(), true);
    await h.fill();
    assert.equal(await h.page.locator('[name="fulfillment-method"][value="local_delivery"], [name="fulfillment-method"][value="special_order"], #special-order-button, #payment-pickup, #payment-online, #pay-at-pickup-button').count(), 0);
    assert.equal(await h.page.locator('#pickup-type-market').isChecked(), true);
    assert.equal(await h.page.locator('#pickup-type-monthly').isDisabled(), true);
    assert.equal(await h.page.locator('#pickup-date').evaluate(node => node.tagName), 'SELECT');
    assert.deepEqual(await h.page.locator('#pickup-date option').evaluateAll(nodes => nodes.filter(n => n.value).map(n => n.value)), ['2026-11-25']);
    assert.equal(await h.page.locator('#market-select option[value="full"]').isDisabled(), true);
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').disabled);
    await assertEventually(() => Boolean(accept));
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(await h.page.locator('#checkout-button').innerText(), 'Continue to secure payment');
    assert.equal(await h.page.locator('#confirmationModal').evaluate(node => node.classList.contains('show')), false);
    assert.equal(await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt')), null);
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);
    assert.equal(h.calls.confirms.length, 0);
    accept();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').textContent === 'Pay $140.00' && !document.querySelector('#checkout-button').disabled);
    assert.equal(await h.page.locator('#payment-element').isVisible(), true);
    assert.equal(await h.page.locator('#payment-element').innerText(), 'Synthetic provider fields');
    assert.match(await h.page.locator('#payment-message').innerText(), /Fixture-42.*pending.*2026-11-25.*\$140\.00/i);
    assert.equal(await h.page.locator('#confirmationModal').evaluate(node => node.classList.contains('show')), false);
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(h.calls.preorder.length, 0);
    assert.equal(h.calls.confirms.length, 0);
    const request = h.calls.payment[0];
    assert.deepEqual(request.cart, { beef: 3, chicken: 2, mushroom: 1 });
    assert.equal(request.fulfillmentMethod, 'market_pickup');
    assert.equal(request.pickupType, 'market');
    assert.equal(request.marketId, 'holiday');
    assert.equal(request.pickupDate, '2026-11-25');
    assert.match(request.receiptToken, /^[a-f0-9]{64}$/);
    assert.equal('totalAmount' in request, false);
    const guestReceipt = await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt'));
    assert.ok(guestReceipt && guestReceipt.includes('synthetic-order') && guestReceipt.includes(request.receiptToken));
    const storage = await h.page.evaluate(() => JSON.stringify(localStorage));
    assert.equal(storage.includes(request.receiptToken), false);
    assert.ok(h.calls.blocked.every(url => new URL(url).origin !== 'https://js.stripe.com'));
    assert.deepEqual(h.calls.errors, []);
  } finally { accept?.(); await h.browser.close(); }
});

test('server response without an authoritative total cannot prepare prepaid pickup payment', browserOptions, async () => {
  const h = await browserFixture({ online: true, payment: async request => ({ json: { orderId: 'incomplete', receiptToken: request.receiptToken, clientSecret: 'synthetic-secret' } }) });
  try {
    await h.fill();
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#payment-message').textContent.includes('No payment was requested') && !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(h.calls.confirms.length, 0);
    assert.equal(h.calls.preorder.length, 0);
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(await h.page.locator('#checkout-button').innerText(), 'Continue to secure payment');
    assert.equal(await h.page.locator('#orderNumber').innerText(), '');
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('placeholder payment, unconfigured ordering, and empty carts fail closed without pickup fallback', browserOptions, async () => {
  for (const [online, configured, expectedState, expectedNotice] of [
    [false, true, 'available', /not configured/i],
    [false, false, 'unavailable', /temporarily unavailable/i],
    [true, false, 'unavailable', /temporarily unavailable/i]
  ]) {
    const h = await browserFixture({ online, configured });
    try {
      await h.fill();
      await h.page.locator('#pickup-date').selectOption('2026-11-25');
      assert.equal(await h.page.locator('#pay-at-pickup-button, #payment-pickup, #payment-online').count(), 0);
      assert.equal(await h.page.locator('#checkout-button').isDisabled(), true);
      assert.equal(await h.page.locator('#ordering-availability').getAttribute('data-state'), expectedState);
      assert.equal(await h.page.locator('#ordering-availability').isVisible(), !configured);
      assert.equal(await h.page.locator('#online-payment-availability').isVisible(), true);
      await h.page.evaluate(() => { document.querySelector('#order-form').requestSubmit(); });
      assert.match(await h.page.locator('#payment-message').innerText(), expectedNotice);
      assert.equal(h.calls.preorder.length, 0);
      assert.equal(h.calls.payment.length, 0);
      assert.equal(h.calls.confirms.length, 0);
      assert.deepEqual(h.calls.errors, []);
    } finally { await h.browser.close(); }
  }
  const empty = await browserFixture({ online: true, configured: true });
  try {
    await empty.page.locator('#customer-name').fill('Fixture Customer');
    await empty.page.locator('#customer-email').fill('fixture@example.test');
    await empty.page.locator('#market-select').selectOption('holiday');
    await empty.page.locator('#pickup-date').selectOption('2026-11-25');
    assert.match(await empty.page.locator('#cart-summary').innerText(), /empty/i);
    assert.equal(await empty.page.locator('#checkout-button').isDisabled(), true);
    assert.equal(await empty.page.locator('#clear-cart-button').isDisabled(), true);
    await empty.page.evaluate(() => { document.querySelector('#order-form').requestSubmit(); });
    assert.match(await empty.page.locator('#cart-error').innerText(), /at least one jar/i);
    assert.match(await empty.page.locator('#payment-message').innerText(), /at least one jar/i);
    assert.equal(empty.calls.preorder.length, 0);
    assert.equal(empty.calls.payment.length, 0);
    assert.equal(empty.calls.confirms.length, 0);
    await empty.page.locator('.add-to-cart-btn[data-id="beef"]').click();
    assert.equal(await empty.page.locator('#checkout-button').isDisabled(), false);
    assert.equal(await empty.page.locator('#clear-cart-button').isDisabled(), false);
    await empty.page.locator('#clear-cart-button').click();
    assert.match(await empty.page.locator('#cart-summary').innerText(), /empty/i);
    assert.equal(await empty.page.locator('#checkout-button').isDisabled(), true);
    assert.equal(await empty.page.locator('#clear-cart-button').isDisabled(), true);
    assert.deepEqual(empty.calls.errors, []);
  } finally { await empty.browser.close(); }
});

test('payment setup refusal and mismatched proof preserve cart and safe retry capability', browserOptions, async () => {
  const h = await browserFixture({ online: true, payment: async (request, attempt) => attempt === 1 ? { status: 503, json: { error: 'Synthetic refusal' } } : { json: { orderId: 'synthetic-order', orderName: 'Fixture-42', receiptToken: attempt === 2 ? 'ab'.repeat(32) : request.receiptToken, totalAmount: 14000, clientSecret: 'synthetic-secret' } } });
  try {
    await h.fill();
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#payment-message').textContent.includes('No payment was requested') && !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(await h.page.locator('#checkout-button').innerText(), 'Continue to secure payment');
    assert.equal(await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt')), null);
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);

    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#payment-message').textContent.includes('cannot be opened securely') && !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 2);
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(await h.page.locator('#checkout-button').innerText(), 'Continue to secure payment');
    assert.equal(await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt')), null);
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);

    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').textContent === 'Pay $140.00' && !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 3);
    assert.equal(h.calls.confirms.length, 0);
    assert.equal(h.calls.preorder.length, 0);
    assert.deepEqual(h.calls.payment[0], h.calls.payment[1]);
    assert.deepEqual(h.calls.payment[0], h.calls.payment[2]);
    assert.equal(await h.page.locator('#payment-element').isVisible(), true);
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);
    const guestReceipt = await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt'));
    assert.ok(guestReceipt && guestReceipt.includes(h.calls.payment[0].receiptToken) && !guestReceipt.includes('ab'.repeat(32)));
    const storage = await h.page.evaluate(() => JSON.stringify(localStorage));
    assert.equal(storage.includes(h.calls.payment[0].receiptToken), false);
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('unlisted tampered date never reaches the callable', browserOptions, async () => {
  const h = await browserFixture({ online: true });
  try {
    await h.fill();
    await h.page.evaluate(() => { const option = document.createElement('option'); option.value = '2026-12-24'; option.textContent = option.value; document.querySelector('#pickup-date').appendChild(option); document.querySelector('#pickup-date').value = option.value; });
    await h.page.locator('#checkout-button').click();
    assert.match(await h.page.locator('#payment-message').innerText(), /available listed pickup date/i);
    assert.match(await h.page.locator('#pickup-date-error').innerText(), /available listed pickup date/i);
    assert.equal(await h.page.locator('#pickup-date').getAttribute('aria-invalid'), 'true');
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(h.calls.preorder.length, 0);
    assert.equal(h.calls.payment.length, 0);
    assert.equal(h.calls.confirms.length, 0);
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('online pickup requires explicit second payment action, retries decline safely, and preserves private proof', browserOptions, async () => {
  const h = await browserFixture({ online: true });
  try {
    await h.fill();
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').textContent === 'Pay $140.00' && !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(h.calls.confirms.length, 0);
    assert.equal(h.calls.preorder.length, 0);
    assert.equal(h.calls.payment[0].fulfillmentMethod, 'market_pickup');
    assert.equal(h.calls.payment[0].pickupType, 'market');
    assert.equal('totalAmount' in h.calls.payment[0], false);
    assert.equal(await h.page.locator('#payment-element').isVisible(), true);
    assert.match(await h.page.locator('#payment-message').innerText(), /pending.*2026-11-25/);
    const receiptBeforeDecline = await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt'));
    assert.ok(receiptBeforeDecline && receiptBeforeDecline.includes(h.calls.payment[0].receiptToken));
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#payment-message').textContent.includes('could not be completed') && !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.confirms.length, 1);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(h.calls.confirms[0].return_url, 'https://pickup.test/receipt.html#order=synthetic-order');
    assert.equal(JSON.stringify(h.calls.confirms).includes(h.calls.payment[0].receiptToken), false);
    await h.page.locator('#checkout-button').click();
    await assertEventually(() => h.calls.confirms.length === 2);
    await h.page.waitForFunction(() => !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(h.calls.confirms.length, 2);
    assert.equal(JSON.stringify(h.calls.confirms).includes(h.calls.payment[0].receiptToken), false);
    assert.equal(await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt')), receiptBeforeDecline);
    const storage = await h.page.evaluate(() => JSON.stringify(localStorage));
    assert.equal(storage.includes(h.calls.payment[0].receiptToken), false);
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);
    assert.equal(await h.page.locator('#orderNumber').innerText(), '');
    await h.page.locator('#customer-name').fill('Changed fixture name');
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(await h.page.locator('#payment-element').textContent(), '');
    assert.equal(await h.page.locator('#checkout-button').innerText(), 'Continue to secure payment');
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('pickup checkout refuses forged monthly pickup and unsupported fulfillment or payment before creating an order', browserOptions, async () => {
  const h = await browserFixture({ online: true });
  try {
    await h.fill();
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.evaluate(() => { const radio = document.querySelector('#pickup-type-monthly'); radio.disabled = false; radio.checked = true; document.querySelector('#order-form').requestSubmit(); });
    assert.match(await h.page.locator('#payment-message').innerText(), /Monthly pickup is not available/i);
    assert.equal(h.calls.payment.length, 0);
    assert.equal(h.calls.confirms.length, 0);
    h.page.on('dialog', dialog => dialog.dismiss());
    for (const [fulfillmentMethod, paymentMethod] of [['special_order', 'special_order'], ['local_delivery', 'pickup'], ['market_pickup', 'card']]) {
      const result = await h.page.evaluate(async ([fulfillmentMethod, paymentMethod]) => {
        const { checkout } = await import('./checkout.js');
        return checkout({ cart: { beef: 1 }, fulfillmentMethod, paymentMethod });
      }, [fulfillmentMethod, paymentMethod]);
      assert.equal(result, null);
    }
    assert.equal(h.calls.preorder.length, 0);
    assert.equal(h.calls.payment.length, 0);
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('online response after edited customer details cannot mount stale payment fields', browserOptions, async () => {
  let finish;
  const h = await browserFixture({ online: true, payment: request => new Promise(resolve => { finish = () => resolve({ json: { orderId: 'stale', receiptToken: request.receiptToken, totalAmount: 14000, clientSecret: 'synthetic-secret' } }); }) });
  try {
    await h.fill();
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.locator('#checkout-button').click();
    await assertEventually(() => Boolean(finish));
    await h.page.locator('#customer-email').fill('changed@example.test');
    finish();
    await h.page.waitForFunction(() => !document.querySelector('#checkout-button').disabled);
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(await h.page.locator('#payment-element').textContent(), '');
    assert.equal(await h.page.locator('#checkout-button').innerText(), 'Continue to secure payment');
    assert.equal(h.calls.confirms.length, 0);
    assert.equal(await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt')), null);
    assert.deepEqual(h.calls.errors, []);
  } finally { finish?.(); await h.browser.close(); }
});

test('online lost-response retry survives reload with the same persisted request proof', browserOptions, async () => {
  const h = await browserFixture({ online: true, payment: async (request, n) => n === 1 ? { status: 503, json: {} } : { json: { orderId: 'retry', receiptToken: request.receiptToken, totalAmount: 14000, clientSecret: 'synthetic-secret' } } });
  try {
    await h.fill();
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#payment-message').textContent.includes('No payment was requested') && !document.querySelector('#checkout-button').disabled);
    await h.page.reload();
    await h.page.locator('#product-list .add-to-cart-btn').first().waitFor();
    assert.match(await h.page.locator('#cart-summary').innerText(), /Fixture Mushroom/);
    await h.page.locator('#customer-name').fill('Fixture Customer');
    await h.page.locator('#customer-email').fill('fixture@example.test');
    await h.page.locator('#market-select').selectOption('holiday');
    await h.page.locator('#pickup-date').selectOption('2026-11-25');
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').textContent === 'Pay $140.00' && !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 2);
    assert.deepEqual(h.calls.payment[0], h.calls.payment[1]);
    assert.equal(h.calls.confirms.length, 0);
    assert.equal(await h.page.locator('#payment-element').isVisible(), true);
    const guestReceipt = await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt'));
    assert.ok(guestReceipt && guestReceipt.includes('retry') && guestReceipt.includes(h.calls.payment[0].receiptToken));
    const storage = await h.page.evaluate(() => JSON.stringify(localStorage));
    assert.equal(storage.includes(h.calls.payment[0].receiptToken), false);
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('checkout is disabled without JavaScript and pickup controls fit narrow viewports', browserOptions, async () => {
  const noJS = await browserFixture({ javaScriptEnabled: false });
  try {
    assert.equal(await noJS.page.locator('#checkout-button').isDisabled(), true);
    assert.equal(await noJS.page.locator('#pickup-date').isDisabled(), true);
    assert.equal(await noJS.page.locator('#pickup-type-monthly').isDisabled(), true);
    assert.equal(await noJS.page.locator('#pay-at-pickup-button, #payment-online, #payment-pickup').count(), 0);
    assert.match(await noJS.page.locator('#order-section').innerText(), /without JavaScript/i);
    assert.equal(noJS.calls.preorder.length + noJS.calls.payment.length + noJS.calls.confirms.length, 0);
  } finally { await noJS.browser.close(); }
  const h = await browserFixture({ online: true });
  try {
    assert.equal(await h.page.locator('#checkout-button').isDisabled(), true);
    assert.equal(await h.page.locator('#clear-cart-button').isDisabled(), true);
    await h.fill();
    for (const width of [320, 390, 1280]) {
      await h.page.setViewportSize({ width, height: 850 });
      for (const selector of ['#market-select', '#pickup-date', '#customer-name', '#customer-email', '#checkout-button', '#clear-cart-button']) {
        const rect = await h.page.locator(selector).boundingBox();
        assert.ok(rect && rect.width > 0 && rect.x >= 0 && rect.x + rect.width <= width, `${selector} fits ${width}px`);
      }
    }
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('pickup dates use only valid server schedule and occurrence-scoped availability', () => {
  assert.equal(typeof commerce.pickupDateOptions, 'function');
  const dates = market => commerce.pickupDateOptions(market, now);
  assert.deepEqual(dates(base), ['2026-11-08']);
  assert.deepEqual(dates({ ...base, pickupDates: ['2026-12-24', '2026-11-04', '2026-11-25'] }), ['2026-11-25']);
  assert.deepEqual(dates({ ...base, capacity: 10, reservedCount: 2, occurrenceDate: '2026-11-08' }), ['2026-11-08']);
  assert.deepEqual(dates({ ...base, pickupDates: ['2026-11-08', '2026-11-15'], capacity: 10, occurrenceDate: '2026-11-15' }), []);
  for (const invalid of [null, {}, { ...base, active: false }, { ...base, capacity: 1, reservedCount: 1, occurrenceDate: '2026-11-08' }, { ...base, capacity: 2 }, { ...base, reservedCount: -1 }, { ...base, pickupDates: ['2026-02-30', '2026-11-08'] }, { ...base, orderCutoffAt: '2026-11-05T16:00:00Z', occurrenceDate: '2026-11-08' }, { ...base, orderCutoffAt: '2026-11-07T16:00:00', occurrenceDate: '2026-11-08' }]) assert.deepEqual(dates(invalid), []);
});
