# phasebar

A phased progress bar above the prompt for plans and subagents, in both the desktop app and the terminal.

- Reads the plan you approve in plan mode and shows its phases and steps.
- Matches subagents to steps by exact step title in the subagent's description.
- Shows the state: running, your turn, waiting for input, stalled, error, stopped, done.
- Expanded view with per-step and per-agent rows.
- Shimmer on the active segment; it stays off when the system asks for reduced motion.

UI labels are in Turkish.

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

## Development

```
claude plugin test .
tsc -p .
node scripts/lint-source.mjs
```

## License

MIT
