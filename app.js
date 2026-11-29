import { getProducts, getMarkets, getPromotionConfig, createPaymentIntent, isOrderingConfigured } from './store.js';
import { createCheckoutRevision, pickupDateOptions, rememberAttemptReceipt, receiptHref, formatMoney } from './commerce-ui.mjs';
import { renderProducts, renderMarkets, updateCartSummary } from './ui.js';
import { FULFILLMENT_METHODS, validateFulfillment } from './checkout-rules.mjs';
import { STRIPE_PUBLISHABLE_KEY } from './stripe-config.mjs';
let products = [];
let markets = [];
let promotion;
let cart = {};
let elements;
let paymentElement;
let submitting = false;
let preparedPayment = null;
let setupPending = null;
let storeLoaded = false;
const checkoutRevision = createCheckoutRevision(() => globalThis.crypto.randomUUID(), { storage: sessionStorage, crypto: globalThis.crypto, scope: 'card' });
const stripe = !/^pk_(test|live)_/.test(STRIPE_PUBLISHABLE_KEY || '') || /YOUR_|PLACEHOLDER/i.test(STRIPE_PUBLISHABLE_KEY) || typeof Stripe !== 'function' ? null : Stripe(STRIPE_PUBLISHABLE_KEY);

function selectedPaymentMethod() {
  return 'online';
}
// Read the checked state, not the editable value attribute; legacy default is market.
function selectedPickupType() {
  return document.getElementById('pickup-type-monthly')?.checked === true ? 'monthly' : 'market';
}
function monthlySelectionIsForged() {
  return document.getElementById('pickup-type-monthly')?.checked === true;
}
function fulfillmentDetails() {
  return { fulfillmentMethod: FULFILLMENT_METHODS.MARKET_PICKUP, pickupType: selectedPickupType(), marketId: document.getElementById('market-select')?.value || '', pickupDate: document.getElementById('pickup-date')?.value || '' };
}
function paymentPayload() {
  return { cart: { ...cart }, customerName: document.getElementById('customer-name').value.trim(), customerEmail: document.getElementById('customer-email').value.trim(), ...fulfillmentDetails() };
}
function currentAttempt(attempt) {
  return !monthlySelectionIsForged() && selectedPaymentMethod() === 'online' && checkoutRevision.isCurrent(attempt) && attempt.signature === JSON.stringify(paymentPayload());
}
function invalidateCheckout() {
  checkoutRevision.invalidate();
  resetPaymentElement();
}
function totalJars() {
  return Object.values(cart).reduce((sum, quantity) => sum + Number(quantity), 0);
}
// Field-scoped validation so each problem is shown next to (and associated with) its control.
const FIELD_ERRORS = Object.freeze({ cart: ['cart-summary', 'cart-error'], 'customer-name': ['customer-name', 'customer-name-error'], 'customer-email': ['customer-email', 'customer-email-error'], 'market-select': ['market-select', 'market-select-error'], 'pickup-date': ['pickup-date', 'pickup-date-error'] });
function fulfillmentErrorField(message) {
  if (/market pickup location/i.test(message)) return 'market-select';
  if (/pickup date/i.test(message)) return 'pickup-date';
  return null;
}
function orderDetailProblems() {
  const details = fulfillmentDetails();
  const market = markets.find(market => market.id === details.marketId);
  const problems = validateFulfillment({ ...details, method: details.fulfillmentMethod, allowedPickupDates: pickupDateOptions(market) }).map(message => ({ field: fulfillmentErrorField(message), message }));
  const customerName = document.getElementById('customer-name')?.value.trim();
  const customerEmail = document.getElementById('customer-email')?.value.trim();
  if (!customerName) problems.unshift({ field: 'customer-name', message: 'Enter your name.' });
  if (!customerEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) problems.unshift({ field: 'customer-email', message: 'Enter a valid email address.' });
  if (!totalJars()) problems.unshift({ field: 'cart', message: 'Add at least one jar to your cart.' });
  if (totalJars() > 12) problems.unshift({ field: 'cart', message: 'Maximum order limit is 12 jars.' });
  if (Object.entries(cart).some(([id, quantity]) => !Number.isInteger(quantity) || quantity < 1 || !products.some(product => product.id === id && product.active !== false && product.available !== false))) problems.unshift({ field: 'cart', message: 'Your cart contains an invalid or unavailable item. Please update it.' });
  return problems;
}
function setFieldError(field, message) {
  const [controlId, errorId] = FIELD_ERRORS[field] || [];
  if (!controlId) return;
  const control = document.getElementById(controlId);
  const error = document.getElementById(errorId);
  if (error) { error.textContent = message || ''; error.hidden = !message; }
  // aria-invalid is only valid on form controls; the cart relies on aria-describedby.
  if (!control || field === 'cart') return;
  if (message) control.setAttribute?.('aria-invalid', 'true');
  else control.removeAttribute?.('aria-invalid');
}
function clearFieldErrors() { for (const field of Object.keys(FIELD_ERRORS)) setFieldError(field, ''); }
function showFieldErrors(problems) {
  clearFieldErrors();
  const seen = new Set();
  for (const { field, message } of problems) {
    if (!field || seen.has(field)) continue;
    seen.add(field);
    setFieldError(field, message);
  }
  const first = problems.find(problem => problem.field && problem.field !== 'cart')?.field;
  if (first && !problems.some(problem => problem.field === 'cart')) document.getElementById(FIELD_ERRORS[first][0])?.focus?.();
}
// Validate, associate each error with its field, and summarise in the live message region.
function validateOrderDetails() {
  const problems = orderDetailProblems();
  showFieldErrors(problems);
  return problems.map(problem => problem.message);
}
function orderingAvailable() {
  return storeLoaded && isOrderingConfigured();
}
function setStatus(message) {
  const status = document.getElementById('checkout-status');
  if (status) status.textContent = message || '';
}
function setLoading(isLoading, statusMessage) {
  submitting = isLoading;
  const configured = orderingAvailable();
  const form = document.getElementById('order-form');
  if (isLoading) form?.setAttribute?.('aria-busy', 'true');
  else form?.removeAttribute?.('aria-busy');
  if (statusMessage !== undefined) setStatus(statusMessage);
  const online = selectedPaymentMethod() === 'online';
  const onlineButton = document.getElementById('checkout-button');
  const hasCart = totalJars() > 0;
  onlineButton.disabled = isLoading || !stripe || !configured || !online || !hasCart;
  onlineButton.hidden = !online;
  if (!configured) onlineButton.setAttribute('aria-describedby', 'ordering-availability');
  else if (!stripe) onlineButton.setAttribute('aria-describedby', 'online-payment-availability');
  else onlineButton.removeAttribute('aria-describedby');
  const monthlyInput = document.getElementById('pickup-type-monthly');
  if (monthlyInput) monthlyInput.disabled = true;
  document.getElementById('clear-cart-button').disabled = isLoading || !hasCart;
}
function canSubmitOrder() {
  if (orderingAvailable()) return true;
  showMessage('Online ordering is temporarily unavailable. Your cart is saved; contact us to arrange an order.', 15000);
  return false;
}
function showMessage(message, timeout = 7000) {
  const messageContainer = document.getElementById('payment-message');
  messageContainer.classList.remove('hidden');
  messageContainer.textContent = message;
  window.clearTimeout(showMessage.timeout);
  showMessage.timeout = window.setTimeout(() => { messageContainer.classList.add('hidden'); messageContainer.textContent = ''; }, timeout);
}
function clearMessage() {
  const messageContainer = document.getElementById('payment-message');
  window.clearTimeout(showMessage.timeout);
  messageContainer.classList.add('hidden');
  messageContainer.textContent = '';
}
const ORDERING_UNAVAILABLE_HTML = 'Online ordering is temporarily unavailable while secure checkout and pickup settings are completed. No online payments are being accepted and no order can be placed here. You can browse the catalog and plan your cart; <a href="./contact.html#main-content">contact us to arrange an order</a>.';
const STORE_UNAVAILABLE_HTML = 'We could not load current products and markets, so ordering is unavailable right now. No order has been placed and no payment has been taken. Please reload later or <a href="./contact.html#main-content">contact us to arrange an order</a>.';
// Availability is only announced after the check completes; unknown or failed checks stay closed.
function syncAvailabilityNotice() {
  const notice = document.getElementById('ordering-availability');
  const available = orderingAvailable();
  notice.hidden = available;
  notice.setAttribute?.('data-state', available ? 'available' : storeLoaded ? 'unavailable' : 'error');
  if (!available) notice.innerHTML = storeLoaded ? ORDERING_UNAVAILABLE_HTML : STORE_UNAVAILABLE_HTML;
}
function resetPaymentElement() {
  if (paymentElement) paymentElement.unmount();
  paymentElement = null;
  elements = null;
  preparedPayment = null;
  document.getElementById('payment-element').hidden = true;
  document.getElementById('checkout-button').textContent = 'Continue to secure payment';
}
function syncFulfillmentUI() {
  syncAvailabilityNotice();
  document.getElementById('pickup-reservation-help').hidden = !orderingAvailable();
  document.getElementById('online-payment-availability').hidden = Boolean(stripe && orderingAvailable());
  invalidateCheckout();
  setLoading(submitting);
}
function updatePickupDate() {
  const select = document.getElementById('pickup-date');
  const market = markets.find(market => market.id === document.getElementById('market-select').value);
  select.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = 'Select a listed pickup date…';
  select.appendChild(placeholder);
  for (const date of pickupDateOptions(market)) {
    const option = document.createElement('option');
    option.value = date;
    option.textContent = date;
    select.appendChild(option);
  }
  select.disabled = select.options.length < 2;
  setFieldError('pickup-date', '');
  if (market && select.disabled) { setFieldError('pickup-date', 'This market has no available pickup date. Choose another listed market or contact us.'); showMessage('This market has no available pickup date. Choose another listed market or contact us.'); }
}
async function preparePaymentElement() {
  if (monthlySelectionIsForged()) { showMessage('Monthly pickup is not available. No order was created.'); return false; }
  if (!stripe || selectedPaymentMethod() !== 'online' || !canSubmitOrder()) return false;
  if (elements) return Boolean(preparedPayment && currentAttempt(preparedPayment.attempt));
  if (setupPending) return false;
  const errors = validateOrderDetails();
  if (errors.length) { showMessage(errors.join(' ')); return false; }
  let attempt;
  try { attempt = checkoutRevision.begin(paymentPayload()); }
  catch { showMessage('Pending order capability is unavailable. Contact us before creating another order.', 20000); return false; }
  setupPending = attempt;
  try {
    const { data: result } = await createPaymentIntent({ ...paymentPayload(), requestId: attempt.requestId, receiptToken: attempt.receiptToken });
    if (!currentAttempt(attempt)) return false;
    if (!result?.clientSecret || !Number.isSafeInteger(result.totalAmount) || result.totalAmount < 1) throw new Error('Incomplete payment setup');
    const receipt = rememberAttemptReceipt(result, attempt, sessionStorage);
    if (!receipt) { showMessage(`Pending order ${result.orderName || result.orderId} cannot be opened securely. Do not retry with a new order. Contact us with this reference before payment.`, 20000); return false; }
    elements = stripe.elements({ clientSecret: result.clientSecret });
    paymentElement = elements.create('payment');
    paymentElement.mount('#payment-element');
    preparedPayment = { attempt, receipt, totalAmount: result.totalAmount };
    document.getElementById('payment-element').hidden = false;
    document.getElementById('checkout-button').textContent = `Pay ${formatMoney(result.totalAmount)}`;
    showMessage(`Order ${result.orderName || result.orderId} is pending for ${fulfillmentDetails().pickupDate}. Review ${formatMoney(result.totalAmount)}, enter payment details securely, then click Pay to submit. Pickup is not confirmed as paid until the server verifies payment.`, 15000);
    return true;
  } catch {
    if (currentAttempt(attempt)) showMessage('Secure ordering is unavailable or could not be verified. Retry unchanged details or contact us. No payment was requested.');
    return false;
  } finally { if (setupPending === attempt) setupPending = null; }
}
async function handleOrderSubmit(event) {
  event.preventDefault();
  if (monthlySelectionIsForged()) { showMessage('Monthly pickup is not available. No order was created.'); return; }
  if (submitting || !canSubmitOrder()) return;
  const errors = validateOrderDetails();
  if (errors.length) { showMessage(errors.join(' ')); return; }
  if (!stripe) { showMessage('Secure online checkout is not configured. No order or payment was submitted.'); return; }
  if (!elements || !preparedPayment || !currentAttempt(preparedPayment.attempt)) {
    resetPaymentElement();
    setLoading(true, 'Preparing secure payment fields… Nothing is charged until you review the total and click Pay.');
    let ready = false;
    try { ready = await preparePaymentElement(); } finally { setLoading(false, ready ? 'Secure payment fields are ready. Review the total, then click Pay.' : ''); }
    // Mounting fields never authorizes a charge.
    return;
  }
  const payment = preparedPayment;
  const confirmingElements = elements;
  setLoading(true, 'Submitting your payment securely… Do not close this page.');
  try {
    const href = new URL(receiptHref(payment.receipt), window.location.origin).href;
    const { error } = await stripe.confirmPayment({ elements: confirmingElements, confirmParams: { return_url: new URL(`./receipt.html#${new URLSearchParams({ order: payment.receipt.orderId })}`, window.location.origin).href }, redirect: 'if_required' });
    if (!currentAttempt(payment.attempt)) return;
    if (error) { showMessage('Payment could not be completed. Check your payment details or open your private receipt before trying again.'); return; }
    // Only the server webhook establishes paid status; retain the cart meanwhile.
    window.location.href = href;
  } catch {
    if (currentAttempt(payment.attempt)) showMessage('Payment status could not be checked. Open your private receipt or contact us before trying another payment.');
  } finally { setLoading(false, ''); }
}
function updateCartUI() {
  invalidateCheckout();
  try { localStorage.setItem('mammothCart', JSON.stringify(cart)); } catch { console.warn('Cart could not be cached on this device.'); }
  updateCartSummary(cart, products, updateCart, promotion);
  setLoading(submitting);
}
function setQuantityError(productId, message) {
  const error = document.getElementById(`quantity-error-${productId}`);
  if (!error) return;
  error.textContent = message || '';
  error.hidden = !message;
}
// A successful cart change makes earlier cart-limit and quantity errors stale.
function clearCartErrors(productId) {
  setQuantityError(productId, '');
  setFieldError('cart', '');
  const message = document.getElementById('payment-message');
  if (/jar|quantity|cart/i.test(message?.textContent || '')) clearMessage();
}
function handleAddToCart(productId, quantity) {
  if (!Number.isInteger(quantity) || quantity < 1) { setQuantityError(productId, 'Enter a whole number of jars, 1 or more.'); showMessage('Choose a positive whole number of jars.'); return; }
  if (totalJars() + quantity > 12) {
    const remaining = Math.max(0, 12 - totalJars());
    const message = remaining ? `Maximum order limit is 12 jars. You can add up to ${remaining} more.` : 'Maximum order limit is 12 jars. Your cart is full.';
    setQuantityError(productId, message);
    showMessage(`${message} Reduce your quantity and try again.`, 10000);
    return;
  }
  cart[productId] = (cart[productId] || 0) + quantity;
  clearCartErrors(productId);
  updateCartUI();
}
function updateCart(productId, change) {
  if (change > 0 && totalJars() + change > 12) { setFieldError('cart', 'Maximum order limit is 12 jars.'); showMessage('Maximum order limit is 12 jars. Reduce your quantity and try again.', 10000); return; }
  cart[productId] = (cart[productId] || 0) + change;
  if (cart[productId] <= 0) delete cart[productId];
  clearCartErrors(productId);
  updateCartUI();
}
function handleClearCart() { cart = {}; clearCartErrors(''); updateCartUI(); }

document.addEventListener('DOMContentLoaded', async () => {
  try {
    [products, markets, promotion] = await Promise.all([getProducts(), getMarkets(), getPromotionConfig()]);
    try {
      const savedCart = JSON.parse(localStorage.getItem('mammothCart') || '{}');
      if (savedCart && typeof savedCart === 'object' && !Array.isArray(savedCart)) {
        for (const [id, quantity] of Object.entries(savedCart)) {
          const product = products.find(product => product.id === id) || products.find(product => product.id === `prod_${id}`);
          if (product && product.active !== false && product.available !== false && Number.isInteger(quantity) && quantity > 0) cart[product.id] = (cart[product.id] || 0) + quantity;
        }
      }
    } catch { cart = {}; showMessage('Your saved cart could not be restored. Please add your broth again.'); }
    storeLoaded = true;
    renderProducts(products, handleAddToCart);
    renderMarkets(markets);
    document.getElementById('market-select').addEventListener('change', updatePickupDate);
    updatePickupDate();
    updateCartUI();
    // Hash navigation can run before the async catalog render; realign once the cart is ready.
    if (typeof location !== 'undefined' && location.hash === '#order-section') requestAnimationFrame(() => document.getElementById('order-section').scrollIntoView());
  } catch { storeLoaded = false; console.error('Error initializing storefront.'); showMessage('Could not load store data. Please try again later.'); }
  document.getElementById('order-form').addEventListener('submit', handleOrderSubmit);
  document.getElementById('clear-cart-button').addEventListener('click', handleClearCart);
  const invalidateForm = event => {
    if (document.getElementById('payment-element').contains(event?.target)) return;
    // Editing a field makes its previous error stale.
    const field = Object.keys(FIELD_ERRORS).find(key => FIELD_ERRORS[key][0] === event?.target?.id) || null;
    if (field) setFieldError(field, '');
    invalidateCheckout();
  };
  document.getElementById('order-form').addEventListener('input', invalidateForm);
  document.getElementById('order-form').addEventListener('change', invalidateForm);
  syncFulfillmentUI();
});
