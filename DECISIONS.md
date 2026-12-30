# Decisions

**Status:** deployed at https://vouch.mahmulp.dev and run four times with a live model for each of the two mornings. The first version was deployed by hand, because GitHub Actions had not started any job for this repo.

**Time:** started 30 December 2026 at 23:52 and stopped 31 December 2026 at 02:15 (UTC+7), taken from the first and last commits. This is longer than the two hours in the brief. I had connection issues while working, and GitHub Actions never started a job for this repo, so I had to deploy by hand.

## Choices

| Question | Chosen | Why |
|---|---|---|
| Model | Any OpenAI-compatible model, set by `OPENAI_MODEL` and `OPENAI_BASE_URL` | The provider can change without code changes. We started with the Claude SDK and switched |
| Model output | JSON mode, then our own Zod check | Strict schemas are not supported by every compatible provider |
| Backend framework | Fastify | JSON logs, request IDs and in-memory API tests are built in. Express would work, but needs extra packages for these |
| Hosting | Our own server, with Docker, deployed by GitHub Actions | A long-running server suits a slow model call and keeps the cache warm |
| Code standards | Biome, enforced in CI | One tool for linting, formatting and a limit on function complexity |
| Browser view | Plain HTML and JavaScript | The brief says it is enough, and there is no second build to maintain |
| Structure | One app, with `domain/` kept free of HTTP and model code | The rules can be tested without a network |

Layers and screens are described in [DESIGN.md](DESIGN.md).

## What we built, and what we skipped

**Built:** `POST /handover`, a browser view on the same endpoint, structured logs, focused tests, and a Docker setup for deployment.

**Skipped on purpose:**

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

The logged `status` is evidence, not the final word. A parcel marked `resolved` may still be sitting at the desk. There is one safeguard: the model cannot use an entry logged as unresolved as its only proof that everything in it is closed.

## Priority

The model only names the reasons an issue is urgent. Code turns those into a priority.

| Priority | Rule |
|---|---|
| `act` | Open, with at least one urgent reason: safety, a departing guest, a legal deadline, property, an appointment this morning, or money |
| `pending` | Open, with no urgent reason |
| `fyi` | Resolved, or for awareness only |

Within `act`, items follow that order of reasons, so safety always comes first.

Each reason describes what the log says, not what might happen. `money` means a charge, refund or bill that is disputed, may be wrong, or needs approval. An unpaid deposit alone stays `pending` until the guest is due to leave.

## Grounding, and incomplete or contradictory input

1. Code splits the prose and assigns source IDs, so excerpts are verbatim by construction. The model only refers to IDs.
2. Entries after the cutoff are removed before the model runs, so it cannot leak later facts.
3. The model must return a fixed schema. It has no tools.
4. Code rejects unknown refs, and numbers, guest names or capitalised words that are absent from the cited sources.
5. Code adds back every structured event the model skipped. Prose with nothing to report is listed in `leftOut`, where the manager can read it.
6. If an item fails a check, the model is asked once more about that item's entries only, and told what was wrong. If it skipped an entry, it redoes everything, because that entry may belong to an existing issue. Items that still fail show their original source text with a flag.
7. If the whole generation fails, the caller gets an error and never an empty handover.

**Known limit:** these checks catch invented values and references. They cannot fully catch a wrong meaning built from correct values, such as "leak fixed" when it was not. State rules, tests and visible sources reduce that risk but do not remove it.

### Hard cases in the sample data

| Case | Handling |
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

- **Consistency:** we do not set a temperature, because some models reject it. Repeatability comes from code-owned rules, a narrow schema, and an in-memory cache keyed by the input. The cache is lost on restart. In two trial runs of 30 May with Claude subagents, every open issue got the same state and priority. After the prompt changed, one item moved from `act` to `pending`: the unconfirmed booking name for room 309.
- **Cost:** the public endpoint spends API credit, so it accepts at most 30 requests a minute per address and 2 MB per request. Real cost per handover is not measured yet. Token counts are in the logs.
- **Privacy:** log text, including guest names, is sent to the model provider. Check the provider's data retention terms. Real guest data would need Vouch's agreement first. Our own logs hold source IDs, not names or log text.

## Where AI helped most

1. **Reading the data before coding.** AI compared both files and listed the conflicts, such as the charge that was "settled" and then disputed, and a 48-hour deadline that is only mentioned a day later. Those became the acceptance tests.
2. **Messy and mixed-language text.** One prompt handles the Chinese and English sample, and an unseen Malay log, with no language-specific rules.
3. **Testing the prompt without an API key.** Claude subagents received only the production prompt and the normalized input. Their replies became the test fixtures. The configured model may answer differently.

It helped least with judging its own output. Every automatic check passed on text that would have misled a manager, and only reading it as one showed the problem.

### One AI claim we verified

- **Claim:** the first trial handovers said events happened on "the night of 2026-05-28".
- **Checked against:** the heading in `data/night-logs.md`, "Night of Wed 27 May → morning Thu 28 May". The date was the morning the shift ended, so a manager would have looked at the wrong night.
- **Cause:** AI-written code named the field `night` but stored the morning.
- **Fix:** renamed it to `shiftEnds` and told the model how to write it, in commit `e677102`.
- **Test:** `grep -o "night of 2026" test/fixtures/reply-*.json | wc -l`
- **Result:** `0`. A saved reply from the old prompt had five.

## Unfinished work and limits on unseen input

- **Live results are four runs per morning, and one unseen log run twice.** A script found every source verbatim, every entry covered and nothing after the cutoff. All items were also read against the logs. The unseen log mixed Indonesian, Vietnamese and English, and took 6 seconds.
- **Priorities can still change between runs.** The first two live runs moved the room 309 deposit and the room 226 damage fee between `act` and `pending`, so the `money` rule was rewritten and an appointment rule added. In the next two runs of each morning, both stayed the same. The room 117 parcel still moved between `pending` and `fyi`, because it is logged as resolved but is still waiting at the desk. The prompt now says something kept for a guest stays open until they receive it. That has not been repeated on the live model yet.
- **"Not logged" claims are not checked.** One 30 May run said no check-in times were logged for the passport backlog, but room 204's is in the log. That was probably a retry, which sent the model only the rejected entries. A retry now sends the whole log and names the entries to redo, and the prompt says to check every entry first. The code still cannot catch a wrong claim that something is missing.
- **Slow first requests.** On the live model, a first handover took 56 to 86 seconds, and up to 116 with a full second call. One 30 May request failed with a proxy's `504` at 121 seconds, with no request ID. The app now replies `503` after 100 seconds, with a reason and a request ID, and keeps working. The browser view asks again by itself, up to four times. This was tested with a slow stand-in model, not with the live one. A second call rewrites only the rejected entries, unless an entry was skipped.
- **The rate limit may be shared behind Cloudflare.** The app probably counts Cloudflare's address instead of each visitor's. Not tested.
- **CI and automatic deployment have never run.** Lint, types, tests and the image were checked by hand.
- **No automatic rollback.** If a new version is unhealthy the job fails, and the fix is to re-run the last good deployment.
- **Night headings** are read as `2026-05-27`, `27 May`, `May 27` or `5月27日`. Other formats, such as `27/05`, are treated as undated and flagged. Undated entries cannot be checked against the cutoff.
- **Name checks** rely on known guests and capital letters. An invented name in a script without capitals would pass.
- **Numbers from timestamps** count as evidence, so a wrong small number could pass if it matches part of a logged time.
- **Wrong meaning built from correct facts** can still pass, as described above.
- **The browser view** reads the sample files. It has no way to load another hotel yet.

## Hours 3 to 6

1. Run the live API repeatedly on both mornings and measure how often states and priorities change.
2. Build a larger set of messy logs with known answers, in more languages, and run it on every prompt change.
3. Add a second model check that asks whether each summary really follows from its sources.
4. Store each handover with its input, so a bad one can be replayed and the cache survives restarts.
5. Add sign-in, a hotel picker, and a way for the manager to report a wrong item.
6. Alert when a hotel's feed is empty or its handover fails.

## One surprising result

One digit nearly pushed the live service past its time limit. For room 309, the model wrote a "4" that was not in the two entries it cited. It probably came from "staying 4 nights" in another entry about the same guest, so it may well have been true.

The check was right to reject it, because a manager could not have traced it. But the app redid the whole handover for that one digit, and the request went from 58 to 116 seconds, nine short of Cloudflare's limit. Checking facts strictly also has to be cheap, or it makes the service less reliable. That is why a second call now rewrites only the rejected entries.
