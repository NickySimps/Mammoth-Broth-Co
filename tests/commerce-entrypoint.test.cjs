const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { base } = require("./commerce-fixture.cjs");
const { load } = require("./commerce-vm-fixture.cjs");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const stable = (value) =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
const response = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  send(body) {
    this.body = body;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});
test("v1 entrypoint verifies actual Stripe signature over raw bytes before durable confirmation", async () => {
  const f = load();
  const r = await f.handlers.createPaymentIntent(base, {}),
    o = f.records.get(`orders/${r.orderId}`);
  const payload = Buffer.from(
    JSON.stringify({
      id: "evt_signed",
      type: "payment_intent.succeeded",
      data: {
        object: {
          id: o.paymentIntentId,
          status: "succeeded",
          amount: 2500,
          amount_received: 2500,
          currency: "usd",
          metadata: { orderId: r.orderId, binding: o.paymentBinding },
        },
      },
    }),
  );
  const signature = f.signing.webhooks.generateTestHeaderString({
    payload: payload.toString(),
    secret: "whsec_mock",
  });
  const rejected = response();
  await f.handlers.stripeWebhook(
    {
      method: "POST",
      rawBody: Buffer.from("{}"),
      headers: { "stripe-signature": signature },
    },
    rejected,
  );
  assert.equal(rejected.statusCode, 400);
  assert.equal(f.records.get(`orders/${r.orderId}`).status, "awaiting_payment");
  const ok = response();
  await f.handlers.stripeWebhook(
    {
      method: "POST",
      rawBody: payload,
      body: { malicious: "not the raw payload" },
      headers: { "stripe-signature": signature },
    },
    ok,
  );
  assert.equal(ok.statusCode, 200);
  assert.equal(f.records.get(`orders/${r.orderId}`).status, "paid");
  assert.equal(f.constructCalls(), 2);
  assert.deepEqual(
    [...f.handlers.createPaymentIntent.options.secrets],
    ["STRIPE_SECRET"],
  );
  assert.deepEqual(
    [...f.handlers.stripeWebhook.options.secrets],
    ["STRIPE_SECRET", "STRIPE_WEBHOOK_SECRET"],
  );
});
test("provisioned mail secret bindings survive discovery without runtime enable flags", () => {
  const f = load(false);
  for (const name of ["retryOrderEmail", "sendOrderConfirmationEmail", "sendOrderEmailOnUpdate"]) {
    assert.deepEqual([...f.handlers[name].options.secrets], ["GMAIL_PASS"], name);
  }
  assert.deepEqual([...f.handlers.createPreorder.options.secrets], []);
  assert.deepEqual([...f.handlers.createPaymentIntent.options.secrets], []);
});

test("missing payment and mail configuration disables only those boundaries; historical pickup replay still works", async () => {
  const f = load(false);
  await assert.rejects(
    f.handlers.createPaymentIntent(base, {}),
    /configured|disabled/i,
  );
  assert.deepEqual([...f.handlers.createPreorder.options.secrets], []);
  assert.deepEqual([...f.handlers.createPaymentIntent.options.secrets], []);
  await assert.rejects(
    f.handlers.createPreorder({ ...base, paymentMethod: "pickup" }, {}),
    (e) =>
      e.code === "failed-precondition" &&
      /pay-at-pickup is retired/i.test(e.message),
  );
  assert.equal(
    [...f.records.keys()].filter((k) => k.startsWith("orders/")).length,
    0,
  );
  const input = {
    requestId: base.requestId,
    cart: { mushroom: 1 },
    customerName: base.customerName,
    customerEmail: base.customerEmail.toLowerCase(),
    customerUid: null,
    fulfillmentMethod: "market_pickup",
    marketId: base.marketId,
    pickupDate: base.pickupDate,
    specialNotes: "",
    deliveryAddress: null,
    paymentMethod: "pickup",
  };
  const orderId = digest(input.requestId);
  f.records.set(`orders/${orderId}`, {
    ...input,
    fingerprint: digest(stable(input)),
    orderName: `Mammoth-${orderId.slice(0, 8)}`,
    items: [
      {
        productId: "mushroom",
        name: "Mushroom Broth",
        price: 2500,
        quantity: 1,
        itemTotal: 2500,
      },
    ],
    subtotal: 2500,
    discountAmount: 0,
    deliveryFee: 0,
    deliveryDate: null,
    totalAmount: 2500,
    currency: "usd",
    marketName: "Atlantic",
    status: "pending",
    paymentIntentId: null,
    paymentBinding: "d".repeat(64),
    receiptTokenHash: digest(base.receiptToken),
    receiptExpiresAt: Date.parse("2026-11-21T12:00:00Z"),
    receiptRevoked: false,
    createdAt: Date.parse("2026-10-21T12:00:00Z"),
    emailState: "pending",
    emailVersion: 1,
    emailSentVersion: 0,
    emailCustomerSentVersion: 0,
    emailOperationsSentVersion: 0,
  });
  const r = await f.handlers.createPreorder(
    { ...base, paymentMethod: "pickup" },
    {},
  );
  assert.equal(r.orderId, orderId);
  assert.equal(f.records.get(`orders/${r.orderId}`).status, "pending");
  assert.equal(
    r.emailState,
    "pending",
    "replaying a historical order must not claim email delivery",
  );
  await f.handlers.sendOrderConfirmationEmail(
    {},
    { params: { orderId: r.orderId } },
  );
  assert.equal(f.mails.length, 0);
  assert.equal(f.records.get(`orders/${r.orderId}`).emailState, "pending");
});
