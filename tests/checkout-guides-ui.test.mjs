import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shop = readFileSync(new URL('../shop.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');

test('shop guides market pickup as preorder and does not offer pay at pickup', () => {
  assert.match(shop, /pre.?order/i);
  assert.match(shop, /market pickup/i);
  assert.doesNotMatch(shop, /pay at pickup|payment due at pickup/i);
  assert.doesNotMatch(shop, /id="pay-at-pickup-button"/);
});

test('monthly subscription is unavailable and explicitly distinguishes one-time orders', () => {
  assert.match(shop, /monthly pickup subscription/i);
  assert.match(shop, /not yet available/i);
  assert.match(shop, /at least 6 beef and\/or chicken jars per month/i);
  assert.match(shop, /mushroom broth is excluded from the minimum/i);
  assert.match(shop, /would renew monthly/i);
  assert.match(shop, /cancel|change/i);
  assert.match(shop, /confirmation email/i);
  assert.match(shop, /reminder/i);
  assert.match(shop, /not currently operational|not yet operational/i);
  assert.match(shop, /id="pickup-type-monthly"[^>]*disabled/);
});

test('forged monthly selection is refused before creating an order', () => {
  assert.match(app, /function monthlySelectionIsForged/);
  assert.match(app, /if \(monthlySelectionIsForged\(\)\)[\s\S]*?return false/);
  assert.match(app, /if \(monthlySelectionIsForged\(\)\)[\s\S]*?return;/);
  assert.match(app, /currentAttempt[\s\S]*?monthlySelectionIsForged/);
});

test('online checkout stays fail-closed until secure checkout is configured', () => {
  assert.match(shop, /id="checkout-button"[^>]*disabled/);
  assert.doesNotMatch(shop, /payment-online|payment-pickup/);
  assert.match(app, /!configured/);
});