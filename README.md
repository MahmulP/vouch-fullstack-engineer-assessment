# Full Stack Engineer Technical Assessment

Build a reliable night-shift handover service from structured events and free-text hotel logs.
Include a simple browser view to select a morning and inspect the evidence behind each item.

Start with [BRIEF.md](BRIEF.md). Allow about two hours of focused work.

The sample inputs are:

- [data/events.json](data/events.json) — structured front-desk events.
- [data/night-logs.md](data/night-logs.md) — the relief staff's free-text night log.

Send the deliverables listed in the brief to **hr@vouch-technologies.com**.
If you received an invitation, follow any additional instructions in that email.

---

# Night-shift handover service

Design: [DESIGN.md](DESIGN.md). Tradeoffs and limits: [DECISIONS.md](DECISIONS.md). Working rules: [AGENTS.md](AGENTS.md).

## Run it

Needs Node.js 24 and a Claude API key.

```bash
npm install
```

```bash
cp .env.example .env
```

Put your key in `.env`, then start the app and open http://localhost:3000.

```bash
npm run dev
```

## Generate a handover with curl

Needs `jq`. Set `URL` to the deployed address, or leave it out to use localhost.

```bash
jq -n --slurpfile log data/events.json --rawfile prose data/night-logs.md \
  '{hotel: $log[0].hotel, events: $log[0].events, proseText: $prose, morningDate: "2026-05-30"}' |
  curl -sS "${URL:-http://localhost:3000}/handover" -H 'content-type: application/json' -d @-
```

## Check it

```bash
npm test
```

```bash
npm run typecheck
```

The tests use saved model replies, so they need no key and cost nothing.

## Deploy

[render.yaml](render.yaml) describes a Render web service built from the [Dockerfile](Dockerfile). In Render, create a Blueprint from this repo and enter `ANTHROPIC_API_KEY` when asked. Any host that runs a Docker image works the same way.

## Trace a bad handover

Every response and error includes a `requestId`. Search the logs for it to see the hotel, morning, entries excluded, model reply, failed checks, and the state and priority given to each item.
