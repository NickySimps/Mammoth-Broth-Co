import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shop = readFileSync(new URL('../shop.html', import.meta.url), 'utf8');

test('market pickup has the exact option name and a numbered preorder guide', () => {
  assert.match(shop, /Market pickup: pre-order and pickup/i);
  const guide = shop.match(/<section[^>]*id="pickup-order-steps"[\s\S]*?<\/section>/i)?.[0] ?? '';
  assert.match(guide, /<ol[\s\S]*?<li>[\s\S]*?<\/li>[\s\S]*?<\/ol>/i);
  assert.match(guide, /pre-order/i);
  assert.match(guide, /pay online/i);
  assert.match(guide, /confirmation email/i);
  assert.match(guide, /reminder/i);
  assert.match(guide, /not yet verified|not available/i);
});

test('monthly pickup has an exact disabled option and a numbered guide', () => {
  assert.match(shop, /Monthly pickup: subscribe and save/i);
  assert.match(shop, /<input[^>]*id="pickup-type-monthly"[^>]*disabled/i);
  const guide = shop.match(/<section[^>]*id="monthly-pickup-steps"[\s\S]*?<\/section>/i)?.[0] ?? '';
  assert.match(guide, /<ol[\s\S]*?<li>[\s\S]*?<\/li>[\s\S]*?<\/ol>/i);
});

test('monthly guide truthfully qualifies eligibility, price, and future-only operations', () => {
  const guide = shop.match(/<section[^>]*id="monthly-pickup-steps"[\s\S]*?<\/section>/i)?.[0] ?? '';
  assert.match(guide, /at least 6 beef and\/or chicken/i);
  assert.match(guide, /\$20(?:\.00)? each/i);
  assert.match(guide, /mushroom[^.]*extra[^.]*catalog price/i);
  assert.match(guide, /future|when available|if offered/i);
  assert.match(guide, /email[^.]*not active|not currently operational/i);
  assert.match(guide, /reminder[^.]*not active|not currently operational/i);
  assert.match(guide, /cancel[^.]*not active|not currently operational/i);
  assert.match(guide, /one-time|one time/i);
});
