import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

// Opt in with PICKUP_BROWSER_TEST=1 and NODE_PATH pointing to Playwright.
// Every callable and Stripe response is intercepted locally; no live services.
async function fixture() {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.clock.install({ time: new Date('2026-11-25T17:00:00Z') });
  await page.clock.pauseAt(new Date('2026-11-25T17:00:00Z'));
  const calls = { payment: [], confirms: [], blocked: [], errors: [] };
  let releaseSetup;
  const products = [{ id: 'beef', name: 'Fixture Beef', description: 'Fixture', price: 2500 }];
  const allow = new Set(['shop.html', 'app.js', 'ui.js', 'product-gallery.mjs', 'product-images.mjs', 'checkout.js', 'commerce-ui.mjs', 'checkout-rules.mjs', 'schedule-helper.mjs', 'dialog.mjs', 'style.css', 'product-gallery.css', 'fire.css']);
  page.on('pageerror', e => calls.errors.push(e.message));
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const file = url.pathname.slice(1);
    const js = body => route.fulfill({ contentType: 'text/javascript', body });
    if (url.origin === 'https://js.stripe.com') return js(`window.Stripe=()=>({elements:()=>({create:()=>({mount(selector){document.querySelector(selector).textContent='Synthetic card fields';},unmount(){document.querySelector('#payment-element').textContent='';}})}),confirmPayment:async()=>{const r=await fetch('/__fixture/confirm',{method:'POST'});return await r.json();}});`);
    if (url.origin !== 'https://grant.test') { calls.blocked.push(url.href); return route.abort(); }
    if (file === 'stripe-config.mjs') return js(`export const STRIPE_PUBLISHABLE_KEY='pk_test_fixture';`);
    if (file === 'store.js') return js(`export const getProducts=async()=>${JSON.stringify(products)};export const getMarkets=async()=>[{id:'market',name:'Fixture Market',timezone:'America/New_York',weekday:0,pickupDates:['2026-11-29']}];export const getPromotionConfig=async()=>({});export const isOrderingConfigured=()=>true;export const createPaymentIntent=async data=>{const r=await fetch('/__fixture/payment',{method:'POST',body:JSON.stringify(data)});if(!r.ok)throw Error('fixture failure');return {data:await r.json()};};export const createPreorder=async()=>{throw Error('unexpected preorder');};export const calculateCartTotal=(cart,ps)=>({items:[],total:2500,discount:0,subtotal:2500});`);
    if (file === '__fixture/payment') {
      calls.payment.push(JSON.parse(route.request().postData()));
      const result = await new Promise(resolve => { releaseSetup = () => resolve({ json: { orderId:'fixture-order',orderName:'Fixture-1',receiptToken:calls.payment.at(-1).receiptToken,totalAmount:2500,clientSecret:'synthetic-secret' } }); });
      return route.fulfill(result);
    }
    if (file === '__fixture/confirm') { calls.confirms.push(true); return route.fulfill({ json: calls.confirms.length === 1 ? { error: { message: 'Synthetic decline' } } : {} }); }
    if (allow.has(file)) return route.fulfill({ contentType: file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript', body: await readFile(new URL('../' + file, import.meta.url), 'utf8') });
    calls.blocked.push(url.href); return route.abort();
  });
  await page.goto('https://grant.test/shop.html');
  await page.locator('#product-list .add-to-cart-btn').first().waitFor();
  await page.locator('.quantity-input[data-id="beef"]').fill('1');
  await page.locator('.add-to-cart-btn[data-id="beef"]').click();
  await page.locator('#customer-name').fill('Fixture Customer');
  await page.locator('#customer-email').fill('fixture@example.test');
  await page.locator('#market-select').selectOption('market');
  await page.locator('#pickup-date').selectOption('2026-11-29');
  return { browser, page, calls, release: () => releaseSetup?.() };
  } catch (error) { await browser.close(); throw error; }
}
const options = { skip: process.env.PICKUP_BROWSER_TEST !== '1' };
async function assertEventually(predicate) {
  const deadline = Date.now() + 5000;
  while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(predicate(), 'Expected fixture request was not observed');
}

test('disabled monthly radio forced checked before submit causes no payment, confirmation, or mutation', options, async () => {
  const h = await fixture();
  try {
    const before = await h.page.evaluate(() => ({ cart: localStorage.getItem('mammothCart'), receipt: sessionStorage.getItem('mammothGuestReceipt'), paymentText: document.querySelector('#payment-element').textContent }));
    await h.page.evaluate(() => { const radio=document.querySelector('#pickup-type-monthly'); radio.disabled=false; radio.checked=true; document.querySelector('#order-form').requestSubmit(); });
    await h.page.waitForTimeout(50);
    assert.equal(h.calls.payment.length, 0);
    assert.equal(h.calls.confirms.length, 0);
    assert.deepEqual(await h.page.evaluate(() => ({ cart: localStorage.getItem('mammothCart'), receipt: sessionStorage.getItem('mammothGuestReceipt'), paymentText: document.querySelector('#payment-element').textContent })), before);
    assert.match(await h.page.locator('#payment-message').innerText(), /Monthly pickup is not available/);
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});

test('monthly selection while payment setup is pending prevents stale payment fields mounting', options, async () => {
  const h = await fixture();
  try {
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').disabled);
    await h.page.evaluate(() => { const radio=document.querySelector('#pickup-type-monthly'); radio.disabled=false; radio.checked=true; radio.dispatchEvent(new Event('change',{bubbles:true})); });
    h.release();
    await h.page.waitForFunction(() => !document.querySelector('#checkout-button').disabled);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(h.calls.confirms.length, 0);
    assert.equal(await h.page.locator('#payment-element').isVisible(), false);
    assert.equal(await h.page.locator('#payment-element').innerText(), '');
    assert.equal(await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt')), null);
    assert.deepEqual(h.calls.errors, []);
  } finally { h.release(); await h.browser.close(); }
});

test('synthetic decline can be retried successfully on the same pending order', options, async () => {
  const h = await fixture();
  try {
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').disabled);
    await assertEventually(() => h.calls.payment.length === 1);
    h.release();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').textContent.startsWith('Pay '));
    const setupRequest = h.calls.payment[0];
    const receiptCapability = await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt'));
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#payment-message').textContent.includes('could not be completed'));
    assert.equal(h.calls.confirms.length, 1);
    assert.equal(h.calls.payment.length, 1);
    assert.equal(await h.page.locator('#payment-element').innerText(), 'Synthetic card fields');
    assert.equal(await h.page.locator('#checkout-button').isDisabled(), false);

    await h.page.locator('#checkout-button').click();
    await assertEventually(() => h.calls.confirms.length === 2);
    assert.equal(h.calls.confirms.length, 2);
    assert.equal(h.calls.payment.length, 1, 'retry must reuse the original pending order instead of creating another');
    assert.equal(h.calls.payment[0].requestId, setupRequest.requestId);
    assert.equal(h.calls.payment[0].receiptToken, setupRequest.receiptToken);
    assert.equal(await h.page.evaluate(() => sessionStorage.getItem('mammothGuestReceipt')), receiptCapability);
    assert.deepEqual(h.calls.errors, []);
    assert.ok(h.calls.blocked.every(url => new URL(url).origin !== 'https://js.stripe.com'), 'only nonessential assets may be blocked; Stripe is locally intercepted');
  } finally { h.release(); await h.browser.close(); }
});

test('valid card flow mounts synthetic fields and reaches only synthetic confirmation', options, async () => {
  const h = await fixture();
  try {
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').disabled);
    await assertEventually(() => h.calls.payment.length === 1);
    h.release();
    await h.page.waitForFunction(() => document.querySelector('#checkout-button').textContent.startsWith('Pay '));
    assert.equal(await h.page.locator('#payment-element').isVisible(), true);
    assert.equal(await h.page.locator('#payment-element').innerText(), 'Synthetic card fields');
    assert.equal(h.calls.payment.length, 1);
    await h.page.locator('#checkout-button').click();
    await h.page.waitForFunction(() => document.querySelector('#payment-message').textContent.includes('could not be completed'));
    assert.equal(h.calls.confirms.length, 1);
    assert.deepEqual(h.calls.errors, []);
  } finally { await h.browser.close(); }
});
