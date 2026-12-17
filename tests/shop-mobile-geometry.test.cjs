const { test } = require('node:test');
const assert = require('node:assert/strict');
let chromium; try { ({chromium}=require('playwright')); } catch {}

test('mobile checkout is denser without changing disabled payment guards', {skip:!chromium}, async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.route('**/*', route => ['file:'].includes(new URL(route.request().url()).protocol) ? route.continue() : route.abort());
    await page.goto(require('node:url').pathToFileURL(require('node:path').resolve(__dirname,'../shop.html')).href);
    const css = page.locator('link[href="shop-mobile.css"]');
    const monthlyBaseline = await page.locator('#pickup-type-monthly').isDisabled();
    await css.evaluate(el => el.disabled = true);
    const before = await page.locator('#order-form').evaluate(el => el.getBoundingClientRect().height);
    await css.evaluate(el => el.disabled = false);
    const after = await page.locator('#order-form').evaluate(el => el.getBoundingClientRect().height);
    assert.ok(after < before, `expected compact checkout (${after}px) below baseline (${before}px)`);
    assert.equal(await page.locator('#checkout-button').isDisabled(), true);
    assert.equal(await page.locator('#pickup-type-monthly').isDisabled(), monthlyBaseline, 'mobile CSS must not change the monthly-pickup option state');
    assert.equal(await page.locator('#payment-element').isHidden(), true);
    assert.equal(await page.locator('#market-select').isVisible(), true);
    assert.equal(await page.locator('#pickup-date').isVisible(), true);
    assert.equal(await page.locator('#customer-name').isVisible(), true);
    assert.equal(await page.locator('#customer-email').isVisible(), true);
    console.log(JSON.stringify({ viewport: '390x844', before, after, saved: before - after }));
  } finally { await browser.close(); }
});
