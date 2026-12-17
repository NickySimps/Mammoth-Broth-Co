import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareCustomerReorder, validPickupDate, monthlyManagementEnabled } from '../customer-orders.mjs';

test('reorder uses authenticated own history, available current products and current prices', () => {
  const order = { customerUid: 'u1', items: [{ productId: 'beef', quantity: 2, price: 100 }] };
  const products = [{ id: 'beef', name: 'Beef', price: 2450, active: true, available: true }];
  assert.deepEqual(prepareCustomerReorder(order, 'u1', products), { cart: { beef: 2 }, items: [{ id: 'beef', name: 'Beef', quantity: 2, price: 2450 }], total: 4900 });
  assert.throws(() => prepareCustomerReorder(order, 'u2', products), /not available/);
  assert.throws(() => prepareCustomerReorder(order, 'u1', [{ ...products[0], available: false }]), /available products/);
});

test('pickup calendar accepts only real future dates and staging management is host-gated', () => {
  assert.equal(validPickupDate('2030-02-29', '2030-01-01'), false);
  assert.equal(validPickupDate('2030-02-28', '2030-01-01'), true);
  assert.equal(validPickupDate('2029-12-31', '2030-01-01'), false);
  assert.equal(monthlyManagementEnabled('localhost'), true);
  assert.equal(monthlyManagementEnabled('mammoth-broth-staging.web.app'), true);
  assert.equal(monthlyManagementEnabled('mammothbroth.com'), false);
});
