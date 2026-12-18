# Test coverage map

Run: `claude plugin test <mod>` (stub engine, 197 tests) and `node scripts/lint-source.mjs` (static source check).
Shared fixtures: `hooks/fixtures.ts`. Files: `engine`, `plan`, `report`, `bridge`, `commands`, `motion`, `register`,
`rowWidth`, `barSvg`, `terminalBar`, `expanded`, `format`, `safety`, `flow`, `fill`, `persist` (`*.test.ts`).

## Acceptance criteria (BRIEF "Kabul kriterleri")

| Criterion | Stub-engine proof | Live-only part |
| --- | --- | --- |
| Layer 2 off: nothing in prompt / tool list | report: `off: tool not registered or offered, no prompt section, stray call refused` | real session tool list |
| Approved plan becomes the bar (headings = phases, items = steps) | plan: all parser tests; bridge: `an approved ExitPlanMode plan becomes the task` | - |
| Agent end marks the step; failed / stopped shows error | engine: `failed and stopped mark...`, `parallel spawns...`; flow: `failed or stopped agent: Hata until a retry` | `failed` seen in a real run |
| No plan: activity strip; plan arrives: same shape | barSvg `noPlan strip same outer box`; rowWidth (7 states); flow: `activity strip to bar keeps the outer box` (desktop Svg sizes + row shape, terminal bar width + row shape, 10 widths, short and long title) | looks |
| Layer 2 on: main-session steps, short calls | report: create/next/set/done/failed; report: `layer 2 stays cheap` | real model behaviour |
| Fill only drops when a revision adds steps, with "+N" | fill: scripted run + 400 seeded random sequences (done never reverts, ratio monotonic except a revision with additions, badge count = marked steps); engine revision tests; expanded `+ marker` | - |
| Light / dark theme, two terminal themes | barSvg `theme: auto carries a dark override`; terminalBar colour keys | **live** |
| Reduce motion turns animation off | motion `spring: reduced motion`, barSvg `reduced motion` (CSS media query) | **live** (real OS setting) |
| Idle: animation stopped, no CPU | motion: frame timer only on a mounted terminal row with a running task, stops on yourTurn / paused / done / clear | **live** (real CPU) |
| Resume brings the bars back | persist: `resume: the saved bar comes back`, `finished bar left behind`; engine restore tests | real resume |
| Tests pass on a stub engine | all of the above | - |
| Edited plan shows as edited | flow: `edited plan: the bar shows the approved (result) titles` | real edit in the dialog |
| Every hook returns `next(e)` unchanged (ExitPlanMode too) | safety: one test per hook: session.start, tool.call (ordinary, AskUserQuestion, ExitPlanMode), agent.spawn, agent.report, turn.start, turn.complete, session.state, ui.render AbovePrompt x4 surfaces, command.run x3, prompt.compose, tool.offer, layer-2 tool; refused ExitPlanMode; corrupt seeded state | - |
| No silent error: reported and stored | safety (error record + toast in each case, status line when the store refuses, render rate limit); persist (`errors` cap 50, order, fallbacks); `scripts/lint-source.mjs` (no empty `.catch`, empty `catch {}`, `any`; `$` is EngineInterface) | - |
| `$` is EngineInterface, `tsc` and `validate` clean | lint script + `tsc -p .` + `claude plugin validate .` | - |

The static check is a script, not a `*.test.ts`: tests run in the hooks sandbox (no fs, no `import()`), so a test cannot read source files.

## Brief rules

| Rule | Tests |
| --- | --- |
| State table (noPlan, running, stalled, awaitingInput, yourTurn, paused, error, done) | engine (derivation, precedence), rowWidth, terminalBar, barSvg, flow (turn end, AskUserQuestion, ExitPlanMode open, stall, error) |
| Merge rule, removedInRevision, addedInRevision | engine (`revision merges`, `merge marks only the new steps`, `a revision keeps a dropped done step`, `removed done step is placed...`, `a removedInRevision step is never claimed`); fill; persist round trip |
| Retry / the retry mark / union duration | engine (`failed step reclaimed`, `fallback mode reclaims`, `duration is the union`); expanded (retry count, phase duration) |
| Two agents on one step | engine `two parallel agents on one step` |
| Title match, order fallback, helper agents, Turkish folding | engine |
| Turn end: yourTurn / paused; subagent turns ignored | engine, bridge, flow |
| Restore: resume vs hot reload | engine (3 restore tests), persist (resume, other session, done left behind, paused agent alive, ended in the gap) |
| doneSeconds (60, 0, new plan, one collapse) | motion (4 tests), commands (clamps), persist (done left behind) |
| Stall 60 / 30 and stallSeconds | engine, motion (`stall: 30 s in the last phase`), flow (hook-level timer, `stallSeconds` 60 and 20) |
| Counter / status text rules | rowWidth `status text per state`, bridge (`counterText`, `summaryLine`), expanded |
| Width-only shape rules | rowWidth (bar width and one / two lines identical in all states), flow (identical across strip to bar) |
| Settings and clamps | commands `settings: whole numbers, clamped` and override test |
| Commands /phasebar, /phasebar-clear, /phasebar-report | commands (7 tests), safety (failure path) |
| Layer 2 gating, create rules, merge on shared title, refusal | report, engine (`layer 2 ...`), fill (done step cannot be failed) |
| Parser: Turkish headings, numbered, nested, fences, CRLF / CR, checkbox, empty, Context / Doğrulama / Verification | plan |
| Persistence: round trip, `sessionIndex` cap 20, `errors` cap 50 | persist |

## Live-only (next step)

Themes (desktop light / dark, two terminal themes), Reduce motion, real CPU when idle, the real tool list with layer 2 off,
a real `failed` agent, resume in a real session, readability of the bar.
