import type { AgentRow, AgentStatus, Step, Task } from '../types'
import { activeStep, agentStep, MAIN_AGENT, nextOpenStep } from './engine'
import { clean, formatDuration, shortModel } from './format'
import { MESSAGES } from './i18n'
import type { Lang } from './i18n'

// Plain data of the expanded view (phase list and agent rows), shared by the desktop and the
// terminal drawing and by the tests. Pure: no I/O, no clock (the caller passes `now`).

export type MarkKind = 'done' | 'active' | 'pending' | 'error' | 'stopped'

/** Finished agents kept in the list: the newest ones; running agents are never capped. Same as the engine's cap of finished unbound rows, so the list and the bar's agent segments match. */
export const FINISHED_AGENT_CAP = 20

/** A new step of a revised plan shows "+" until it starts or this long has passed. */
export const ADDED_MARK_MS = 60_000

export type StepLine = {
  id: string
  title: string
  mark: MarkKind
  /** Drawn dim: a done step that a revision left out. */
  faded: boolean
  /** "↻2" when more than one attempt claimed the step, else empty. */
  retry: string
  /** "removed in revision" (in the language) for a step left out by a revision, else empty. */
  removed: string
  /** "4 dk 12 sn", or empty when the step has not run. */
  duration: string
  /** New in a plan revision, not started yet and fresh: draw the "+" marker. */
  added: boolean
  /** Running agents on this step: "sonnet · Edit a.ts", or "2 agents · Edit a.ts" for two; empty when none. */
  agent: string
}

export type PhaseLine = {
  title: string
  mark: MarkKind
  /** "3 steps · 4 min 12 s" (the duration is left out while no step has run). */
  meta: string
  /** The phase that holds the active (else next open) step: its steps are listed. */
  open: boolean
  /** Only filled for the open phase. */
  steps: StepLine[]
}

export type AgentLine = {
  id: string
  mark: MarkKind
  title: string
  /** Model name or empty. */
  model: string
  /** The tool label of a running agent, or empty. */
  tool: string
  /** "model · tool", "model" or "tool": the one text the row draws. */
  info: string
  duration: string
  /** Completed, failed or stopped: drawn dim. */
  finished: boolean
}

export type AgentList = {
  rows: AgentLine[]
  /** Finished agents past the cap ("+2 earlier agents"), or empty. */
  more: string
}

type Span = { from: number; to: number }

/** Length of the union of the spans (overlaps counted once). */
export function unionMs(spans: Span[]): number {
  const sorted = spans.filter(span => span.to > span.from).sort((x, y) => x.from - y.from)
  let total = 0
  let from = 0
  let to = 0
  let open = false
  for (const span of sorted) {
    if (open && span.from <= to) {
      to = Math.max(to, span.to)
      continue
    }
    if (open) total += to - from
    from = span.from
    to = span.to
    open = true
  }

  return open ? total + (to - from) : total
}

function spansOf(step: Step, now: number): Span[] {
  return (step.attemptLog ?? []).map(attempt => ({ from: attempt.startedAt, to: attempt.endedAt ?? now }))
}

function stepMark(step: Step): MarkKind {
  return step.status
}

/** "2 agents", "2 background tasks" or "1 agent · 2 background tasks": how many of the running rows are subagents and how many background tasks. */
export function runningCountText(on: AgentRow[], lang: Lang): string {
  const tasks = on.filter(agent => agent.taskKind !== undefined).length
  const words = MESSAGES[lang]
  if (tasks === 0) return words.agents(on.length)
  if (tasks === on.length) return words.background(tasks)

  return `${words.agents(on.length - tasks)} · ${words.background(tasks)}`
}

/** Running agents of a list as one line: "sonnet · Edit a.ts" for one, "2 agents · Edit a.ts" for several; empty when none run. */
export function runningAgentsText(agents: AgentRow[], lang: Lang): string {
  const on = agents.filter(agent => agent.status === 'running').sort((x, y) => y.startedAt - x.startedAt)
  const newest = on[0]
  if (newest === undefined) return ''
  const tool = newest.currentTool === undefined ? '' : clean(newest.currentTool)
  const lead = on.length > 1 ? runningCountText(on, lang) : newest.model === undefined ? '' : shortModel(newest.model)

  return [lead, tool].filter(part => part !== '').join(' · ')
}

/** The model of the main session's latest attempt at the step ("opus 5.5"), or empty when none was recorded. */
export function mainModelOf(step: Step | null): string {
  const attempt = [...(step?.attemptLog ?? [])].reverse().find(a => a.agentId === MAIN_AGENT && a.model !== undefined)

  return attempt?.model === undefined ? '' : shortModel(attempt.model)
}

/** Running agents of the step; when none runs, the model of the main session that worked it (active or finished). */
function agentText(step: Step, agents: AgentRow[], lang: Lang): string {
  const own = runningAgentsText(agents.filter(agent => agent.stepId === step.id), lang)
  if (own !== '' || step.status === 'pending') return own

  return mainModelOf(step)
}

function stepLine(step: Step, now: number, agents: AgentRow[], lang: Lang): StepLine {
  const duration = unionMs(spansOf(step, now))
  const removed = step.removedInRevision === true
  const stamp = step.addedInRevision

  return {
    id: step.id,
    title: clean(step.title),
    mark: stepMark(step),
    faded: removed,
    retry: (step.attempts ?? 0) > 1 ? `↻${step.attempts}` : '',
    removed: removed ? MESSAGES[lang].removedInRevision : '',
    duration: duration > 0 ? formatDuration(duration, lang) : '',
    added: stamp !== undefined && step.status === 'pending' && step.startedAt === undefined && now - stamp < ADDED_MARK_MS,
    agent: agentText(step, agents, lang),
  }
}

/**
 * One line per phase. Only the phase that holds the active step (else the next open one) is
 * open and lists its steps; the others are one-line summaries. Duration of a phase = union of
 * its steps' attempt spans, so parallel steps are not counted twice.
 */
export function phaseSummaries(task: Task, now: number, agents: AgentRow[] = [], lang: Lang = 'en'): PhaseLine[] {
  const focus = activeStep(task) ?? nextOpenStep(task)

  return task.phases.map(phase => {
    const steps = phase.steps
    const open = focus !== null && steps.some(step => step.id === focus.id)
    const allDone = steps.length > 0 && steps.every(step => step.status === 'done')
    let mark: MarkKind = 'pending'
    if (allDone) mark = 'done'
    else if (steps.some(step => step.status === 'error')) mark = 'error'
    else if (open) mark = 'active'
    const duration = unionMs(steps.flatMap(step => spansOf(step, now)))
    const count = MESSAGES[lang].steps(steps.length)

    return {
      title: clean(phase.title),
      mark,
      meta: duration > 0 ? `${count} · ${formatDuration(duration, lang)}` : count,
      open,
      steps: open ? steps.map(step => stepLine(step, now, agents, lang)) : [],
    }
  })
}

export type ExpandedList = {
  /** Phase header rows; empty for a one-phase task (its steps are in `steps`). */
  phases: PhaseLine[]
  /** One-phase task: every step, always listed at the top level (the single phase row only repeats the task title). Empty otherwise. */
  steps: StepLine[]
}

/** What the expanded view draws: the phase list, or, for exactly one phase, just its steps. */
export function expandedList(task: Task, now: number, agents: AgentRow[] = [], lang: Lang = 'en'): ExpandedList {
  const [only, ...rest] = task.phases
  if (only !== undefined && rest.length === 0) return { phases: [], steps: only.steps.map(step => stepLine(step, now, agents, lang)) }

  return { phases: phaseSummaries(task, now, agents, lang), steps: [] }
}

function agentMark(status: AgentStatus): MarkKind {
  switch (status) {
    case 'running':
      return 'active'
    case 'completed':
      return 'done'
    case 'failed':
      return 'error'
    default:
      return 'stopped'
  }
}

function agentLine(agent: AgentRow, now: number, lang: Lang): AgentLine {
  const running = agent.status === 'running'
  const tool = running && agent.currentTool !== undefined ? clean(agent.currentTool) : ''

  return {
    id: agent.agentId,
    mark: agentMark(agent.status),
    title: clean(agent.description),
    model: agent.model === undefined ? '' : shortModel(agent.model),
    tool,
    info: agent.taskKind === undefined ? [agent.model === undefined ? '' : shortModel(agent.model), tool].filter(part => part !== '').join(' · ') : MESSAGES[lang].taskKinds[agent.taskKind],
    duration: formatDuration((agent.endedAt ?? now) - agent.startedAt, lang),
    finished: !running,
  }
}

/**
 * Agent rows, in start order (rows do not jump around; one row per agent segment of the bar): running agents
 * and the newest FINISHED_AGENT_CAP finished ones. Agents bound to a step of the open phase
 * (`onSteps`, the ids of the steps listed) are left out: their step row carries them.
 */
export function agentRows(agents: AgentRow[], now: number, onSteps: ReadonlySet<string> = new Set(), lang: Lang = 'en'): AgentList {
  const { shown, dropped } = listedAgents(agents, onSteps)

  return {
    rows: shown.map(agent => agentLine(agent, now, lang)),
    more: dropped > 0 ? MESSAGES[lang].earlierAgents(dropped) : '',
  }
}

/** The agents the list shows, in start order, and how many finished ones the cap left out. The one rule of the list and of the strip's segments. */
export function listedAgents(agents: AgentRow[], onSteps: ReadonlySet<string> = new Set()): { shown: AgentRow[]; dropped: number } {
  const listed = agents.filter(agent => agent.stepId === undefined || !onSteps.has(agent.stepId))
  const finished = listed
    .filter(agent => agent.status !== 'running')
    .sort((x, y) => (y.endedAt ?? y.startedAt) - (x.endedAt ?? x.startedAt))
  const dropped = new Set(finished.slice(FINISHED_AGENT_CAP))

  return { shown: listed.filter(agent => !dropped.has(agent)).sort((x, y) => x.startedAt - y.startedAt), dropped: dropped.size }
}

/**
 * The task the activity strip's bar draws: one segment per agent row the expanded list shows, in the same order
 * (the list's cap applies); `main` (the main session is working) adds a live segment last. Without agents (main-session activity only)
 * the task is returned as it is: the single live line.
 * For the bar only; the row's title, count, dot and time keep reading the strip task. `cells` (the terminal's bar width)
 * gives each agent its own phase when the segments and a blank between them fit: the cells then stay apart, as the desktop's
 * 2 px gap does (the desktop passes nothing: one phase). The task is marked `calm` for the strip's own slow pulse; the status and tones are those of 'running'.
 */
export function stripBarTask(task: Task, agents: AgentRow[], cells?: number, main = false): Task {
  if (task.status !== 'noPlan') return task
  const { shown } = listedAgents(agents)
  if (shown.length === 0) return task
  const steps = shown.map(agentStep)
  // The main session still works: one live (blue) segment after the agents'.
  if (main) steps.push({ id: 'main', title: task.title, status: 'active', startedAt: task.startedAt })
  const apart = cells !== undefined && steps.length * 2 - 1 <= cells
  const phases = apart ? steps.map(step => ({ title: step.title, steps: [step] })) : [{ title: 'Agents', steps }]

  return { ...task, status: 'running', calm: true, phases }
}
