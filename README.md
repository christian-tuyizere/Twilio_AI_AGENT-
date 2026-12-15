# OrderFlow AI

**Voice-powered restaurant ordering and delivery coordination for Kigali.** This Twilio Voice AI Hackathon prototype uses **Twilio Conversation Relay** for real-time speech recognition and speech synthesis, **Groq** for conversation reasoning, an Express/WebSocket server, and a staff operations dashboard.

## Voice flow

1. A customer calls the configured Twilio Voice number.
2. Twilio answers with `<Connect><ConversationRelay>` and streams final speech turns over a signed WebSocket connection.
3. The server sends the transcript to Groq, which asks for order details, pickup/delivery, location where needed, update-call consent, and explicit confirmation.
4. The confirmed order is saved to the local JSON store and shown in the authenticated staff dashboard.
5. Staff update order progress. When marked ready, the server offers the job to the first configured free driver by outbound call; pressing 1 accepts. Customer update calls are placed only after opt-in.

## Setup

Requirements: Node.js 18+, npm, a Twilio Voice account with Conversation Relay enabled, a Groq API key, and a publicly reachable HTTPS/WSS deployment or tunnel.

1. Copy `.env.example` to `.env` and set the values. Never commit `.env` or paste keys into chat.
2. Upgrade/fund or apply an eligible Twilio credit. In Voice Geo Permissions, enable only Rwanda and only the required number ranges; do not enable worldwide calling. Choose the explicit Twilio or verified number you want to use as the outbound caller ID and set it as `TWILIO_FROM_NUMBER`.
3. In Twilio Console, enable the **Predictive and Generative AI/ML Features Addendum** under **Voice → Settings → Privacy & Security** to use Conversation Relay.
4. Deploy this server on a public HTTPS host. Set `APP_BASE_URL` to the exact public HTTPS origin. The app derives `wss://.../twilio/relay` for Conversation Relay.
5. Set the Twilio Voice number's incoming-call webhook to `https://YOUR_HOST/twilio/voice` with method **POST**.
6. Install and start:

```sh
npm install
npm start
```

The dashboard is at `/`. It uses HTTP Basic Auth with `DASHBOARD_USER` and `DASHBOARD_PASSWORD`; use HTTPS for any shared deployment.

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

`DRIVER_NUMBERS` is optional until delivery testing. List only authorized Rwandan mobile destinations in E.164 format (`+2507XXXXXXXX`). The server rejects other country codes. The first configured driver not already assigned an active order receives one offer; no automatic retry is implemented. Outbound calls use the caller ID you set in `TWILIO_FROM_NUMBER`; the app does not select caller IDs or dial arbitrary worldwide destinations. Customer update calls use a valid Rwanda caller number only, and only after opt-in.

## Demo checklist

- [ ] Call the Twilio Voice number from an allowed test phone; confirm Conversation Relay reaches the signed WSS endpoint.
- [ ] Place a delivery or pickup order, hear the full summary, and explicitly confirm it.
- [ ] See the saved order and customer update consent in the dashboard.
- [ ] Move the order to **ready** and have a configured driver accept by pressing 1.
- [ ] Update the order to **delivering** and **delivered**; confirm an opted-in customer receives updates.
- [ ] Capture the working call in a public YouTube video under three minutes; show the working voice interaction near the start.

## Demo / submission materials

See [SUBMISSION.md](SUBMISSION.md) for the project description, architecture, demo outline, and the live-test details that must be filled in before submitting on Devpost. The hackathon asks for a public repository with an open-source license, a project description, a public video under three minutes, and a phone number to dial or a working outbound-call trigger. Give judges test access through the judging period.

## Prototype boundaries

- This is a single-restaurant, single-process demo using `data/store.json`; it is not production multi-tenant storage. Backups, encryption at rest, individual employee accounts, and full access control are not implemented.
- The AI does not have a verified menu, prices, stock, or delivery estimates. It must not quote prices or promise availability; staff should validate the order.
- Customer order-status lookup, kitchen staff calls, automatic delay timers, driver retry/fallback, and manager task escalation remain future work.
- Speech recognition and TTS use Conversation Relay. The first implementation supports English only; test Kinyarwanda/French before advertising those languages.
- Caller speech (which may include addresses) is sent to Groq. Inform demo participants and obtain appropriate consent before testing.
- Outbound Twilio calls use a 60-second `timeLimit`. Your actual call cost depends on current route pricing and applicable speech/number fees.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Twilio returns 403 | Webhook signature URL does not match the public URL | Set exact `APP_BASE_URL`; make Twilio call `/twilio/voice` over HTTPS. |
| Conversation Relay cannot connect | Server is not public WSS, invalid signature, or Relay addendum is not enabled | Deploy the WebSocket server, confirm `APP_BASE_URL`, enable the Voice AI/ML addendum, inspect server logs. |
| AI cannot respond | `GROQ_API_KEY` is absent/invalid or model access is unavailable | Set the key in runtime environment and confirm `GROQ_MODEL` is available. |
| Rwanda call is blocked | Voice Geo Permissions, trial/account state, caller ID, or billing | Enable only the required Rwanda range; check account status and Twilio Console call error. |
| No driver call | No free configured driver or outbound call creation failed | Add an authorized E.164 number and check Twilio logs and balance. |
| Dashboard returns 401 | Manager Basic Auth is missing or incorrect | Use `DASHBOARD_USER` and `DASHBOARD_PASSWORD`. |

## License

This project is released under the [MIT License](LICENSE).

