# Devpost submission notes

## Project description

OrderFlow AI is a voice-first restaurant operations agent for Kigali. Customers call a Twilio number and speak naturally with an AI receptionist to place and confirm a pickup or delivery order. Twilio Conversation Relay handles real-time speech recognition and spoken responses; Groq helps the agent collect details without inventing prices, availability, or preparation status. Confirmed orders appear in a staff dashboard, where employees update preparation and delivery progress. When an order is marked ready, OrderFlow AI calls a configured available driver; the driver accepts by pressing 1. Customer phone updates are sent only after consent. Staff remain responsible for confirming physical preparation, pickup, and delivery.

## Architecture

```text
Customer phone
   │ PSTN voice
   ▼
Twilio Programmable Voice + Conversation Relay (speech recognition / speech synthesis)
   │ signed HTTPS webhook + WSS conversation events
   ▼
Node.js / Express / WebSocket server ───── Groq chat completions
   │                                      (order conversation)
   ├── local JSON order/call store
   ├── authenticated staff dashboard
   └── outbound Twilio calls to opted-in customers / configured drivers
```

## Demo outline (target under 3 minutes)

1. Start with the live phone interaction: customer places and confirms an order.
2. Show the order appearing on the staff dashboard.
3. Mark it ready and show a configured driver accepting the call.
4. Show delivery status and the customer update, if the demo participant opted in.
5. End with the architecture and explain that staff confirm real-world preparation and delivery.

## Fill these before Devpost submission

- Project phone number judges can call, **or** a hosted and tested trigger for a judge-provided destination number:
- Hosted demo URL and any judge login instructions:
- Public YouTube demo video URL (under 3 minutes):
- Repository URL: https://github.com/christian-tuyizere/Twilio_AI_AGENT-
- Team member names / Devpost registration:
- Confirmation the live demo works and is available to judges through the judging period:

