export function prepareCustomerReorder(order, uid, products) {
  if (!order || !uid || order.customerUid !== uid) throw new Error('This order is not available in your account.');
  const current = new Map((Array.isArray(products) ? products : []).filter(p => p && p.active !== false && p.available !== false && Number.isSafeInteger(Number(p.price)) && Number(p.price) > 0).map(p => [p.id, p]));
  const cart = {}, items = [];
  for (const line of Array.isArray(order.items) ? order.items : []) {
    const product = current.get(line?.productId);
    const quantity = Number(line?.quantity);
    if (!product || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 12 || product.id in Object.prototype || (cart[product.id]||0)+quantity>12) throw new Error('Only available products can be reordered. Please review the shop.');
    cart[product.id] = Math.min(12, (cart[product.id] || 0) + quantity);
  }
  for (const [id, quantity] of Object.entries(cart)) {
    const product = current.get(id);
    items.push({ id, name: product.name || 'Current product', quantity, price: Number(product.price) });
  }
  if (!items.length) throw new Error('No items from that order are currently available products.');
  if (items.reduce((n,i)=>n+i.quantity,0)>12) throw new Error('Please choose up to 12 jars in the shop.');
  return { cart, items, total: items.reduce((sum, item) => sum + item.quantity * item.price, 0) };
}
export function validPickupDate(date, today = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'}).format(new Date())) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date || ''))) return false;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date && date > today;
}
export function monthlyManagementEnabled(host = globalThis.location?.hostname || '') {
  return ['localhost', '127.0.0.1', 'mammoth-broth-staging.web.app'].includes(host);
}
export function eligiblePickup(order) { return !!order && (['paid','ready'].includes(order.status) || (order.status==='pending' && order.paymentMethod==='pickup')) && !order.reconciliationRequired && order.fulfillmentStatus!=='collected' && order.fulfillmentMethod==='market_pickup' && validPickupDate(order.pickupDate); }
export function pickupCalendar(order) {
  if (!eligiblePickup(order)) throw new Error('Only valid future market pickups can be added to your calendar.');
  const day = order.pickupDate.replaceAll('-', '');
  const escape = value => String(value || '').replace(/\\/g, '\\\\').replace(/[,;]/g, '\\$&').replace(/\r?\n/g, '\\n');
  const content = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Mammoth Broth Co//Pickup//EN','BEGIN:VEVENT',`UID:${escape(order.id || order.orderName)}@mammothbroth.com`,`DTSTART;VALUE=DATE:${day}`,`DTEND;VALUE=DATE:${new Date(Date.parse(order.pickupDate)+86400000).toISOString().slice(0,10).replaceAll('-','')}`,`DTSTAMP:${new Date().toISOString().replace(/[-:]/g,'').split('.')[0]}Z`,`SUMMARY:${escape(`Mammoth Broth pickup — ${order.marketName || 'Market'}`)}`,`DESCRIPTION:${escape(`Order ${order.orderName || order.id || ''}. Check your account for details.`)}`,'END:VEVENT','END:VCALENDAR'].join('\r\n');
  return content+'\r\n';
}
