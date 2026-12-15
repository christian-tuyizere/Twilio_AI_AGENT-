// OrderFlow AI prototype: Twilio voice, AI-assisted order intake, and staff operations.
require('dotenv').config();
const express = require('express');
const twilio = require('twilio');
const fs = require('fs/promises');
const path = require('path');

const app = express();
app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: false }));
app.use(express.json({ limit: '32kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = Number(process.env.PORT || 3000);
const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, APP_BASE_URL, GROQ_API_KEY } = process.env;
const GROQ_MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
const DASHBOARD_USER = process.env.DASHBOARD_USER || 'manager';
const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD || '';
const STORE_PATH = path.join(__dirname, 'data', 'store.json');
const client = TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN ? twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) : null;
const sessions = new Map(); // Short-lived voice conversation state; completed orders persist in JSON.
let db = { nextOrderNumber: 1, orders: [], calls: [] };
let saveQueue = Promise.resolve();

const DRIVER_NUMBERS = (process.env.DRIVER_NUMBERS || '').split(',').map(v => v.trim()).filter(v => /^\+\d{8,15}$/.test(v));
const missing = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'APP_BASE_URL', 'GROQ_API_KEY', 'DASHBOARD_PASSWORD']
  .filter(key => !process.env[key]);

function log(event, data = {}) { console.log(new Date().toISOString(), event, JSON.stringify(data)); }
function baseUrl() { return (APP_BASE_URL || '').replace(/\/$/, ''); }
function twilioSignatureIsValid(req) {
  if (!TWILIO_AUTH_TOKEN || !APP_BASE_URL) return false;
  return twilio.validateRequest(TWILIO_AUTH_TOKEN, req.get('X-Twilio-Signature') || '', `${baseUrl()}${req.originalUrl}`, req.body || {});
}
function requireTwilio(req, res, next) {
  if (!twilioSignatureIsValid(req)) {
    log('twilio_webhook_rejected', { path: req.path });
    return res.status(403).send('Invalid Twilio signature or APP_BASE_URL is not configured.');
  }
  next();
}
function managerOnly(req, res, next) {
  if (!DASHBOARD_PASSWORD) return res.status(503).json({ error: 'Set DASHBOARD_PASSWORD before using the operations dashboard.' });
  const auth = req.get('authorization') || '';
  const match = auth.match(/^Basic (.+)$/i);
  let pair = '';
  try { pair = match ? Buffer.from(match[1], 'base64').toString('utf8') : ''; } catch {}
  const divider = pair.indexOf(':');
  const user = divider >= 0 ? pair.slice(0, divider) : '';
  const password = divider >= 0 ? pair.slice(divider + 1) : '';
  if (user !== DASHBOARD_USER || password !== DASHBOARD_PASSWORD) {
    res.set('WWW-Authenticate', 'Basic realm="OrderFlow AI Operations"');
    return res.status(401).send('Manager login required.');
  }
  next();
}
function persist() {
  saveQueue = saveQueue.then(async () => {
    await fs.mkdir(path.dirname(STORE_PATH), { recursive: true });
    const temp = `${STORE_PATH}.tmp`;
    await fs.writeFile(temp, JSON.stringify(db, null, 2), 'utf8');
    await fs.rename(temp, STORE_PATH);
  });
  return saveQueue;
}
function newTwiml() { return new twilio.twiml.VoiceResponse(); }
function gatherPrompt(response, prompt, callSid, attempt = 0) {
  const gather = response.gather({
    input: 'speech', action: `${baseUrl()}/twilio/customer-turn`, method: 'POST',
    language: 'en-US', speechTimeout: 'auto', timeout: 7, actionOnEmptyResult: true,
    hints: 'order, delivery, pickup, restaurant, food, yes, no',
  });
  gather.say({ voice: 'Polly.Joanna', language: 'en-US' }, prompt);
  // Twilio routes empty speech to the same turn endpoint. Persist only the attempt count.
  const session = sessions.get(callSid) || { messages: [], attempts: 0 };
  session.attempts = attempt;
  sessions.set(callSid, session);
  response.redirect({ method: 'POST' }, `${baseUrl()}/twilio/no-input?callSid=${encodeURIComponent(callSid)}`);
}

async function askOrderAssistant(session, utterance, caller) {
  const system = `You are OrderFlow AI, the disclosed AI phone receptionist for a Kigali restaurant. Be warm, concise, and ask one question at a time. Collect: requested food/items and quantities, pickup or delivery, delivery location if delivery, and permission for an automated order update call. Caller ID is attached by the server; do not ask for a phone number. Confirm all collected details in plain language and ask whether they are correct. If they correct any detail, update it and confirm again. Only set confirmed=true after the caller clearly says yes to the full summary. Do not invent menu items, availability, prices, delivery times, or order status. If an item request is unclear, ask. If the caller asks for order status rather than placing a new order, say a manager can help for now. Return a JSON object only with keys: reply (string to speak), order (object with items string, fulfillment 'delivery' or 'pickup', address string, updatesOptIn boolean) or null, confirmed (boolean). Set order=null until all required details are known and caller has explicitly confirmed.`;
  const messages = [{ role: 'system', content: system }, ...session.messages, { role: 'user', content: utterance }];
  const answer = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST', headers: { Authorization: `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: GROQ_MODEL, temperature: 0.2, response_format: { type: 'json_object' }, messages }),
    signal: AbortSignal.timeout(9000),
  });
  if (!answer.ok) throw new Error(`AI service returned HTTP ${answer.status}`);
  const payload = await answer.json();
  const result = JSON.parse(payload.choices?.[0]?.message?.content || '{}');
  if (typeof result.reply !== 'string' || result.reply.length > 900) throw new Error('AI response format was not valid');
  session.messages.push({ role: 'user', content: utterance }, { role: 'assistant', content: result.reply });
  session.messages = session.messages.slice(-12);
  return result;
}

function recordCall(type, to, sid, orderId, status = 'queued') {
  db.calls.unshift({ type, to, sid, orderId, status, createdAt: new Date().toISOString() });
  db.calls = db.calls.slice(0, 100);
}
async function placeCustomerUpdate(order, message) {
  if (!client || !baseUrl() || !order.updatesOptIn || !order.customerPhone) return;
  const response = newTwiml();
  response.say({ voice: 'Polly.Joanna', language: 'en-US' }, `Hello, this is OrderFlow AI calling with an update about your order ${order.orderNumber}. ${message}`);
  response.hangup();
  try {
    const call = await client.calls.create({ to: order.customerPhone, from: TWILIO_FROM_NUMBER, timeLimit: 60, twiml: response.toString(), statusCallback: `${baseUrl()}/twilio/status?type=customer-update&orderId=${encodeURIComponent(order.id)}`, statusCallbackMethod: 'POST', statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'] });
    recordCall('customer update', order.customerPhone, call.sid, order.id, call.status);
    await persist();
    log('customer_update_call_started', { orderId: order.id, sid: call.sid });
  } catch (err) { log('customer_update_call_failed', { orderId: order.id, code: err.code }); }
}
async function callAvailableDriver(order) {
  if (!client || !baseUrl()) return { ok: false, reason: 'Twilio or APP_BASE_URL is not configured.' };
  const busyNumbers = new Set(db.orders.filter(o => ['assigned', 'delivering'].includes(o.status)).map(o => o.driverPhone));
  const driverPhone = DRIVER_NUMBERS.find(number => !busyNumbers.has(number));
  if (!driverPhone) return { ok: false, reason: 'No configured driver is currently free.' };
  const response = newTwiml();
  const gather = response.gather({ numDigits: 1, timeout: 8, action: `${baseUrl()}/twilio/driver-response?orderId=${encodeURIComponent(order.id)}&driver=${encodeURIComponent(driverPhone)}`, method: 'POST' });
  gather.say({ voice: 'Polly.Joanna', language: 'en-US' }, `Hello. Order ${order.orderNumber} is ready for delivery from the restaurant. Destination: ${order.address || 'customer pickup'}. Press 1 to accept this delivery. Press any other key to decline.`);
  response.say({ voice: 'Polly.Joanna', language: 'en-US' }, 'We did not receive your response. Goodbye.');
  try {
    const call = await client.calls.create({ to: driverPhone, from: TWILIO_FROM_NUMBER, timeLimit: 60, twiml: response.toString(), statusCallback: `${baseUrl()}/twilio/status?type=driver&orderId=${encodeURIComponent(order.id)}`, statusCallbackMethod: 'POST', statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed'] });
    recordCall('driver offer', driverPhone, call.sid, order.id, call.status);
    await persist();
    log('driver_offer_call_started', { orderId: order.id, sid: call.sid });
    return { ok: true, sid: call.sid, driverPhone };
  } catch (err) {
    log('driver_offer_call_failed', { orderId: order.id, code: err.code });
    return { ok: false, reason: err.message };
  }
}

app.get('/api/config', (_req, res) => res.json({
  missing,
  driversConfigured: DRIVER_NUMBERS.length,
  aiConfigured: Boolean(GROQ_API_KEY),
  twilioConfigured: Boolean(client && TWILIO_FROM_NUMBER),
  publicUrlConfigured: Boolean(APP_BASE_URL),
}));
app.get('/api/orders', managerOnly, (_req, res) => res.json(db.orders));
app.get('/api/calls', managerOnly, (_req, res) => res.json(db.calls.slice(0, 30)));
app.patch('/api/orders/:id/status', managerOnly, async (req, res) => {
  const order = db.orders.find(o => o.id === req.params.id);
  const allowed = ['accepted', 'preparing', 'delayed', 'ready', 'delivering', 'delivered', 'cancelled'];
  if (!order) return res.status(404).json({ error: 'Order not found.' });
  if (!allowed.includes(req.body.status)) return res.status(400).json({ error: 'Unsupported status.' });
  const previous = order.status;
  order.status = req.body.status;
  order.updatedAt = new Date().toISOString();
  let driverOffer = null;
  if (order.status === 'ready' && previous !== 'ready') driverOffer = await callAvailableDriver(order);
  if (order.status === 'delivered' && previous !== 'delivered') {
    if (order.driverPhone) { order.driverPhone = null; }
    await placeCustomerUpdate(order, 'Your order has been delivered. Thank you for ordering with us.');
  }
  if (order.status === 'delivering' && previous !== 'delivering') await placeCustomerUpdate(order, 'Your order has been collected and is on its way.');
  await persist();
  log('order_status_changed', { orderId: order.id, from: previous, to: order.status });
  res.json({ order, driverOffer });
});

app.post('/twilio/voice', requireTwilio, (req, res) => {
  const callSid = req.body.CallSid;
  if (callSid) sessions.set(callSid, { messages: [], attempts: 0, caller: req.body.From || '' });
  const response = newTwiml();
  gatherPrompt(response, 'Hello, you have reached the restaurant. I am OrderFlow AI, an automated assistant. I can help you place an order. What would you like today?', callSid);
  res.type('text/xml').send(response.toString());
  log('incoming_customer_call', { sid: callSid, from: req.body.From || '' });
});

app.post('/twilio/no-input', requireTwilio, (req, res) => {
  const callSid = req.query.callSid;
  const session = sessions.get(callSid) || { caller: '' };
  session.attempts = (session.attempts || 0) + 1;
  sessions.set(callSid, session);
  const response = newTwiml();
  if (session.attempts >= 3) {
    response.say({ voice: 'Polly.Joanna', language: 'en-US' }, 'I am sorry we could not hear you. Please call again or speak with a team member. Goodbye.');
    response.hangup();
    sessions.delete(callSid);
  } else {
    gatherPrompt(response, 'Sorry, I did not hear that. Please tell me what you would like to order.', callSid, session.attempts);
  }
  res.type('text/xml').send(response.toString());
});

app.post('/twilio/customer-turn', requireTwilio, async (req, res) => {
  const callSid = req.body.CallSid;
  const utterance = String(req.body.SpeechResult || '').trim();
  const caller = String(req.body.From || sessions.get(callSid)?.caller || '');
  const session = sessions.get(callSid) || { messages: [], caller, attempts: 0 };
  const response = newTwiml();
  if (!utterance) {
    session.attempts = (session.attempts || 0) + 1;
    if (session.attempts >= 3) {
      response.say({ voice: 'Polly.Joanna', language: 'en-US' }, 'I am sorry we could not hear you. Please call again or speak with a team member. Goodbye.');
      response.hangup();
      sessions.delete(callSid);
    } else {
      gatherPrompt(response, 'I did not catch that. Could you say that again?', callSid, session.attempts);
    }
    return res.type('text/xml').send(response.toString());
  }
  try {
    if (!GROQ_API_KEY) throw new Error('AI is not configured');
    const result = await askOrderAssistant(session, utterance, caller);
    if (result.confirmed && result.order && result.order.items && ['delivery', 'pickup'].includes(result.order.fulfillment)) {
      const now = new Date().toISOString();
      const serial = String(db.nextOrderNumber++).padStart(4, '0');
      const order = {
        id: `ord_${Date.now()}_${serial}`, orderNumber: serial, items: String(result.order.items).slice(0, 500),
        fulfillment: result.order.fulfillment, address: result.order.fulfillment === 'delivery' ? String(result.order.address || '').slice(0, 300) : '',
        customerPhone: caller, updatesOptIn: Boolean(result.order.updatesOptIn), status: 'new', driverPhone: null,
        createdAt: now, updatedAt: now,
      };
      if (order.fulfillment === 'delivery' && !order.address) {
        result.reply = 'I still need the delivery location before I can confirm this order. What is the full delivery address or location?';
      } else {
        db.orders.unshift(order);
        await persist();
        log('customer_order_created', { orderId: order.id, orderNumber: order.orderNumber, fulfillment: order.fulfillment });
        sessions.delete(callSid);
        response.say({ voice: 'Polly.Joanna', language: 'en-US' }, `Thank you. Your order number is ${order.orderNumber}. The restaurant team has received it.`);
        response.hangup();
        return res.type('text/xml').send(response.toString());
      }
    }
    sessions.set(callSid, session);
    gatherPrompt(response, result.reply, callSid, session.attempts || 0);
    res.type('text/xml').send(response.toString());
  } catch (err) {
    log('order_assistant_error', { sid: callSid, message: err.message });
    response.say({ voice: 'Polly.Joanna', language: 'en-US' }, 'I am sorry, the automated ordering service is temporarily unavailable. Please call the restaurant again or speak with a team member. Goodbye.');
    response.hangup();
    sessions.delete(callSid);
    res.type('text/xml').send(response.toString());
  }
});

app.post('/twilio/driver-response', requireTwilio, async (req, res) => {
  const order = db.orders.find(o => o.id === req.query.orderId);
  const driver = String(req.query.driver || '');
  const response = newTwiml();
  if (order && DRIVER_NUMBERS.includes(driver) && req.body.Digits === '1' && !db.orders.some(o => o.driverPhone === driver && ['assigned', 'delivering'].includes(o.status))) {
    order.driverPhone = driver;
    order.status = 'assigned';
    order.updatedAt = new Date().toISOString();
    await persist();
    response.say({ voice: 'Polly.Joanna', language: 'en-US' }, `Thank you. You are assigned order ${order.orderNumber}. Please collect it at the restaurant and update the team when it is picked up.`);
    await placeCustomerUpdate(order, 'A delivery driver has accepted your order. We will let you know when it is collected.');
    log('driver_accepted_order', { orderId: order.id });
  } else {
    response.say({ voice: 'Polly.Joanna', language: 'en-US' }, 'The delivery offer was not accepted. The restaurant team will arrange another driver. Goodbye.');
    log('driver_offer_not_accepted', { orderId: req.query.orderId });
  }
  response.hangup();
  res.type('text/xml').send(response.toString());
});

app.post('/twilio/status', requireTwilio, async (req, res) => {
  const { CallSid, CallStatus, CallDuration, ErrorCode } = req.body;
  const call = db.calls.find(item => item.sid === CallSid);
  if (call) Object.assign(call, { status: CallStatus, duration: CallDuration || null, errorCode: ErrorCode || null });
  await persist();
  log('twilio_call_status', { sid: CallSid, status: CallStatus, duration: CallDuration || null, errorCode: ErrorCode || null });
  res.sendStatus(204);
});

async function start() {
  try {
    const contents = await fs.readFile(STORE_PATH, 'utf8');
    db = { ...db, ...JSON.parse(contents) };
  } catch (err) { if (err.code !== 'ENOENT') log('store_load_error', { message: err.message }); }
  await fs.mkdir(path.dirname(STORE_PATH), { recursive: true });
  app.listen(PORT, () => log('server_started', { port: PORT, missing, driversConfigured: DRIVER_NUMBERS.length }));
}
start();
