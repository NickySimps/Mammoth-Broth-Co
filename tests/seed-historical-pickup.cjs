// Snapshot from the pre-retirement checkout using synthetic commerce-fixture data.
// Seed only the in-memory test store; never reopen the retired creation callable.
const snapshot = require('./fixtures/historical-market-order.json');
module.exports = function seedHistoricalPickup(f) {
  const { orderId, order } = structuredClone(snapshot);
  f.records.set(`orders/${orderId}`, order);
  return { orderId, orderName: order.orderName };
};
