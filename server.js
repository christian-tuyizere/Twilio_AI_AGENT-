// Minimal server-side Twilio call test. Credentials stay on the server.
require('dotenv').config();
const express = require('express');
const twilio = require('twilio');
const path = require('path');

const app = express();
app.set('trust proxy', 1); // Needed when deployed behind one HTTPS proxy/tunnel.
app.use(express.urlencoded({ extended: false })); // Twilio sends form-encoded callbacks.
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = Number(process.env.PORT || 3000);
const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER, APP_BASE_URL } = process.env;
const required = ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'ALLOWED_TEST_NUMBERS'];
const missing = required.filter((key) => !process.env[key]);
const allowedNumbers = (process.env.ALLOWED_TEST_NUMBERS || '').split(',').map(s => s.trim()).filter(Boolean);
const client = TWILIO_ACCOUNT_SID && TWILIO_AUTH_TOKEN
  ? twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) : null;
const calls = new Map();
const recentStarts = [];

function log(event, details = {}) {
  console.log(new Date().toISOString(), event, JSON.stringify(details));
}
function publicBaseUrl(req) {
  // Prefer the configured canonical public URL to avoid proxy/signature URL mismatches.
  return (APP_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}
function isValidTwilioRequest(req) {
  if (!TWILIO_AUTH_TOKEN) return false;
  const signature = req.get('X-Twilio-Signature') || '';
  return twilio.validateRequest(TWILIO_AUTH_TOKEN, signature,
    `${publicBaseUrl(req)}${req.originalUrl}`, req.body || {});
}
function requireValidTwilio(req, res, next) {
  if (!isValidTwilioRequest(req)) {
    log('callback_rejected_bad_signature', { path: req.path });
    return res.status(403).send('Invalid Twilio signature');
  }
  next();
}
function normalizeStatus(status) {
  if (status === 'queued' || status === 'accepted' || status === 'scheduled') return 'queued';
  if (status === 'initiated') return 'queued';
  if (status === 'ringing') return 'ringing';
  if (status === 'in-progress') return 'in-progress';
  return status || 'queued';
}

app.get('/api/config', (_req, res) => {
  res.json({ missing, stage2Available: Boolean(APP_BASE_URL), costNote: 'Rwanda mobile is roughly $0.55 per minute; a 30-second test is about $0.28. Verify current rates in Twilio.' });
});

app.post('/api/call', async (req, res) => {
  const to = req.body && req.body.to;
  const stage = req.body && req.body.stage === '2' ? '2' : '1';
  if (missing.length || !client) return res.status(503).json({ error: `Server is not configured. Missing: ${missing.join(', ') || 'Twilio credentials'}` });
  if (stage === '2' && !APP_BASE_URL) return res.status(400).json({ error: 'Stage 2 requires APP_BASE_URL to be set to this app’s public HTTPS URL.' });
  if (typeof to !== 'string' || !/^\+\d{8,15}$/.test(to)) return res.status(400).json({ error: 'Enter a valid E.164 phone number, such as +2507XXXXXXXX.' });
  if (!allowedNumbers.includes(to)) return res.status(403).json({ error: 'This destination is not in ALLOWED_TEST_NUMBERS.' });

  const now = Date.now();
  while (recentStarts.length && recentStarts[0] <= now - 24 * 60 * 60 * 1000) recentStarts.shift();
  if (recentStarts.length && now - recentStarts[recentStarts.length - 1] < 30_000) return res.status(429).json({ error: 'Please wait 30 seconds between calls.' });
  if (recentStarts.length >= 10) return res.status(429).json({ error: 'Daily limit reached (10 calls). Try again tomorrow.' });

  try {
    const base = APP_BASE_URL ? APP_BASE_URL.replace(/\/$/, '') : null;
    const callbackUrl = base ? `${base}/twilio/status` : undefined;
    const options = {
      to, from: TWILIO_FROM_NUMBER, timeLimit: 60
    };
    if (callbackUrl) Object.assign(options, {
      statusCallback: callbackUrl,
      statusCallbackMethod: 'POST',
      statusCallbackEvent: ['initiated', 'ringing', 'answered', 'completed']
    });
    if (stage === '1') {
      options.twiml = '<Response><Say voice="Polly.Joanna" language="en-US">Hello! This is Order Flow A I. I\'m testing our automated calling system. If you can hear me, the telephone connection is working. Thank you. Goodbye.</Say></Response>';
    } else {
      options.url = `${base}/twilio/voice`;
      options.method = 'POST';
    }
    const call = await client.calls.create(options);
    recentStarts.push(now);
    calls.set(call.sid, { sid: call.sid, status: normalizeStatus(call.status), rawStatus: call.status, duration: null, to, createdAt: now, stage });
    log('call_created', { sid: call.sid, to, stage, status: call.status });
    res.json({ sid: call.sid, status: normalizeStatus(call.status), stage });
  } catch (err) {
    log('call_create_failed', { code: err.code, status: err.status, message: err.message });
    res.status(502).json({ error: err.message, code: err.code || null, moreInfo: err.moreInfo || null });
  }
});

app.get('/api/call/:sid', async (req, res) => {
  const sid = req.params.sid;
  if (!/^CA[0-9a-fA-F]{32}$/.test(sid)) return res.status(400).json({ error: 'Invalid Call SID.' });
  if (!client) return res.status(503).json({ error: 'Twilio credentials are not configured.' });
  try {
    // Read the canonical current state from Twilio; callbacks also update our local cache.
    const call = await client.calls(sid).fetch();
    const current = { ...(calls.get(sid) || {}), sid, status: normalizeStatus(call.status), rawStatus: call.status, duration: call.duration || (call.duration === 0 ? 0 : null), to: call.to };
    calls.set(sid, current);
    res.json(current);
  } catch (err) {
    log('call_fetch_failed', { sid, code: err.code, message: err.message });
    res.status(502).json({ error: err.message, code: err.code || null });
  }
});

app.post('/twilio/status', requireValidTwilio, (req, res) => {
  const { CallSid, CallStatus, CallDuration, ErrorCode } = req.body;
  if (CallSid) {
    const current = calls.get(CallSid) || { sid: CallSid };
    Object.assign(current, { status: normalizeStatus(CallStatus), rawStatus: CallStatus, duration: CallDuration ? Number(CallDuration) : current.duration, errorCode: ErrorCode || null });
    calls.set(CallSid, current);
    log('status_callback', { sid: CallSid, status: CallStatus, duration: CallDuration || null, errorCode: ErrorCode || null });
  }
  res.sendStatus(204);
});

// Stage 2 voice flow. Twilio requests this URL after the call is answered.
app.post('/twilio/voice', requireValidTwilio, (_req, res) => {
  const response = new twilio.twiml.VoiceResponse();
  response.say({ voice: 'Polly.Joanna', language: 'en-US' }, "Hello! This is Order Flow A I. I'm testing our automated calling system.");
  const gather = response.gather({ input: 'speech dtmf', action: '/twilio/gather', method: 'POST', timeout: 6, speechTimeout: 'auto', language: 'en-US', numDigits: 1 });
  gather.say({ voice: 'Polly.Joanna', language: 'en-US' }, 'Can you hear me? Say yes, or press 1.');
  response.say({ voice: 'Polly.Joanna', language: 'en-US' }, "Sorry, I didn't catch that. Goodbye.");
  res.type('text/xml').send(response.toString());
});

app.post('/twilio/gather', requireValidTwilio, (req, res) => {
  const speech = String(req.body.SpeechResult || '').toLowerCase();
  const digit = String(req.body.Digits || '');
  const response = new twilio.twiml.VoiceResponse();
  if (speech.includes('yes') || digit === '1') response.say({ voice: 'Polly.Joanna', language: 'en-US' }, 'Perfect! Our telephone connection is working.');
  else response.say({ voice: 'Polly.Joanna', language: 'en-US' }, "Sorry, I didn't catch that. Goodbye.");
  response.hangup();
  res.type('text/xml').send(response.toString());
});

app.listen(PORT, () => {
  log('server_started', { port: PORT, missing, stage2Available: Boolean(APP_BASE_URL) });
});
