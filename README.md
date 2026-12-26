<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <img src="assets/hero-light.svg" alt="phasebar, a live task progress bar above the Claude Code prompt, with one segment per step, subagent and background command" width="880">
</picture>

# phasebar

**A better task progress view for Claude Code: a live progress bar for tasks, subagents and background commands.**

[![License: MIT](https://img.shields.io/badge/license-MIT-2F6FEB?style=flat-square)](LICENSE)
[![Claude Code mod](https://img.shields.io/badge/Claude%20Code-mod-555?style=flat-square)](#install)
[![Version 0.5.13](https://img.shields.io/badge/version-0.5.13-555?style=flat-square)](https://github.com/IGModify/phasebar/commits/main)

</div>

phasebar is a community Claude Code plugin (mod) that pins a live progress bar above the prompt, in the desktop app and in the terminal. It follows the task list (todo list) Claude already keeps, plus subagents and background tasks, and falls back to the plan from plan mode. It reads calls Claude Code already makes, so it adds no tokens to your requests.

Claude Code's built-in task card is a static list inside the transcript, and it scrolls away as work continues. phasebar keeps the same progress in one place, including the agents and background commands the list does not show.

## Features

- **Phases and steps.** Task list items become steps; in an approved plan, headings become phases and bullets become steps. Each step is one flat 3 px segment, with a wider gap between phases and a muted `done/total` count (for example `2/4`) on the right.
- **Subagents on steps.** A subagent works on a step when its description equals the step title, or when it starts while one task-list step is active. On a task list the step finishes when the list says so (a turn Claude wraps up while a subagent still works leaves the list open), or when an agent named as the step reports; a helper that ends leaves it active. A subagent resumed by a follow-up message picks its step up again. Any other subagent adds its own segment after the steps, and the `done/total` count includes it.
- **Background tasks.** A shell command that runs in the background (`run_in_background`, or moved there with Ctrl+B) and a Monitor are tracked like subagents: one row in the expanded list (the task's description, else its command; the detail says `shell` or `monitor`) and one segment in the bar, blue while it runs, green when it finishes, red when it fails, faint when it is stopped. They bind to a step by the same rules as subagents, except that a plan step is never claimed by order. One still running when the bar leaves or a new list starts keeps its row and its time (without a segment in the new bar).
- **Models and time.** Shows the main session's model and each agent's model, and elapsed time that counts up every second while work runs (the clock stops when nothing runs, so an idle session costs nothing).
- **Usage meters.** One thin row above the bar shows how full the context is and how much of the 5 hour and 7 day plan limits is used, as flat 3 px tracks with `NN% label`, set off from the progress row by a faint hairline (see [Usage meters](#usage-meters)).
- **Honest states.** Running, your turn, waiting for input, error, stopped, done.
- **Activity strip.** With no task list or plan, a thin strip shows what agents and the main session are doing.
- **Built-in task card hidden.** The `hideTaskCard` option (on by default) hides Claude Code's own task-list card in the transcript, because the bar replaces it.
- **Tooltips.** Hover a segment for its step, phase and time; the hover target is taller than the 3 px track and covers the gaps, so no precise aim is needed. A title cut to fit the row (the main title, or a step or agent in the expanded list) shows its full text on hover.
- **Quiet motion.** A short piece glides along the active segment while it runs (a very narrow segment pulses instead); off under reduced motion. Colour only says state.

The UI ships in 10 languages (see [Languages](#languages)).

## States

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/states-dark.svg">
  <img src="assets/states-light.svg" alt="phasebar progress bar in each state for Claude Code tasks: running, your turn, waiting for input, error, stopped, done and no plan">
</picture>

| State | Label shown | Meaning |
| --- | --- | --- |
| Running | none | An agent or the main session is working. The row writes no step or agent text: the title, the bar, the `n/m` count and the time are enough, and the step, agent, model and tool are in the expanded view and the bar's tooltips. |
| Your turn | `Your turn` | The main turn ended, no subagent is running, and the next open step is yours to start. |
| Waiting for input | `Waiting for input` | Claude is waiting for your answer or a permission. |
| Error | `Error` | A step's agent failed. |
| Stopped | `Stopped` | The run was interrupted; every segment turns faint gray. |
| Done | none | Every segment green and a check; the text and the count are left out on purpose. A task is not done while a subagent runs; it finishes when the last one reports, and reopens if a new subagent starts in the same turn. A background task (a dev server, a watch) never holds the bar open: it keeps its row and segment but does not count as a running subagent. Once a new message or new work (a tool call) begins, the finished bar leaves and the live strip shows the work. |
| No plan | the current activity | A thin activity strip while work runs and there is no task list or plan. It shows only the current work: running agents and agents that finished in the current turn (agents of earlier turns are dropped at the next turn start; a resumed one comes back running). The bar has one segment per such agent or background task (same order, done green as in a task bar, running blue with a slowly gliding piece, failed red, stopped faint), then one live blue segment while the main session itself is working; main-session activity without agents is one blue line. The dot is blue while work runs and gray when nothing does. The time is the earliest running agent's own; with the main session alone it counts from the start of the current turn. The title names the working agent (one agent: its description; several: `2 agents` or `2 background tasks`; main session alone: its current activity, a command by Claude's own description of it such as `List project files`, else the tool such as `Read b.ts`; `Session` only as the idle label), the text after the bar is the detail, never a repeat of the title (for example `sonnet · Edit a.ts` or `Read b.ts`). With `showAgents` off it shows only the count. |

## Expanded view

Press the chevron on the row to open the phase list. Only the active phase lists its steps. A task list has one phase, so its steps are listed directly, without a phase row.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/expanded-dark.svg">
  <img src="assets/expanded-light.svg" alt="phasebar expanded view of the Claude Code task list: phases, steps with subagent model and tool, a retry count and a step added by a plan revision">
</picture>

- Each step shows the agent working on it as `model · tool`, for example `haiku 5.5 · Grep`.
- `↻N` marks a step that has run N attempts.
- A blue `+` marks a step a plan revision added; a step it dropped leaves the list, the bar and the count, with its finished agents and background tasks.
- Helper agents and background tasks that are not bound to a step are listed under the phases, one row each (a task's detail is `shell` or `monitor`, not a model and tool).
- Marks: a green check for done, a blue dot for running, an empty ring for pending, a red `!` for an error and a gray square for stopped, so a stopped row never reads as one still waiting to start. A stopped row keeps the time it ran.

## Usage meters

A row directly above the progress bar, set off from it by a 1 px hairline in a neutral gray, draws up to three meters side by side: `context`, `5h` and `7d`. Each one sits in a fixed-width column of the same size (a flat 3 px track, the same height, radius and track colour as the bar's segments, 48 px wide; then `NN%` in tabular figures, the label and, for the plan windows, the time left to the reset in smaller muted text), so the row never shifts when a number changes. The percent text and the progress row share one type scale (a body size for values, a smaller muted size for labels and times) and one compact duration format: `6d 20h`, `3h 3m` in English, `6g 20sa`, `3sa 3dk` in Turkish. The fill glides to a new percent over 300 ms (off under reduced motion). The terminal draws `━` cells in your theme's colours. A meter shows only when the host reports it (the plan windows only on a subscription).

When the row is short, parts go in this order, and nothing ever overlaps: the reset times first, then the labels (the track and `NN%` stay), then the percents (the track stays). Hover a meter for detail: the context shows `142k / 200k tokens`, a plan window shows when it resets in your language (for example `Sıfırlanma: Cmt 14:00`). The progress bar's steps keep their own tooltips.

| Meter | Blue | Orange | Dark orange | Red | Maroon |
| --- | --- | --- | --- | --- | --- |
| `5h`, `7d` | below 70 | 70 to 89 | | 90 to 99 | 100 |
| `context` | below 40 | 40 to 69 | 70 to 99 | 100 | |

A meter outside its blue range also colours its `NN% label` text like its track (the reset time stays muted). From 70 % context a small muted link (`compact`, `sıkıştır`, ... in your language) sits right after the context meter's text, with no border or fill (shown between turns, and kept as long as the context meter is there; it runs the same compaction as `/compact`). The texts are in all 10 languages. When the meters are on, phasebar leaves the skins mod's own usage row out of the prompt band so the same figures do not show twice; nothing else of skins is touched, and with the `usageMeters` option off phasebar draws nothing and hides nothing.

## Motion

| Moment | Motion |
| --- | --- |
| Running | The active segment fades from full to 45% opacity and back, 1.4 s per cycle. |

Nothing else moves. Under `prefers-reduced-motion`, or with `shimmer` off, the bar is still.

## Terminal

The terminal surface draws the same bar with characters and your terminal theme's colors: one `━` per step, a blank cell between phases, done steps green, the active step in the accent color (amber on your turn or when waiting, red on error, all green when done), pending steps faint, and the same `done/total` count. The pulse dims the active step.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/terminal-dark.svg">
  <img src="assets/terminal-light.svg" alt="phasebar progress bar in the Claude Code terminal: block-character bars for running, your turn and done">
</picture>

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/flow-dark.svg">
  <img src="assets/flow-light.svg" alt="How phasebar works: the Claude Code task list (TodoWrite), subagents and background tasks become steps and segments in one progress bar">
</picture>

phasebar watches the work Claude is already doing in your session and turns it into progress you can read at a glance. There is nothing to set up and no plan mode to enter.

- **It follows Claude's own to-do list.** While Claude works it keeps a task list: `mcp__ccd_turn__update_plan` and `mcp__ccd_turn__wrap_up` in the desktop app, `TodoWrite` or `TaskCreate` and `TaskUpdate` in the terminal, including task calls made inside subagents. Each item is a segment, and the bar fills as Claude checks items off.
- **It follows every subagent.** A subagent whose description equals a step title, or one started while a task-list step is active, works on that step. Any other subagent gets its own segment after the steps, so the bar matches the rows in the expanded view. The row names the agent that is working right now.
- **It knows when the work is really finished.** The bar does not turn green while a subagent is still running, and it reopens if a new one starts. "Your turn" appears only when Claude has stopped and nothing is running.
- **It follows background tasks.** A command started with `run_in_background` or a Monitor gets a row and a segment. The end comes from Claude Code's own task notification (completed, failed or killed), from `TaskStop`, and from the list of work in flight that Claude Code hands over when a turn ends, which also picks up a task the bar missed.
- **No list, still something to see.** When subagents or background tasks run without a task list, a thin activity strip shows what they are doing.
- **Plan mode is optional.** If you approve a plan in plan mode and the session has no task list, its `##` headings become phases and its bullets become steps; the sections Context, Verification, Doğrulama, Kullanıcı kontrolleri, Manual checks and Notlar are skipped. A task list that arrives later takes over.

This is layer 1. It only reads calls that are already made, so it adds no tokens to your requests.

## Install

At the prompt of a terminal session:
```
/plugin install phasebar --marketplace IGModify/phasebar
```
Answer `y` to add the marketplace, then pick a scope.

From a shell:
```
claude plugin install phasebar --marketplace IGModify/phasebar
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box, then Plugins, Add marketplace with `IGModify/phasebar`, then Add plugin.

## Update

Claude Code keeps auto-update off for third-party marketplaces, so new versions do not arrive on their own unless you turn it on.

To turn it on, once: run `/plugin` in a terminal session, open the **Marketplaces** tab, select `phasebar` and turn auto-update on.

To update by hand, from a shell:
```
claude plugin marketplace update phasebar
claude plugin update phasebar@phasebar
```
Then restart Claude Code or the desktop app.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `language` | `en` | Language of the bar, status texts and slash commands: `en` English, `tr` Turkish, `es` Spanish, `zh` Simplified Chinese, `ja` Japanese, `de` German, `ru` Russian, `fr` French, `pt` Brazilian Portuguese, `ko` Korean. An unknown value falls back to `en`. |
| `reporting` | off | Layer 2: lets the model report its own plan and steps through the `progress` tool. |
| `shimmer` | on | Motion on the active segment: a gliding piece on the desktop, a calm pulse in the terminal. On the desktop it stays off under reduced motion. |
| `showAgents` | on | Shows subagent rows, agent info on step rows, and the agent count. |
| `usageMeters` | on | Usage meters (context, 5h, 7d) in a row above the progress bar, with a `compact` link from 70 % context. Also hides the skins mod's usage row. Off draws nothing and hides nothing. |
| `hideTaskCard` | on | Hides the host's own task-list rows in the transcript (`update_plan`, `TodoWrite`, `TaskCreate`, `TaskUpdate`), since the bar shows the same progress. Errored calls and the expanded view (ctrl+o) still show them. |
| `doneSeconds` | 60 | Seconds a finished bar stays visible (0 to 86400). 0 keeps it until the next message. |

## Commands

- `/phasebar`: hide or show the bar and the activity strip. It stays hidden until you type it again.
- `/phasebar-clear`: remove the bar and the subagent and background task rows.
- `/phasebar-report`: turn layer 2 reporting on or off for this session.

## Languages

Set `language` to one of: `en` English (default), `tr` Turkish, `es` Spanish, `zh` Simplified Chinese, `ja` Japanese, `de` German, `ru` Russian, `fr` French, `pt` Brazilian Portuguese, `ko` Korean. The bar, status texts and slash commands follow it.

## Layer 2: model reporting

Layer 1 needs nothing from the model: it reads task lists, plans and subagent events. Layer 2 is optional and off by default. When on, the main session gets a `progress` tool (seen by the model as `mcp__phasebar__progress`) to report its plan and steps. This costs roughly 200 tokens per request.

## FAQ

**Does phasebar use extra tokens?**
No. By default it only reads calls Claude Code already makes. The optional layer 2 reporting (off by default) costs roughly 200 tokens per request.

**Does it work in the terminal?**
Yes. The terminal draws the same bar with characters and your theme's colors. The desktop app is supported too.

**Does it work without plan mode?**
Yes. It follows the task list Claude keeps (`TodoWrite`, `TaskCreate` and `TaskUpdate` in the terminal, `update_plan` in the desktop app). An approved plan from plan mode is only a fallback when there is no task list.

**How do I see the built-in task card again?**
Set `hideTaskCard` to `false`. Errored calls and the expanded view (ctrl+o) show the card even when it is hidden.

**Is it official?**
No. It is a community mod, not made by Anthropic.

## License

MIT

Community mod for Claude Code. Not affiliated with or endorsed by Anthropic.
