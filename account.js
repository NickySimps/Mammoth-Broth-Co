let accountUser = null, privateOrders = new Map();
import { getCurrentUser, signInEmail, signInProvider, logout, watchUser, getUserOrders, requestPasswordReset } from './auth.js?v=4';
import { getProducts } from './store.js';
import { prepareCustomerReorder, pickupCalendar, eligiblePickup, monthlyManagementEnabled } from './customer-orders.mjs';
const authCard = document.getElementById('auth-card');
const ordersCard = document.getElementById('orders-card');
const message = document.getElementById('auth-message');
const form = document.getElementById('email-auth-form');
let orderSession = 0;
const money = cents => `$${(Number(cents || 0) / 100).toFixed(2)}`;
const setMessage = text => { message.textContent = text; };

const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
const orderStatus = status => ({ pending: 'Reserved', awaiting_approval: 'Awaiting approval', awaiting_payment: 'Awaiting payment', payment_processing: 'Payment processing', paid: 'Payment received', paid_requires_review: 'Payment received — owner review required', confirmed: 'Confirmed', ready_for_pickup: 'Ready for pickup', completed: 'Completed', declined: 'Declined', cancelled: 'Cancelled', refunded: 'Refunded' }[status] || 'Status unavailable');
const isSpecial = order => order.fulfillmentMethod === 'special_order' || order.paymentMethod === 'special_order';
const paymentStatus = order => {
  if (order.status === 'paid_requires_review') return 'Payment received. Do not pay again.';
  if (order.status === 'refunded') return 'Refunded';
  if (order.status === 'paid') return isSpecial(order) ? 'Payment received' : 'Paid online';
  if (order.status === 'payment_processing') return 'Payment processing';
  if (order.status === 'declined') return 'Request declined. No payment requested.';
  if (order.status === 'cancelled') return 'Order cancelled';
  if (['completed', 'confirmed', 'ready_for_pickup'].includes(order.status)) return 'See your payment receipt or contact the owner for payment details.';
  if (order.status === 'awaiting_payment') return 'Payment pending';
  if (!['pending', 'awaiting_approval', undefined, null, ''].includes(order.status)) return 'Payment status unavailable; contact the owner before paying.';
  if (isSpecial(order)) return 'Payment not confirmed; terms after approval';
  return order.paymentMethod === 'pickup' ? 'Pay at pickup' : 'Payment pending';
};
const fulfillmentDetails = order => {
  if (order.status === 'paid_requires_review') return '<strong>Fulfillment is not confirmed.</strong><br>Contact the owner with your order reference to arrange fulfillment or a refund. Do not pay again.';
  if (['cancelled', 'declined', 'refunded'].includes(order.status)) return '<strong>No fulfillment scheduled.</strong><br>Contact the owner if you need help with this order.';
  if (order.status === 'completed') return '<strong>Fulfillment completed.</strong>';
  if (!['pending', 'awaiting_approval', 'awaiting_payment', 'payment_processing', 'paid', 'confirmed', 'ready_for_pickup', undefined, null, ''].includes(order.status)) return '<strong>Fulfillment status unavailable.</strong><br>Contact the owner before making arrangements.';
  if (isSpecial(order) && ['awaiting_payment', 'payment_processing', 'paid', 'confirmed', 'ready_for_pickup'].includes(order.status)) return `<strong>Special request</strong><br>${escapeHtml(order.specialNotes || '')}<br>Contact the owner to confirm fulfillment arrangements.`;
  if (isSpecial(order)) return `<strong>Special request</strong><br>${escapeHtml(order.specialNotes || 'We will contact you to discuss your request.')}<br>Items are not reserved; fulfillment requires approval.`;
  if (order.fulfillmentMethod === 'local_delivery') {
    const address = order.deliveryAddress || {};
    return `<strong>Local delivery</strong><br>${escapeHtml([address.street, address.city, address.state, address.zip].filter(Boolean).join(', ') || 'Delivery address pending')}<br>Delivery timing will be confirmed.`;
  }
  return `<strong>Pickup</strong> ${escapeHtml(order.marketName || 'Next market')}<br>${escapeHtml(order.pickupDate || 'Upcoming pickup')}`;
};

async function renderOrders(user) {
  const currentSession = ++orderSession;
  const list = document.getElementById('orders-list');
  list.innerHTML = '';
  privateOrders = new Map();
  if (!user) {
    accountUser = null;
    authCard.hidden = false; ordersCard.hidden = true;
    window.dispatchEvent?.(new CustomEvent('mammoth-account-ready', { detail: { target: 'auth-card' } }));
    return;
  }
  authCard.hidden = true; ordersCard.hidden = false;
  accountUser = user;
  window.dispatchEvent?.(new CustomEvent('mammoth-account-ready', { detail: { target: 'orders-card' } }));
  const orders = await getUserOrders(user);
  if (currentSession !== orderSession) return;
  privateOrders = new Map(orders.map(order => [order.id || order.orderName, order]));
  const favoriteKey = `mammothFavorites:${user.uid}`;
  let favorites = [];
  try { favorites = JSON.parse(localStorage.getItem(favoriteKey) || '[]'); } catch { favorites = []; }
  if (!Array.isArray(favorites)) favorites = [];
  list.innerHTML = orders.length ? orders.map(order => {
    const key = order.id || order.orderName;
    const items = Array.isArray(order.items) ? order.items : [];
    const canReorder = items.some(item => item.productId && Number(item.quantity) > 0);
    const validPickup = eligiblePickup(order);
    return `<article class="order-card"><div><span class="status-pill">${escapeHtml(orderStatus(isSpecial(order) && (!order.status || order.status === 'pending') ? 'awaiting_approval' : order.status))}</span><h3 class="font-caveman">${escapeHtml(order.orderName || order.id || 'Mammoth preorder')}</h3><p>${escapeHtml(order.productSummary || items.map(item => `${item.quantity} × ${item.name}`).join(', '))}</p><p class="order-meta">${fulfillmentDetails(order)}</p><p class="order-meta"><strong>Payment</strong> ${escapeHtml(paymentStatus(order))}</p>${canReorder ? `<button type="button" class="btn-primitive reorder-button" data-reorder="${escapeHtml(key)}">Review reorder at current prices</button>` : ''}${validPickup ? `<button type="button" class="button-link" data-calendar="${escapeHtml(key)}">Add valid pickup to calendar</button>` : ''}${items.filter(item => item.productId).map(item => `<button type="button" class="button-link" data-favorite="${escapeHtml(item.productId)}">${favorites.includes(item.productId) ? '★ Favorited' : '☆ Favorite'} ${escapeHtml(item.name)}</button>`).join('')}</div><strong aria-label="Order total ${money(order.totalAmount ?? order.total)}">${money(order.totalAmount ?? order.total)}</strong></article>`;
  }).join('') : '<div class="empty-state"><p>No past preorders yet.</p><a href="./shop.html">Start with the next market</a></div>';
  document.getElementById('monthly-management-link')?.toggleAttribute('hidden', !monthlyManagementEnabled());
}

document.getElementById('orders-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-reorder], [data-calendar], [data-favorite]');
  if (!button || !accountUser?.uid || getCurrentUser()?.uid !== accountUser.uid) return;
  const session = orderSession;
  if (button.dataset.favorite) {
    const user = accountUser;
    if (!user?.uid) return;
    const key = `mammothFavorites:${user.uid}`;
    let favorites = [];
    try { favorites = JSON.parse(localStorage.getItem(key) || '[]'); } catch { favorites = []; }
    if (!Array.isArray(favorites)) favorites = [];
    favorites = favorites.includes(button.dataset.favorite) ? favorites.filter(id => id !== button.dataset.favorite) : [...favorites, button.dataset.favorite];
    try { localStorage.setItem(key, JSON.stringify(favorites)); } catch { window.alert('Favorites require device storage.'); return; }
    button.textContent = `${favorites.includes(button.dataset.favorite) ? '★ Favorited' : '☆ Favorite'} ${button.textContent.replace(/^[★☆] (Favorited|Favorite) /, '')}`;
    return;
  }
  const order = privateOrders?.get(button.dataset.reorder || button.dataset.calendar);
  if (!order) return;
  if (button.dataset.calendar) {
    try {
      const blob = new Blob([pickupCalendar(order)], { type: 'text/calendar;charset=utf-8' });
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'mammoth-pickup.ics'; link.click(); URL.revokeObjectURL(link.href);
    } catch (error) { setMessage(error.message); }
    return;
  }
  try {
    const products = await getProducts();
    if (session !== orderSession || !accountUser || accountUser.uid !== getCurrentUser()?.uid) return;
    const review = prepareCustomerReorder(order, accountUser?.uid, products);
    const details = review.items.map(item => `${item.quantity} × ${item.name} — ${money(item.price)} each`).join('\n');
    if (!window.confirm(`Review reorder using current catalog prices:\n${details}\n\nCurrent subtotal: ${money(review.total)}\n\nReplace your shop cart with these items? Pickup date and market must be selected again.`)) return;
    localStorage.setItem('mammothCart', JSON.stringify(review.cart));
    window.location.href = './shop.html#order-section';
  } catch (error) { if (session === orderSession) window.alert(error.message || 'Could not prepare this reorder.'); }
});

form.addEventListener('submit', async event => { event.preventDefault(); setMessage('Opening your ledger…'); try { const user = await signInEmail(form.elements['auth-email'].value.trim(), form.elements['auth-password'].value); await renderOrders(user); setMessage(''); } catch (error) { setMessage(error.message || 'Sign in did not work.'); } });
document.getElementById('create-account').addEventListener('click', async () => { setMessage('Creating your account…'); try { const user = await signInEmail(form.elements['auth-email'].value.trim(), form.elements['auth-password'].value, true); await renderOrders(user); setMessage(''); } catch (error) { setMessage(error.message || 'Account creation did not work.'); } });
document.querySelectorAll('[data-provider]').forEach(button => button.addEventListener('click', async () => { setMessage(`Connecting to ${button.dataset.provider}…`); try { const user = await signInProvider(button.dataset.provider); await renderOrders(user); setMessage(''); } catch (error) { setMessage(error.message || 'Provider sign-in did not work.'); } }));
const resetButton = document.getElementById('reset-password');
resetButton?.addEventListener('click', async () => {
  if (resetButton.disabled) return;
  resetButton.disabled = true;
  setMessage('Sending a reset link…');
  try { setMessage(await requestPasswordReset(form.elements['auth-email'].value)); setTimeout(() => { resetButton.disabled = false; }, 30000); }
  catch (error) { setMessage(error.message || 'Password reset did not work.'); resetButton.disabled = false; form.elements['auth-email'].focus?.(); }
});
document.getElementById('logout-button').addEventListener('click', async () => { await logout(); renderOrders(null); });
watchUser(user => renderOrders(user).catch(error => setMessage(error.message || 'Could not load your orders.')));
