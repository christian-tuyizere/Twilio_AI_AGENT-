const setupBox = document.getElementById('setup');
const orderList = document.getElementById('orders');
const callList = document.getElementById('calls');
const statuses = ['new', 'accepted', 'preparing', 'delayed', 'ready', 'assigned', 'delivering', 'delivered', 'cancelled'];

function safe(value) { return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]); }
function dateLabel(value) { return value ? new Date(value).toLocaleString() : '—'; }
async function api(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(response.status === 401 ? 'Manager login required. Use your dashboard username and password.' : text.slice(0, 250));
  }
  return response.json();
}
function renderOrders(orders) {
  if (!orders.length) { orderList.innerHTML = '<div class="empty">No orders yet. Inbound Twilio orders will appear here after the caller confirms them.</div>'; return; }
  orderList.innerHTML = orders.map(order => `<article class="order">
    <div class="order-top"><h3>Order #${safe(order.orderNumber)}</h3><span class="badge ${safe(order.status)}">${safe(order.status)}</span></div>
    <p>${safe(order.items)}</p>
    <div class="order-meta"><span>${safe(order.fulfillment)}</span><span>${safe(order.address || 'Pickup')}</span><span>${safe(order.customerPhone || 'No caller ID')}</span><span>Placed ${safe(dateLabel(order.createdAt))}</span>${order.driverPhone ? `<span>Driver ${safe(order.driverPhone)}</span>` : ''}<span>Customer call updates ${order.updatesOptIn ? 'allowed' : 'not opted in'}</span></div>
    <div class="order-actions"><label for="status-${safe(order.id)}">Update status</label><select id="status-${safe(order.id)}">${statuses.map(s => `<option value="${s}" ${s === order.status ? 'selected' : ''}>${s.replace('-', ' ')}</option>`).join('')}</select><button class="action" data-order="${safe(order.id)}">Save status</button></div>
  </article>`).join('');
  orderList.querySelectorAll('button[data-order]').forEach(button => button.addEventListener('click', async () => {
    const id = button.dataset.order;
    const status = document.getElementById(`status-${id}`).value;
    button.disabled = true; button.textContent = 'Saving…';
    try {
      const result = await api(`/api/orders/${encodeURIComponent(id)}/status`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status }) });
      if (result.driverOffer && !result.driverOffer.ok) alert(`Driver call not placed: ${result.driverOffer.reason}`);
      await refresh();
    } catch (err) { showError(err); button.disabled = false; button.textContent = 'Save status'; }
  }));
}
function renderCalls(calls) {
  if (!calls.length) { callList.innerHTML = '<div class="empty">No AI calls recorded yet.</div>'; return; }
  callList.innerHTML = calls.map(call => `<div class="call-item"><div><strong>${safe(call.type)}${call.orderId ? ` · order ${safe(call.orderId)}` : ''}</strong><small>${safe(call.to)} · ${safe(call.sid)} · ${safe(dateLabel(call.createdAt))}${call.duration ? ` · ${safe(call.duration)} sec` : ''}</small></div><span class="call-status">${safe(call.status)}</span></div>`).join('');
}
function showError(err) { setupBox.hidden = false; setupBox.className = 'notice error'; setupBox.textContent = err.message; }
async function refresh() {
  try {
    const [orders, calls] = await Promise.all([api('/api/orders'), api('/api/calls')]);
    renderOrders(orders); renderCalls(calls);
    const active = orders.filter(o => !['delivered', 'cancelled'].includes(o.status));
    document.getElementById('activeCount').textContent = active.length;
    document.getElementById('attentionCount').textContent = orders.filter(o => ['delayed', 'ready'].includes(o.status)).length;
    const day = new Date().toDateString();
    document.getElementById('completeCount').textContent = orders.filter(o => o.status === 'delivered' && new Date(o.updatedAt).toDateString() === day).length;
    document.getElementById('lastUpdated').textContent = `Updated ${new Date().toLocaleTimeString()}`;
    setupBox.hidden = true;
  } catch (err) { showError(err); }
}
async function init() {
  try {
    const config = await api('/api/config');
    document.getElementById('driverCount').textContent = config.driversConfigured;
    const absent = config.missing.filter(key => ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'APP_BASE_URL', 'OPENAI_API_KEY', 'DASHBOARD_PASSWORD'].includes(key));
    if (absent.length) { setupBox.hidden = false; setupBox.textContent = `Configure these server variables to enable the prototype: ${absent.join(', ')}. DRIVER_NUMBERS is optional until you test delivery assignment.`; }
  } catch (err) { showError(err); }
  await refresh();
}
document.getElementById('refresh').addEventListener('click', refresh);
init();
setInterval(refresh, 10000);
