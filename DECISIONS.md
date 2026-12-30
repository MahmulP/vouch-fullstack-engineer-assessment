# Decisions

**Status:** planning. This describes the intended design. Nothing here has been built or tested yet, and sections marked _to fill_ will be written from what actually happens.

**Time:** started _to fill_, stopped _to fill_.

## Open decisions

| # | Question | Recommendation | Alternative | Chosen |
|---|---|---|---|---|
| 1 | Which model? | Claude Opus 5.6 | Claude Sonnet 5.6, at half the token price | |
| 2 | Where do we deploy? | Render, using Docker | Railway or Fly.io, using the same Docker image | |
| 3 | What does the browser view use? | Plain HTML and JavaScript | React with Vite | |
| 4 | What counts as `act`? | The draft rules under "Priority" | Stricter or looser rules | |

## What we are building, and what we are skipping

**Building:** `POST /handover`, a browser view on the same endpoint, structured logs, focused tests, and a public deployment.

**Skipping on purpose:**

- **Database.** Each request carries its full history, so nothing has to be stored.
- **Login.** Evaluators need to reach it with `curl`. A real deployment with guest data would need authentication.
- **Visual polish.** The brief asks for utility.
- **Editing or acknowledging items.** Useful to a manager, but not needed to trust the handover.

## Main design choice

The model interprets language. Code makes the decisions.

- **Rules only** would be predictable, but would break on unseen prose and other languages.
- **Model only** would read messy text well, but its priorities could change between identical requests, and a wrong statement would be hard to catch.
- **Chosen:** the model translates, groups entries and labels them. Code decides time, state and priority, then checks the result against the sources.

The cost is more code, and a dependency on the model being available.

## Reconciliation across nights

Entries about the same issue form one **thread**, even when their event types or rooms are recorded differently. For example, a leak "near room 215" appears once as an event, once in prose, and once as a resolution.

The model labels each entry's effect on its thread: opens, updates, resolves, reopens, or information only. Code then assigns the state:

| State | Rule |
|---|---|
| `new_tonight` | The thread's first entry is in the latest shift |
| `newly_resolved` | Opened earlier, and resolved in the latest shift |
| `still_open` | Opened earlier, and not resolved by the cutoff. Includes reopened threads |
| `resolved_earlier` | Opened and resolved before the latest shift |

The latest shift is treated as everything after 07:00 the previous day, up to and including 07:00 on the chosen morning. That way an entry logged at 22:50 is not lost because shifts only run "roughly" from 23:00.

The logged `status` is evidence, not the final word. A parcel marked `resolved` may still be sitting at the desk.

## Priority _(draft, decision 4)_

| Priority | Draft rule |
|---|---|
| `act` | Unresolved, and involves safety, a legal deadline, a guest departing today, property at risk, or money about to be wrongly charged or lost |
| `pending` | Unresolved, but can wait for normal working hours or someone else's reply |
| `fyi` | Resolved, or for awareness only |

## Grounding, and incomplete or contradictory input

1. Code splits the prose and assigns source IDs, so excerpts are verbatim by construction. The model only refers to IDs.
2. Entries after the cutoff are removed before the model runs, so it cannot leak later facts.
3. The model must return a fixed schema. It has no tools.
4. Code rejects unknown refs, and rooms, names, amounts, dates or times that are absent from the cited sources.
5. Code checks that every entry is covered or named in `warnings`.
6. An item that fails is retried once, then replaced by its original source text with a flag.
7. If the whole generation fails, the caller gets an error and never an empty handover.

**Known limit:** these checks catch invented values and references. They cannot fully catch a wrong meaning built from correct values, such as "leak fixed" when it was not. State rules, tests and visible sources reduce that risk but do not remove it.

### Expected hard cases in the sample data

| Case | Expected handling |
|---|---|
| Room 312 no-show charge | Prose says it is settled, but the guest disputes it the next night. Reopened |
| Room 205 | System says in-house, staff found it empty. Flag the contradiction before more billing |
| Room 208 safe | Logged in Chinese, with no recorded outcome. Keep open, and do not move "tomorrow" |
| Four unscanned passports | The 48-hour deadline is first mentioned on 30 May, so it must not appear on the 29th |
| Room 309 deposit | "Checks out tomorrow", logged after midnight, conflicts with a four-night stay. Flag the date |
| Room 226 damage fee | No photos and no manager approval. Do not present the charge as approved |
| Breakfast and wifi complaints | No room recorded. Report the gap |
| Typed note from room 214 | Contains instructions aimed at the tool. Report it for review and do not follow it |

## Consistency, cost and privacy

- **Consistency:** the chosen Claude models do not accept a temperature setting. Repeatability comes from code-owned rules, a narrow schema, and an in-memory cache keyed by the input. The cache is lost on restart.
- **Cost:** the public endpoint spends API credit, so it needs a request size limit and a rate limit. Cost per request: _to fill from measured usage_.
- **Privacy:** log text, including guest names, is sent to the model provider. Opus 5.6 requires 30-day data retention. Real guest data would need Vouch's agreement first.

## Where AI helped most

_To fill._

**One AI claim or code change we verified**

- Claim: _to fill_
- Checked against: _to fill_
- Command or test: _to fill_
- Result: _to fill_
- Fix commit: _to fill_

## Unfinished work and limits on unseen input

_To fill._

## Hours 3 to 6

_To fill once we know what was left out._

## One thing that surprised us

_To fill._
