'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateMonthlyPickupTerms: validate } = require('../server/monthly-pickup-terms.cjs');

const termsInput = cart => ({ currency: 'usd', cart, catalog: {
  prod_beef: { name: 'Beef Broth', priceCents: 2500 },
  prod_chicken: { name: 'Chicken Broth', priceCents: 2300 },
  mushroom: { name: 'Mushroom Broth', priceCents: 4100 },
} });

test('accepts any mixed beef/chicken selection totaling six and prices qualifying jars at 2000 cents', () => {
  const result = validate(termsInput({ prod_beef: 2, prod_chicken: 4 }));
  assert.deepEqual(result.lines.map(x => [x.productId, x.quantity, x.unitAmountCents]), [['prod_beef', 2, 2000], ['prod_chicken', 4, 2000]]);
  assert.equal(result.amountCents, 12000);
  assert.equal(result.currency, 'usd');
});

test('mushrooms do not qualify toward six; fewer than six eligible jars are rejected', () => {
  assert.throws(() => validate(termsInput({ prod_beef: 5, mushroom: 1 })), { code: 'invalid-argument' });
});

test('mushroom-only selection is rejected because it has no eligible jars', () => {
  assert.throws(() => validate(termsInput({ mushroom: 6 })), { code: 'invalid-argument' });
});

test('rejects fewer than six beef/chicken jars even when mushrooms bring the cart to six', () => {
  for (const cart of [{ prod_beef: 5, mushroom: 1 }, { prod_chicken: 2, mushroom: 4 }]) {
    assert.throws(() => validate(termsInput(cart)), { code: 'invalid-argument' });
  }
});

test('rejects combined order quantities above twelve while accepting exactly twelve', () => {
  assert.equal(validate(termsInput({ prod_beef: 6, mushroom: 6 })).eligibleJarCount, 6);
  assert.throws(() => validate(termsInput({ prod_beef: 6, mushroom: 7 })), { code: 'invalid-argument' });
});

test('prices beef/chicken at 2000 cents after six eligible jars even when mushroom jars are also present', () => {
  const result = validate(termsInput({ prod_beef: 3, prod_chicken: 3, mushroom: 2 }));
  assert.equal(result.eligibleJarCount, 6);
  assert.deepEqual(result.lines.map(x => [x.productId, x.unitAmountCents]), [['mushroom', 4100], ['prod_beef', 2000], ['prod_chicken', 2000]]);
  assert.equal(result.amountCents, 20200);
});

test('five eligible jars plus mushrooms remain below eligibility minimum and are rejected', () => {
  assert.throws(() => validate(termsInput({ prod_chicken: 5, mushroom: 7 })), { code: 'invalid-argument' });
});

test('uses only fixed canonical catalog IDs and rejects unknown properties and currency', () => {
  for (const input of [
    { ...termsInput({ prod_beef: 6 }), currency: 'eur' },
    { ...termsInput({ beef: 6 }) },
    { ...termsInput({ prod_mushroom: 6 }) },
    { ...termsInput({ prod_beef: 6 }), unexpected: true },
  ]) assert.throws(() => validate(input), { code: 'invalid-argument' });
});

test('rejects missing or non-whole, unsafe, and out-of-range quantities', () => {
  for (const cart of [{}, { prod_beef: 0 }, { prod_beef: -1 }, { prod_beef: 1.5 },
    { prod_beef: '6' }, { prod_beef: Number.MAX_SAFE_INTEGER + 1 }, { prod_beef: 13 }]) {
    assert.throws(() => validate(termsInput(cart)), { code: 'invalid-argument' });
  }
});

test('rejects malformed prices rather than rounding or inferring cents', () => {
  for (const priceCents of [undefined, 19.99, 0, -1, '2000', Number.MAX_SAFE_INTEGER + 1]) {
    const input = termsInput({ prod_beef: 6 });
    input.catalog.prod_beef.priceCents = priceCents;
    assert.throws(() => validate(input), { code: 'invalid-argument' });
  }
});

test('rejects cent arithmetic that exceeds safe integer precision', () => {
  const input = termsInput({ mushroom: 12 });
  input.catalog.mushroom.priceCents = Number.MAX_SAFE_INTEGER;
  assert.throws(() => validate(input), { code: 'invalid-argument' });
});

test('returns deeply immutable detached validated terms', () => {
  const input = termsInput({ prod_beef: 6 });
  const result = validate(input);
  input.catalog.prod_beef.name = 'Mutated';
  input.cart.prod_beef = 9;
  assert.equal(result.lines[0].name, 'Beef Broth');
  assert.equal(result.lines[0].quantity, 6);
  assert.equal(Object.isFrozen(result), true);
  assert.equal(Object.isFrozen(result.lines), true);
  assert.equal(Object.isFrozen(result.lines[0]), true);
  assert.throws(() => { result.lines[0].unitAmountCents = 99; }, TypeError);
});
