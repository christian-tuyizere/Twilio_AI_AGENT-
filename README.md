# OrderFlow AI

Voice-powered restaurant order and delivery workflow prototype for a Kigali hackathon demo.

This replaces the earlier one-call test page with an initial workflow: Twilio answers an inbound call, an AI receptionist gathers and confirms a food order, the confirmed order appears in a manager dashboard, staff update order status, and marking an order ready can place a confirmation call to a configured driver. Customer update calls are placed only when the caller opted in.

## What works in this prototype

- Twilio inbound voice webhook with speech gathering and server-side signature validation.
- OpenAI-compatible Chat Completions call to collect order details and obtain explicit confirmation before saving.
- Local JSON persistence for order records and recent Twilio calls.
- Manager dashboard with basic HTTP authentication, order status updates, and recent call statuses.
- Outbound driver offer to one configured free driver when staff mark an order ready; pressing 1 accepts.
- Optional customer update calls after driver acceptance, collection/status update, or delivery, only when the customer opted in.
- Twilio calls capped at 60 seconds; Twilio credentials stay on the server.

## Setup

Requirements: Node.js 18+ and npm, a Twilio Voice account, and a Groq API key for speech understanding and order extraction.

1. Copy `.env.example` to `.env` and fill in the server values. Never commit `.env`.
2. In Twilio Console, allow outbound Rwanda Voice calls in **Voice → Settings → Geo Permissions**. Trial accounts may require each destination to be verified. Use a caller ID eligible for the account and route.
3. Provide an HTTPS URL reachable by Twilio and set that exact origin as `APP_BASE_URL`.
4. Configure the Twilio business number's **A call comes in** webhook to `https://YOUR_HOST/twilio/voice` using HTTP POST.
5. Install and start:

```sh
npm install
npm start
```

Open `http://localhost:3000`. The manager dashboard prompts for `DASHBOARD_USER` and `DASHBOARD_PASSWORD`. Configure `APP_BASE_URL` before testing Twilio webhooks; signature validation uses the public HTTPS URL.

Example environment file (replace the examples; keep secrets private):

```dotenv
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=your_twilio_auth_token
TWILIO_FROM_NUMBER=+1...
APP_BASE_URL=https://your-public-host.example
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=llama-3.3-70b-versatile
DASHBOARD_USER=manager
DASHBOARD_PASSWORD=replace_with_a_long_random_password
DRIVER_NUMBERS=+2507XXXXXXXX,+2507YYYYYYYY
PORT=3000
```

`DRIVER_NUMBERS` is optional until testing delivery assignment. Only add drivers who have agreed to receive automated calls. The first configured driver not already assigned to an active order receives the offer. Staff must mark the order **delivering** after confirming collection and **delivered** after delivery.

## Expose a local server for Twilio

Twilio cannot reach `localhost`. For local development, expose port 3000 using an HTTPS tunnel such as ngrok, then set `APP_BASE_URL` to the tunnel's exact HTTPS origin and restart the server. In deployment, use the deployed app's HTTPS origin. Set the inbound number webhook to `${APP_BASE_URL}/twilio/voice`.

## Demo path

1. Call the Twilio business number from a permitted test phone.
2. Tell the AI a food order, pickup or delivery choice, delivery location if needed, and whether you agree to automated phone updates.
3. Confirm the complete summary when the agent repeats it.
4. Sign in to the dashboard and review the new order.
5. Update the order through **accepted → preparing → ready**. If a free configured driver exists, Twilio calls that driver; pressing 1 accepts the assignment.
6. Staff update **delivering** after pickup and **delivered** after completion. An opted-in customer receives the corresponding automated updates.

## Current prototype boundaries

- This is a single-restaurant, single-server demo. `data/store.json` is the persistence layer; concurrent multi-instance deployment, backups, retention rules, encryption at rest, tenant isolation, and production-grade access control are not implemented.
- The dashboard has one shared Basic Auth credential, not individual employee accounts or role permissions. Use HTTPS and a strong password; do not expose it on the open internet without additional security review.
- The AI is not connected to a verified menu, inventory, or pricing catalog. It must not quote prices or claim item availability. Staff should validate new orders.
- Customers can place a new order by phone. Customer order-status lookup calls, kitchen employee calls, automatic delay timers, driver retry/fallback, inbound-number provisioning in Rwanda, and a full audit/task system remain future phases.
- The first available configured driver receives one offer. No automatic retry occurs if that driver declines or misses the call; the dashboard surfaces an alert so staff can intervene.
- The speech integration sends caller utterances (which may contain addresses or other personal information) to the configured AI provider. Tell demo participants, obtain appropriate consent, and follow applicable privacy and telecom rules.
- The dashboard's driver assignment availability is inferred from active orders; there is no driver app or real-time location tracking.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Twilio cannot reach the webhook | URL is local, tunnel expired, or path/method is wrong | Set a live public HTTPS `APP_BASE_URL`; configure `/twilio/voice` with POST. |
| Webhook returns 403 | Twilio signature URL does not match the externally visible URL | Set `APP_BASE_URL` to the exact HTTPS origin Twilio calls and preserve the correct path/query. |
| AI says the service is unavailable | `GROQ_API_KEY` is missing, invalid, or provider request failed | Set a valid Groq key, check server logs, and verify the configured model is available. |
| Dashboard shows a configuration warning | Required environment variables are missing | Fill the named values in `.env` and restart the server. |
| Dashboard returns 401 | Manager Basic Auth credentials were not entered or are incorrect | Use `DASHBOARD_USER` and `DASHBOARD_PASSWORD`. |
| Driver is not called | No `DRIVER_NUMBERS`, no configured driver is free, or Twilio call creation failed | Add authorized E.164 driver numbers; check Twilio permissions and server logs. |
| Driver/customer call is blocked | Rwanda Voice Geo Permission, trial verification, caller ID, or account balance issue | Review Voice Geo Permissions, verify/upgrade the Twilio account, check caller ID and billing. |
| Order is missing after restart | Local JSON file was removed or host storage is ephemeral | Preserve `data/store.json`; production should move to a managed database and backups. |

## Assumptions

- Restaurant menu items, prices, delivery zones, and expected times are not supplied, so the prototype records what the caller says without inventing those details.
- The number returned by Twilio as caller ID is the customer's callback number. If it is withheld, the prototype does not create a reliable call-back number.
- Staff are responsible for confirming kitchen progress, pickup, and delivery via dashboard status updates.
- Driver numbers in `.env` are authorized to receive offers and the example speech flow uses English; a production Kigali deployment should add tested Kinyarwanda/French voice and speech support.
