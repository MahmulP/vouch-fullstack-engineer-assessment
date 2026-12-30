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

## Live

- Browser: https://vouch.mahmulp.dev
- API: `POST https://vouch.mahmulp.dev/handover`

A morning that has not been requested since the last restart can take about two minutes. Repeats of the same request are instant.

## Run it

Needs Node.js 24 and a key for any OpenAI-compatible model.

```bash
npm install
```

```bash
cp .env.example .env
```

Fill in `OPENAI_API_KEY` and `OPENAI_MODEL` in `.env`. Set `OPENAI_BASE_URL` too if the provider is not OpenAI. Then start the app and open http://localhost:3000.

```bash
npm run dev
```

## Generate a handover with curl

Needs `jq`. Run it from the repo folder. For a local copy, use `http://localhost:3000/handover` instead.

```bash
jq -n --slurpfile log data/events.json --rawfile prose data/night-logs.md \
  '{hotel: $log[0].hotel, events: $log[0].events, proseText: $prose, morningDate: "2026-05-30"}' |
  curl -sS --retry 5 https://vouch.mahmulp.dev/handover -H 'content-type: application/json' -d @-
```

The first handover for a morning takes about a minute. If it takes over 100 seconds, the app replies `503` and keeps working, and `--retry` asks again.

## Check it

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run lint
```

`npm run format` fixes most lint and formatting problems.

The tests use saved model replies, so they need no key and cost nothing.

## Deploy

Every push to `main` is checked, built and deployed by [ci.yml](.github/workflows/ci.yml). Pull requests are only checked.

The server needs an x86-64 processor, Docker with the Compose plugin, and an SSH user who can run `docker` without `sudo`.

Add these under **Settings > Environments > production > Environment secrets**:

| Secret | Value |
|---|---|
| `SSH_HOST` | Server address or IP |
| `SSH_PORT` | SSH port, usually `22` |
| `SSH_USERNAME` | SSH user |
| `SSH_PRIVATE_KEY` | The whole private key, including the first and last lines. It must have no passphrase |
| `DEPLOY_PATH` | Full path to a folder for this app, such as `/opt/handover`. Do not use `~` |
| `OPENAI_API_KEY` | Model provider key |
| `OPENAI_MODEL` | Model name, exactly as the provider writes it |
| `OPENAI_BASE_URL` | Provider address, usually ending in `/v1`. Leave out for OpenAI |

Then, under **Settings > Secrets and variables > Actions > Variables**, set `DEPLOY_ENABLED` to `true`. Until then the deploy job is skipped. Set `PORT` there as well if port 3000 is taken on the server.

Each deployment creates `.env` in `DEPLOY_PATH`, or replaces it, using the names in [.env.example](.env.example). Change values in GitHub, not on the server, or the next deployment will overwrite them. To restart the app by hand, run `docker compose up -d` in that folder.

If the app is behind Nginx or another proxy, set its read timeout to at least 120 seconds. The app always replies within about 100.

## Trace a bad handover

Every response and error includes a `requestId`. Search the logs for it to see the hotel, morning, entries excluded, model reply, failed checks, and the state and priority given to each item.
