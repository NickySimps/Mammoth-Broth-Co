'use strict';
const CURRENCY = 'usd';
const SUBSCRIPTION_UNIT_CENTS = 2000;
const CATALOG_IDS = Object.freeze(['prod_beef', 'prod_chicken', 'mushroom']);
const DISCOUNT_ELIGIBLE_IDS = Object.freeze(['prod_beef', 'prod_chicken']);
const MINIMUM_ELIGIBLE_JARS = 6;

function invalid(message) { const error = new TypeError(message); error.code = 'invalid-argument'; throw error; }
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/**
 * Pure monthly pickup terms builder. Input is { currency, cart, catalog } where
 * catalog is a fixed allowlisted ID -> {name, priceCents} mapping. Catalog prices
 * are trusted caller-supplied server catalog snapshots; this function does not
 * load/authenticate a catalog or establish customer/provider authority.
 */
function validateMonthlyPickupTerms(input) {
  if (!object(input) || Object.keys(input).some(key => !['currency', 'cart', 'catalog'].includes(key))) invalid('Unsupported terms input.');
  if (input.currency !== CURRENCY) invalid('Unsupported currency.');
  if (!object(input.cart) || Object.keys(input.cart).length === 0 || !object(input.catalog)) invalid('Cart and catalog are required.');
  const ids = Object.keys(input.cart);
  if (ids.some(id => !CATALOG_IDS.includes(id))) invalid('Unsupported catalog product.');
  const entries = ids.sort().map(productId => {
    const quantity = input.cart[productId];
    const product = input.catalog[productId];
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 12) invalid('Quantity must be a whole number from 1 through 12.');
    if (!object(product) || Object.keys(product).some(key => !['name', 'priceCents'].includes(key)) || typeof product.name !== 'string' || !product.name.trim() || product.name !== product.name.trim() || !Number.isSafeInteger(product.priceCents) || product.priceCents < 1) invalid('Invalid catalog product.');
    return { productId, name: product.name, quantity, catalogUnitAmountCents: product.priceCents };
  });
  const totalJarCount = entries.reduce((sum, line) => sum + line.quantity, 0);
  if (totalJarCount > 12) invalid('A monthly pickup order may contain no more than 12 jars.');
  const eligibleJarCount = entries.reduce((sum, line) => sum + (DISCOUNT_ELIGIBLE_IDS.includes(line.productId) ? line.quantity : 0), 0);
  if (eligibleJarCount < MINIMUM_ELIGIBLE_JARS) invalid('At least six beef or chicken jars are required.');
  const discountApplied = true;
  const lines = entries.map(line => ({
    productId: line.productId,
    name: line.name,
    quantity: line.quantity,
    unitAmountCents: discountApplied && DISCOUNT_ELIGIBLE_IDS.includes(line.productId)
      ? SUBSCRIPTION_UNIT_CENTS : line.catalogUnitAmountCents,
  }));
  const amountCents = lines.reduce((sum, line) => {
    const lineAmount = line.quantity * line.unitAmountCents;
    if (!Number.isSafeInteger(lineAmount) || !Number.isSafeInteger(sum + lineAmount)) invalid('Invalid total amount.');
    return sum + lineAmount;
  }, 0);
  if (amountCents < 1) invalid('Invalid total amount.');
  return deepFreeze({ kind: 'monthly_pickup', cadence: 'month', intervalCount: 1, currency: CURRENCY,
    minimumEligibleJars: MINIMUM_ELIGIBLE_JARS, eligibleJarCount, discountApplied, lines, amountCents });
}

module.exports = { validateMonthlyPickupTerms, CATALOG_IDS, DISCOUNT_ELIGIBLE_IDS, MINIMUM_ELIGIBLE_JARS, SUBSCRIPTION_UNIT_CENTS };
