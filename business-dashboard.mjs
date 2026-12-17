const eastern = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/New_York'});
const day = date => eastern.format(date);
const amount = o => Number.isSafeInteger(o.totalAmount ?? o.total) ? (o.totalAmount ?? o.total) : 0;
const paid = o => o.status === 'paid' && !o.reconciliationRequired && !o.refunded && !o.refundedAt;
const pack = o => (paid(o) || (o.status === 'pending' && o.paymentMethod === 'pickup')) && !o.reconciliationRequired && !o.collectedAt && o.fulfillmentStatus !== 'collected' && (!o.fulfillmentMethod || o.fulfillmentMethod === 'market_pickup');
function jars(rows) {
  const counts = Object.create(null);
  for (const order of rows) for (const item of Array.isArray(order.items) ? order.items : []) {
    const key = item?.name || item?.flavor || item?.productId || 'Unspecified';
    if (Number.isSafeInteger(item?.quantity) && item.quantity > 0) counts[key] = (counts[key] || 0) + item.quantity;
  }
  return counts;
}
export function summarizeBusiness(orders, now = new Date()) {
  const today = day(now), cursor = new Date(today+'T00:00:00Z');
  cursor.setUTCDate(cursor.getUTCDate() - (cursor.getUTCDay()+6)%7);
  const monday = cursor.toISOString().slice(0,10), month = today.slice(0,7)+'-01';
  const customers = new Map();
  let dailyPaidCents=0, weeklyPaidCents=0, monthlyPaidCents=0;
  for (const o of orders.filter(paid)) {
    const email = String(o.customerEmail || '').trim().toLowerCase();
    if (email) customers.set(email, (customers.get(email)||0)+1);
    const value = o.paidAt ?? o.createdAt;
    const time = value?.toDate?.() ?? new Date(value);
    if (!Number.isFinite(time.getTime()) || time > now) continue;
    const date = day(time);
    if (date === today) dailyPaidCents += amount(o);
    if (date >= monday) weeklyPaidCents += amount(o);
    if (date >= month) monthlyPaidCents += amount(o);
  }
  return {dailyPaidCents,weeklyPaidCents,monthlyPaidCents,jarCounts:jars(orders.filter(pack)),repeatCustomers:[...customers.values()].filter(n=>n>1).length};
}
export function toSafeCsv(rows, columns) {
  function cell(value) {
    let text = String(value??'').replace(/[\r\n]+/g,' ').trim();
    if (/^[=+@-]/.test(text)) text = "'" + text;
    return `"${text.replaceAll('"','""')}"`;
  }
  return [columns.map(cell).join(','),...rows.map(row=>columns.map(column=>cell(row[column])).join(','))].join('\r\n')+'\r\n';
}
const market = o => o.marketName || o.marketId || 'Unassigned';
export function marketPackingText(orders,date) {
  const rows=orders.filter(o=>pack(o) && o.pickupDate===date);
  return [`Market packing list · ${date}`,`Orders: ${rows.length}`,...Object.entries(jars(rows)).map(([k,v])=>`${k}: ${v}`),'',...rows.map(o=>`□ ${o.orderName||o.id} · ${Object.entries(jars([o])).map(([k,v])=>`${v} × ${k}`).join(', ')} · ${paid(o)?'Paid':'Collect payment'}`)].join('\n');
}
export function mountBusiness(root,orders) {
  root.replaceChildren();
  const metrics=summarizeBusiness(orders), today=day(new Date());
  const add=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;root.append(el);return el;};
  const dollars=n=>'$'+(n/100).toFixed(2);
  add('h2','Sales & kitchen prep');
  add('p',`Paid today ${dollars(metrics.dailyPaidCents)} · Since Monday ${dollars(metrics.weeklyPaidCents)} · Month to date ${dollars(metrics.monthlyPaidCents)}`);
  add('small','Eastern time • Paid orders only. Uses order date when payment date is missing. Not a payout statement.');
  add('p',`Repeat buyers by email: ${metrics.repeatCustomers} · Paid monthly pickups on file: ${orders.filter(o=>paid(o)&&o.pickupType==='monthly').length}`);
  const groups=new Map();
  for(const o of orders.filter(pack)) {
    if(!/^\d{4}-\d{2}-\d{2}$/.test(o.pickupDate)||o.pickupDate<today)continue;
    const key=JSON.stringify([o.pickupDate,market(o),o.marketId]);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(o);
  }
  const select=add('select','');select.setAttribute('aria-label','Market and pickup date');
  for(const [key,rows] of [...groups].sort(([a],[b])=>a.localeCompare(b)))select.add(new Option(`${rows[0].pickupDate} · ${market(rows[0])}`,key));
  const list=add('pre','');list.setAttribute('aria-live','polite');
  const render=()=>{const rows=groups.get(select.value);list.textContent=rows?market(rows[0])+'\n'+marketPackingText(rows,rows[0].pickupDate):'No upcoming confirmed pickups.';};
  select.onchange=render;render();
  const print=add('button','Print packing list');print.type='button';print.disabled=select.disabled=!groups.size;print.onclick=()=>window.print();
  const download=add('button','Export paid orders CSV');download.type='button';
  download.onclick=()=>{
    if(!root.isConnected)return;
    const rows=orders.filter(paid).map(o=>({reference:o.orderName||o.id,market:market(o),pickup:o.pickupDate,cents:amount(o),type:o.pickupType||o.fulfillmentMethod}));
    const link=document.createElement('a');link.download=`paid-orders-${today}.csv`;
    link.href=URL.createObjectURL(new Blob([toSafeCsv(rows,['reference','market','pickup','cents','type'])],{type:'text/csv'}));link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  };
}
