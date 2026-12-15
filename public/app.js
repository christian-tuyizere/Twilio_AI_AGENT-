const form = document.getElementById('callForm');
const phoneInput = document.getElementById('phone');
const button = document.getElementById('callButton');
const stageSelect = document.getElementById('stage');
const stageHint = document.getElementById('stageHint');
const statusTitle = document.getElementById('statusTitle');
const statusPill = document.getElementById('statusPill');
const errorBox = document.getElementById('errorBox');
const steps = [...document.querySelectorAll('#steps div')];
let pollTimer;

function toE164(value) {
  const cleaned = value.trim().replace(/[\s().-]/g, '');
  if (/^07\d{8}$/.test(cleaned)) return `+250${cleaned.slice(1)}`;
  if (/^2507\d{8}$/.test(cleaned)) return `+${cleaned}`;
  return cleaned;
}
function explainError(message, code) {
  const text = String(message || 'The call could not be started.');
  if ([21215, 13227].includes(Number(code)) || /21215|13227/.test(text)) return 'Rwanda may not be enabled for outbound Voice in Twilio Geo Permissions. Enable Rwanda under Voice → Settings → Geo Permissions; this route may require High Risk permission.';
  if (Number(code) === 21608 || /21608/.test(text)) return 'This is a Twilio trial account and the destination number is not verified. Verify it in Twilio Console or upgrade the account.';
  if (Number(code) === 21211 || /21211/.test(text)) return 'Twilio considers this destination number invalid. Use a valid Rwandan number in E.164 format.';
  if (Number(code) === 20003 || /20003/.test(text)) return 'Twilio rejected the credentials. Check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN in the server environment.';
  if (/insufficient funds|balance/i.test(text)) return 'The Twilio account may have insufficient funds. Check the account balance and billing status.';
  return text;
}
function setStatus(status) {
  const terminalFail = ['failed', 'busy', 'no-answer', 'canceled'].includes(status);
  statusTitle.textContent = status === 'in-progress' ? 'Call connected' : status.charAt(0).toUpperCase() + status.slice(1).replace('-', ' ');
  statusPill.textContent = status.toUpperCase().replace('-', ' ');
  statusPill.className = `pill ${terminalFail ? 'fail' : (status === 'completed' ? 'active' : '')}`;
  const order = ['queued', 'ringing', 'in-progress', 'completed'];
  const currentIndex = order.indexOf(status);
  steps.forEach((el, i) => {
    el.classList.toggle('active', i === currentIndex);
    el.classList.toggle('done', currentIndex > i || status === 'completed');
  });
  if (terminalFail) {
    errorBox.hidden = false;
    errorBox.textContent = status === 'busy' ? 'The destination line was busy.' : status === 'no-answer' ? 'The call was not answered before Twilio timed out.' : 'The call failed or was canceled. Check Twilio Console for its error code.';
  }
  if (['completed', 'failed', 'busy', 'no-answer', 'canceled'].includes(status)) {
    button.disabled = false;
    button.innerHTML = 'Call me now <span aria-hidden="true">↗</span>';
    clearInterval(pollTimer);
  }
}
stageSelect.addEventListener('change', () => {
  stageHint.textContent = stageSelect.value === '2'
    ? 'Stage 2 asks you to say yes or press 1. It requires APP_BASE_URL to point to this app over public HTTPS.'
    : 'Stage 1 plays a short greeting. It needs a reachable status callback URL for live callback updates.';
});
fetch('/api/config').then(r => r.json()).then(config => {
  const warning = document.getElementById('envWarning');
  if (config.missing.length) {
    warning.hidden = false;
    warning.textContent = `Server configuration is incomplete. Missing environment variables: ${config.missing.join(', ')}.`;
  }
  if (!config.stage2Available) stageHint.textContent += ' Set APP_BASE_URL to enable Stage 2 and public status callbacks.';
}).catch(() => {});

form.addEventListener('submit', async event => {
  event.preventDefault();
  clearInterval(pollTimer);
  errorBox.hidden = true;
  errorBox.textContent = '';
  const to = toE164(phoneInput.value);
  phoneInput.value = to;
  document.getElementById('networkValue').textContent = document.getElementById('network').value;
  document.getElementById('sid').textContent = 'Starting…';
  document.getElementById('duration').textContent = '—';
  button.disabled = true;
  button.textContent = 'Starting call…';
  statusTitle.textContent = 'Requesting call';
  statusPill.textContent = 'STARTING'; statusPill.className = 'pill';
  try {
    const response = await fetch('/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to, stage: stageSelect.value }) });
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { code: data.code });
    document.getElementById('sid').textContent = data.sid;
    setStatus(data.status || 'queued');
    button.textContent = 'Call in progress…';
    pollTimer = setInterval(async () => {
      try {
        const r = await fetch(`/api/call/${encodeURIComponent(data.sid)}`);
        const current = await r.json();
        if (!r.ok) throw new Error(current.error);
        setStatus(current.status || 'queued');
        if (current.duration !== null && current.duration !== undefined) document.getElementById('duration').textContent = `${current.duration} sec`;
      } catch (e) {
        errorBox.hidden = false; errorBox.textContent = `Status update problem: ${e.message}`;
      }
    }, 2000);
  } catch (err) {
    button.disabled = false;
    button.innerHTML = 'Call me now <span aria-hidden="true">↗</span>';
    statusTitle.textContent = 'Call could not start';
    statusPill.textContent = 'ERROR'; statusPill.className = 'pill fail';
    errorBox.hidden = false;
    errorBox.textContent = explainError(err.message, err.code);
    document.getElementById('sid').textContent = '—';
  }
});
