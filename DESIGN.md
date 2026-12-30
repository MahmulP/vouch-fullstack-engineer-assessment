# Design

One Node.js app serves both the API and the browser view.

## Backend

```
request -> app -> handover -> normalize -> interpret -> verify -> decide -> response
           HTTP   use case    code         model       code      code
```

| File | Job |
|---|---|
| `src/server.ts` | Starts the app with the real model client |
| `src/app.ts` | HTTP routes, validation errors, limits |
| `src/handover.ts` | Runs the pipeline in order, retries rejected entries once, caches the result |
| `src/llm.ts` | The only file that knows about the model provider |
| `src/domain/schema.ts` | Request, model output and response shapes |
| `src/domain/normalize.ts` | Turns events and prose into one list, and drops later entries |
| `src/domain/verify.ts` | Checks every statement against its sources |
| `src/domain/decide.ts` | Works out state and priority |

`domain/` never imports HTTP or model code. `handover` receives `interpret` as an argument, so tests can run without a network, and another model can be swapped in.

### Entries

Events and prose paragraphs both become an entry with an `id`, the original `text` and `shiftEnds`, the morning its shift ended. So 23:30 on 28 May and 02:00 on 29 May both belong to `2026-05-29`. State then becomes a comparison of dates.

### Responses

| Case | Status |
|---|---|
| Handover generated | `200` |
| Empty feed | `200` with a warning |
| Bad JSON, dates or types | `400` |
| Body too large | `413` |
| Too many requests | `429` |
| Generation failed | `502` with a `requestId` |
| Still preparing after 100 seconds | `503` with `Retry-After` and a `requestId`. The same request later returns the finished handover |

## Frontend

The reader is a manager at 7am who needs to know what to do first. The page is one column, read top to bottom, like a printed handover sheet.

1. Hotel, date picker and a **Load handover** button
2. Warnings about the feed
3. **Act now**, **Pending**, then **For your information**
4. Closed on earlier nights, and log lines with nothing to report. Both are collapsed

Each item leads with the next step, then what happened, anything unclear, and its state. **View source** opens the original text in place.

| State | What the manager sees |
|---|---|
| Loading | Which morning is being prepared, and that the first time can take a few minutes. A slow handover is asked for again by itself |
| Failed | The reason, the request ID and a **Try again** button. The old handover is removed |
| Nothing in a section | "Nothing in this section", never "all clear" |

- **Colour:** neutral page, with red used only for "Act now".
- **Type:** system fonts, so it loads fast and shows any language in the source text.
- **Safety:** all text is set with `textContent`, so HTML in a log is shown as text.
- **Access:** works by keyboard, on a phone, and announces loading and errors to screen readers.

## Delivery

Every push to `main` runs `.github/workflows/ci.yml`:

```
code standards -> types -> tests -> build and call the image -> deploy over SSH -> wait until healthy
```

A failed step stops everything after it, so a broken commit never reaches the server. The image is built in GitHub Actions and sent over SSH, so the server needs only Docker, not Node.js or the source code.
