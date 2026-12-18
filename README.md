<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <img src="assets/hero-light.svg" alt="phasebar: a phased progress bar above the Claude Code prompt" width="880">
</picture>

# phasebar

**A phased progress bar above the prompt, for plans and subagents.**

![License: MIT](https://img.shields.io/badge/license-MIT-2F6FEB?style=flat-square)
![Claude Code mod](https://img.shields.io/badge/Claude%20Code-mod-555?style=flat-square)
![Version 0.2.0](https://img.shields.io/badge/version-0.2.0-555?style=flat-square)

</div>

phasebar turns the plan you approve in plan mode into a bar you can read at a glance, in the desktop app and in the terminal. It needs nothing from the model: it reads the plan and the subagent events Claude Code already produces.

- **Phases and steps.** Plan headings become phases, bullets become steps, one capsule per phase.
- **Subagents on steps.** A subagent is bound to a step when its description equals the step title.
- **Honest states.** Running, your turn, waiting for input, stalled, error, stopped, done.
- **Quiet motion.** A shimmer on the active segment and a spring when a step completes; both off under reduced motion.

The UI ships in 10 languages; pick one with the `language` setting (English by default).

## States

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/states-dark.svg">
  <img src="assets/states-light.svg" alt="The phasebar row in each state: running, your turn, waiting for input, stalled, error, stopped, done and no plan">
</picture>

| State | Label shown | Meaning |
| --- | --- | --- |
| Running | the active step title | An agent or the main session is working on a step. |
| Your turn | `Your turn · <next step>` | The turn ended; the next open step is yours to start. |
| Waiting for input | `Waiting for input` | Claude is waiting for your answer or a permission. |
| Stalled | `waiting · <step>` | The active step has been silent past `stallSeconds`; the shimmer slows down. |
| Error | `Error · <step>` | A step's agent failed. |
| Stopped | `Stopped` | The run was interrupted; the bar is dimmed. |
| Done | none | Full green bar and a check; the text is left out on purpose. |
| No plan | the current activity | A thin activity strip until a plan arrives. |

## Expanded view

Press the chevron on the row to open the phase list. Only the active phase lists its steps.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/expanded-dark.svg">
  <img src="assets/expanded-light.svg" alt="The expanded view: phases, steps with agent model and tool, a retry count and a step added by a plan revision">
</picture>

- Each step shows the agent working on it as `model · tool`, for example `haiku 5.5 · Grep`.
- `↻N` marks a step that has run N attempts.
- A blue `+` marks a step a plan revision added; a step it dropped is faded and labelled.
- Helper agents that are not bound to a step are listed under the phases.

## Motion

| Moment | Motion |
| --- | --- |
| Running | Shimmer sweeps leftward across the active segment, 1.6 s per pass. |
| Stalled | The same shimmer, slowed to 3.2 s. |
| Step completes | The segment fill springs to its new width in 400 ms. |
| Done | The bar fades to green in 600 ms, then the check is drawn with a stroke. |

Under `prefers-reduced-motion`, or with `shimmer` off, the bar does not animate: fills just snap, and the shimmer is not drawn.

## Terminal

The terminal surface draws the same bar with block characters and your terminal theme's colors. Filled cells are `█`, empty cells `░`, the step marker `▓`, and the shimmer is a single moving cell.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/terminal-dark.svg">
  <img src="assets/terminal-light.svg" alt="phasebar in a terminal: block-character bars for running, your turn and done">
</picture>

## How it works

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/flow-dark.svg">
  <img src="assets/flow-light.svg" alt="Plan mode, approved plan, phases and steps, subagents matched by title, the bar">
</picture>

1. In plan mode, Claude writes a plan and you approve it.
2. Each `##` heading becomes a phase and each bullet under it a step.
3. A subagent is bound to a step when its `description` equals the step title exactly.
4. Helper agents, whose description matches no step, take no step; they appear as agent rows.
5. These plan sections are skipped: Context, Verification, Doğrulama, Kullanıcı kontrolleri, Manual checks, Notlar.

This is layer 1. It adds no tokens to your requests.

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

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `language` | `en` | Language of the bar, status texts and slash commands: `en` English, `tr` Turkish, `es` Spanish, `zh` Simplified Chinese, `ja` Japanese, `de` German, `ru` Russian, `fr` French, `pt` Brazilian Portuguese, `ko` Korean. An unknown value falls back to `en`. |
| `reporting` | off | Layer 2: lets the model report its own plan and steps through the `progress` tool. |
| `shimmer` | on | Shimmer animation on the active segment. Stays off under reduced motion. |
| `showAgents` | on | Shows subagent rows, agent info on step rows, and the agent count. |
| `doneSeconds` | 60 | Seconds a finished bar stays visible (0 to 86400). 0 keeps it until the next message. |
| `stallSeconds` | 60 | Seconds of silence before the bar shows "waiting" (minimum 10; at most 30 in the last phase). |

## Commands

- `/phasebar`: hide or show the bar.
- `/phasebar-clear`: remove the bar and the subagent rows.
- `/phasebar-report`: turn layer 2 reporting on or off for this session.

## Layer 2: model reporting

Layer 1 needs nothing from the model: it reads plans and subagent events. Layer 2 is optional and off by default. When on, the main session gets a `progress` tool (seen by the model as `mcp__phasebar__progress`) to report its plan and steps. This costs roughly 200 tokens per request.

## License

MIT
