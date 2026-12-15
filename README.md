# OrderFlow AI – Call Test

A minimal Express page that places real Twilio voice calls to a short allowlist of Rwandan mobile numbers. It has no orders, delivery, payments, database, or user accounts. Twilio credentials are used only by `server.js`.

## Requirements

- Node.js 18 or newer and npm
- A Twilio account with Voice enabled and a Twilio caller ID (or other eligible verified caller ID)
- Your destination number(s) in E.164 format, such as `+2507XXXXXXXX`

## Twilio setup

1. Copy `.env.example` to `.env` and fill in the values below. Never commit `.env` or share the auth token.
2. In Twilio Console, upgrade the account if it is a trial account; trial accounts can call only verified destinations.
3. Enable Rwanda under **Voice → Settings → Geo Permissions**. Depending on account policy and route, the call may require enabling **High Risk** destinations. Enable only the destination you need.
4. Buy or select an eligible Twilio voice caller ID and set it as `TWILIO_FROM_NUMBER` in E.164 format.
5. Set `ALLOWED_TEST_NUMBERS` to only the exact test phones you control, comma-separated in E.164. Both MTN and Airtel numbers work if permitted by the account and destination network.

```dotenv
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=your_auth_token
TWILIO_FROM_NUMBER=+1...
APP_BASE_URL=https://your-public-host.example
ALLOWED_TEST_NUMBERS=+2507XXXXXXXX,+2507YYYYYYYY
```

`APP_BASE_URL` is required for Stage 2 and for public Twilio status callbacks. Stage 1 can create a call without it, but live status polling is still available from Twilio's REST API. For reliable callback status updates in either stage, set the public HTTPS URL.

## Run locally

From this directory:

```sh
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). The call endpoint validates the destination against the allowlist and enforces a process-local cap of one call per 30 seconds and ten calls per rolling 24 hours. Deploy multiple server instances only if you replace this in-memory cap with a shared limiter.

## Expose publicly for Stage 2

Twilio must reach the voice and status webhooks over public HTTPS. For local experiments, start an HTTPS tunnel such as ngrok to port 3000, then set `APP_BASE_URL` to the tunnel's HTTPS origin (for example `https://example.ngrok-free.app`) and restart the server. In a deployed environment, use the app's HTTPS origin. Keep that exact external origin configured so Twilio signature validation can verify callback requests. Configure your tunnel/provider to forward requests to this server.

## Call stages

- **Stage 1:** Twilio creates the call with inline TwiML and plays the one-way greeting using `Polly.Joanna`.
- **Stage 2:** Twilio fetches `/twilio/voice`, plays a greeting, then gathers speech or one DTMF digit. Saying “yes” or pressing 1 confirms the test.

Calls are limited to 60 seconds with Twilio's `timeLimit`. Cost display is an estimate (roughly $0.55/minute, about $0.28 for 30 seconds); check the current destination rate and actual usage in Twilio Console because rates can change.

## Test checklist

- [ ] The allowed phone rings.
- [ ] You hear the greeting; for Stage 2, say “yes” or press 1 and hear the confirmation.
- [ ] The live status reaches `completed`, and duration and Call SID are shown.
- [ ] The usage/cost appears under call logs/usage in Twilio Console (recording may take a short time).

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Error 21215 or 13227 | Rwanda outbound Voice permission is off; route may be High Risk | Enable Rwanda in Voice → Settings → Geo Permissions and review High Risk permissions. |
| Error 21608 | Trial account destination is not verified | Verify the number in Twilio Console or upgrade the account. |
| Error 21211 | Invalid or malformed destination | Use a valid local 07XXXXXXXX or E.164 +2507XXXXXXXX number; check the allowlist exactly. |
| Error 20003 | Account SID/token is wrong, or credentials do not match | Re-copy the SID and auth token into the server `.env`; restart the server. Never put them in browser code. |
| Insufficient funds / billing error | Account balance or billing state blocks the call | Add funds or resolve billing in Twilio Console. |
| Call rings but no greeting / Stage 2 fails | App URL is not publicly reachable, HTTPS is invalid, or APP_BASE_URL is mismatched | Set the correct public HTTPS origin, expose port 3000, and check server logs. |
| Callback rejected (403) | Twilio signature URL differs from configured public URL | Match APP_BASE_URL to the exact externally visible HTTPS origin and preserve the `/twilio/...` path. |
| Status callback not shown | No public APP_BASE_URL or callback could not reach the app | Set APP_BASE_URL and expose the app; REST polling still attempts to refresh call status. |
| “Destination not in ALLOWED_TEST_NUMBERS” | Requested number is not allowlisted | Add the exact E.164 number to the server `.env` and restart. |
| Rate limit message | Cooldown or daily in-memory cap reached | Wait 30 seconds, or restart/allow the rolling 24-hour window to expire for the daily cap. |

## Assumptions

- “Rwandan mobile” means a valid E.164 destination beginning with `+250`; exact number assignments are not guessed by the app.
- The allowlist is the safety boundary; the UI network label is just a note and does not validate the carrier.
- This is a single-instance test tool. Rate counters and callback state are in memory and reset on server restart.
- Twilio account permissions, caller ID eligibility, destination routing, and live prices depend on the account and current Twilio service configuration.
