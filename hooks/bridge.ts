import type { EngineInterface } from 'claude-code'

import type { AgentRow, Task } from '../types'
import { activeStep, upgradeTask, nextOpenStep, progress } from './engine'
import type { CoreState } from './engine'
import { runningAgentsText, runningCountText } from './expandedData'
import { MESSAGES } from './i18n'
import type { Lang } from './i18n'
import type { TaskItem, TaskListState } from './taskList'
import { parseStoredContext, parseStoredLimits } from './usage'
import type { StoredContext, UsageSnap } from './usage'

// Helpers between the hooks (register.tsx) and the pure engine. Nothing here denies or rewrites
// an event; failures are reported through `report` and never thrown out of a hook.

export type ErrorRecord = { at: number; where: string; message: string }

const ERROR_CAP = 50
const SESSION_CAP = 20

function messageOf(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error)

  return text.replace(CONTROL, ' ').slice(0, 200)
}

// Control characters (C0, DEL, C1) are never shown.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g

/** Error records are written one at a time: the list is read, appended to and written back, so two at once would lose one. */
let recordQueue: Promise<unknown> = Promise.resolve()

async function record($: EngineInterface, where: string, message: string): Promise<boolean> {
  try {
    const at = await $.clock.now()
    const held = await $.store.get('errors')
    const list: ErrorRecord[] = Array.isArray(held) ? (held as ErrorRecord[]) : []
    const next: ErrorRecord[] = [...list, { at, where, message }].slice(-ERROR_CAP)
    await $.store.set('errors', next)

    return true
  } catch (storeError) {
    try {
      $.ui.status(`phasebar: ${where}: ${message} (not saved: ${messageOf(storeError)})`.slice(0, 200))
    } catch (statusError) {
      // Nothing is left to report to; the hook must still return normally.
      void statusError
    }

    return false
  }
}

/**
 * Records a failure: toast, then the `errors` list in the store (capped). Never throws: when a
 * step of the reporting fails, the next one is tried, down to `$.ui.status`. Returns whether the
 * error reached the store.
 */
export async function report($: EngineInterface, where: string, error: unknown, quiet = false): Promise<boolean> {
  const message = messageOf(error)
  try {
    if (!quiet) $.ui.toast(`phasebar: ${where}: ${message}`.slice(0, 160))
  } catch (toastError) {
    // The toast is only a convenience; the store record below is what matters.
    void toastError
  }
  // `record` never rejects, so the queue never breaks.
  const run = recordQueue.then(() => record($, where, message))
  recordQueue = run

  return run
}

/** Runs the mod's own work for a hook. A failure is reported, never rethrown. */
export async function safely($: EngineInterface, where: string, work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch (error) {
    await report($, where, error)
  }
}

/** Short, safe label for a tool call: its name plus a hint (file name, first word of a command). */
export function toolLabel(tool: string, hints: { filePath?: unknown; command?: unknown }): string {
  let hint = ''
  if (typeof hints.filePath === 'string' && hints.filePath !== '') {
    hint = hints.filePath.split(/[\\/]/).filter(part => part !== '').pop() ?? ''
  } else if (tool === 'Bash' && typeof hints.command === 'string') {
    hint = hints.command.trim().split(/\s+/)[0] ?? ''
  }
  const label = `${tool} ${hint}`.replace(CONTROL, ' ').trim()

  return label.length > 40 ? `${label.slice(0, 39)}…` : label
}

/** The tools whose call carries the model's own short `description` of what it does. */
const DESCRIBED_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell', 'Monitor', 'Agent'])
const ACTIVITY_CAP = 100

/** What the main session is doing, for the strip's title: the call's own description ("List project files"), else the tool label. */
export function activityLabel(tool: string, hints: { filePath?: unknown; command?: unknown; description?: unknown }): string {
  const text = DESCRIBED_TOOLS.has(tool) && typeof hints.description === 'string' ? hints.description.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim() : ''
  if (text === '') return toolLabel(tool, hints)

  return text.length > ACTIVITY_CAP ? `${text.slice(0, ACTIVITY_CAP - 1)}…` : text
}

function isCoreShape(value: unknown): value is CoreState {
  if (typeof value !== 'object' || value === null) return false
  const rec = value as Record<string, unknown>
  const task = rec['task']
  const taskOk =
    task === null || (typeof task === 'object' && task !== null && Array.isArray((task as Record<string, unknown>)['phases']))

  return taskOk && Array.isArray(rec['agents']) && typeof rec['lastEventAt'] === 'number'
}

const LIST_STATUSES: readonly string[] = ['pending', 'active', 'done']

/** A task list read back from the store, or null when missing or malformed. */
function parseStoredList(value: unknown): TaskListState | null {
  if (typeof value !== 'object' || value === null) return null
  const rec = value as Record<string, unknown>
  const items = rec['items']
  if (!Array.isArray(items)) return null
  const out: TaskItem[] = []
  for (const raw of items as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null
    const item = raw as Record<string, unknown>
    const { title, status, id } = item
    if (typeof title !== 'string' || typeof status !== 'string' || !LIST_STATUSES.includes(status)) return null
    out.push({ title, status: status as TaskItem['status'], ...(typeof id === 'string' ? { id } : {}) })
  }

  return typeof rec['title'] === 'string' ? { items: out, title: rec['title'] } : { items: out }
}

/** A CoreState read back from the store, or null when the value is missing or malformed. */
export function parseStored(value: unknown): CoreState | null {
  if (!isCoreShape(value)) return null
  const rec = value as CoreState

  const state: CoreState = { task: upgradeTask(rec.task), agents: rec.agents, lastEventAt: rec.lastEventAt, activity: typeof rec.activity === 'string' ? rec.activity : null }
  const list = parseStoredList(rec.taskList)
  if (list !== null) state.taskList = list
  if (typeof rec.turnStartedAt === 'number' && rec.turnStartedAt > 0) state.turnStartedAt = rec.turnStartedAt
  if (typeof rec.mainModel === 'string' && rec.mainModel !== '') state.mainModel = rec.mainModel

  return state
}

/**
 * Saves the state under `session:<id>` and keeps only the newest SESSION_CAP session keys
 * (`sessionIndex`, oldest first). The index is written only when this session is not already last.
 */
export async function persist($: EngineInterface, sessionId: string, core: CoreState): Promise<void> {
  const key = `session:${sessionId}`
  const { earlyReports: _early, ...stored } = core
  void _early
  await $.store.set(key, stored)
  const held = await $.store.get('sessionIndex')
  const index: string[] = Array.isArray(held) ? held.filter((item): item is string => typeof item === 'string') : []
  if (index[index.length - 1] === sessionId && index.length <= SESSION_CAP) return
  const next = [...index.filter(item => item !== sessionId), sessionId]
  const dropped = next.slice(0, Math.max(next.length - SESSION_CAP, 0))
  for (const old of dropped) await $.store.delete(`session:${old}`)
  await $.store.set('sessionIndex', next.slice(-SESSION_CAP))
}

/** The per-session /phasebar-report overrides: one record, session id -> on/off, capped like the sessions. */
export async function loadOverride($: EngineInterface, sessionId: string): Promise<boolean | null> {
  const held = await $.store.get('reportingOverrides')
  if (typeof held !== 'object' || held === null) return null
  const value: unknown = Reflect.get(held, sessionId)

  return typeof value === 'boolean' ? value : null
}

export async function saveOverride($: EngineInterface, sessionId: string, value: boolean): Promise<void> {
  const held = await $.store.get('reportingOverrides')
  const entries: [string, boolean][] =
    typeof held === 'object' && held !== null
      ? Object.entries(held).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean' && entry[0] !== sessionId)
      : []
  entries.push([sessionId, value])
  await $.store.set('reportingOverrides', Object.fromEntries(entries.slice(-SESSION_CAP)))
}

export function agentsPart(agents: AgentRow[], lang: Lang = 'en'): string {
  const running = agents.filter(agent => agent.status === 'running')
  if (running.length === 0) return ''
  const withTool = running.find(agent => agent.currentTool !== undefined)
  const tool = withTool?.currentTool !== undefined ? ` (${withTool.currentTool})` : ''

  return `${runningCountText(running, lang)}${tool}`
}

/** The strip text of the running agents: model/tool line, else just their count; empty when none run. */
function agentStripText(agents: AgentRow[], lang: Lang): string {
  const running = agents.filter(agent => agent.status === 'running')

  return running.length === 0 ? '' : runningAgentsText(agents, lang) || runningCountText(running, lang)
}

/**
 * The text of the no-plan activity strip: the main session's current tool, else the running agents
 * ("sonnet · Edit", "2 agents · Edit"; with `showAgents` off only the count). Null when neither is there.
 */
export function stripText(core: CoreState, showAgents: boolean, lang: Lang = 'en'): string | null {
  if (core.activity !== null) return core.activity
  const running = core.agents.filter(agent => agent.status === 'running')
  if (running.length === 0) return null

  return showAgents ? agentStripText(core.agents, lang) : runningCountText(running, lang)
}

/** True when the strip text came from the running agents, so the "N agents" suffix would only repeat it. */
export function isAgentStrip(activity: string | null, agents: AgentRow[], lang: Lang = 'en'): boolean {
  return activity !== null && activity === agentStripText(agents, lang)
}

/**
 * "Phase x/y · a/b steps done": x = phase of the active step, else of the next open step (the last
 * phase when done); a/b = done steps / all steps, the exact fill ratio.
 */
export function counterText(task: Task, lang: Lang = 'en'): string {
  const p = progress(task)

  return MESSAGES[lang].counter(p.phaseIndex, p.phaseCount, p.doneSteps, p.totalSteps)
}

export type StatusParts = {
  /** Fixed words that must never be cut ("Your turn ·", "Error ·", "Waiting for input"). */
  word: string
  /** A step title (or nothing): the only part that may be cut with an ellipsis. */
  title: string
}

/** The status text of the row, in two parts. The counter is not part of it (see `counterText`). */
export function statusParts(task: Task, lang: Lang = 'en'): StatusParts {
  const words = MESSAGES[lang]
  switch (task.status) {
    case 'noPlan':
      return { word: '', title: '' }
    case 'running':
      return { word: '', title: activeStep(task)?.title ?? '' }
    case 'yourTurn': {
      const next = nextOpenStep(task)

      return next === null ? { word: words.yourTurn, title: '' } : { word: `${words.yourTurn} ·`, title: next.title }
    }
    case 'error': {
      const failed = task.phases.flatMap(phase => phase.steps).find(step => step.status === 'error')

      return failed === undefined ? { word: words.error, title: '' } : { word: `${words.error} ·`, title: failed.title }
    }
    case 'awaitingInput':
      return { word: words.awaitingInput, title: '' }
    case 'paused':
      return { word: words.paused, title: '' }
    case 'done':
      return { word: words.done, title: '' }
  }
}

/** What follows the bar: the active step while running, otherwise the status word (+ step). */
export function statusText(task: Task, lang: Lang = 'en'): string {
  const parts = statusParts(task, lang)

  return [parts.word, parts.title].filter(part => part !== '').join(' ')
}

/** Temporary one-line display (vscode, mobile); null when there is nothing to show. */
export function summaryLine(core: CoreState, lang: Lang = 'en'): string | null {
  const parts: string[] = []
  const task: Task | null = core.task
  if (task !== null && task.status !== 'noPlan') {
    const status = statusText(task, lang)
    if (status !== '') parts.push(status)
  } else if (core.activity !== null) {
    parts.push(core.activity)
  }
  const agents = isAgentStrip(core.activity, core.agents, lang) ? '' : agentsPart(core.agents, lang)
  if (agents !== '') parts.push(agents)

  return parts.length === 0 ? null : parts.join(' · ')
}

/** The account-wide rate-limit windows last known (`usage:limits`), passed resets dropped. Bad data is ignored and recorded. */
export async function loadLimits($: EngineInterface, now: number): Promise<UsageSnap['limits']> {
  const held = await $.store.get('usage:limits')
  if (held === undefined || held === null) return []
  const limits = parseStoredLimits(held, now)
  if (limits === null) {
    await report($, 'usage:limits', new Error('stored limits have a wrong shape, ignored'), true)

    return []
  }

  return limits
}

export async function saveLimits($: EngineInterface, now: number, limits: UsageSnap['limits']): Promise<void> {
  await $.store.set('usage:limits', { at: now, limits })
}

/** One session's last context fill, from the `usage:contexts` record (session id -> fill); null when none or the record is bad (recorded). */
export async function loadContext($: EngineInterface, sessionId: string): Promise<StoredContext | null> {
  const held = await $.store.get('usage:contexts')
  if (held === undefined || held === null) return null
  if (typeof held !== 'object' || Array.isArray(held)) {
    await report($, 'usage:contexts', new Error('stored contexts have a wrong shape, ignored'), true)

    return null
  }
  const value: unknown = Reflect.get(held, sessionId)
  if (value === undefined) return null
  const stored = parseStoredContext(value)
  if (stored === null) await report($, 'usage:contexts', new Error(`stored context of ${sessionId} has a wrong shape, ignored`), true)

  return stored
}

/** Saves a session's context fill (null removes it); the record keeps the newest SESSION_CAP sessions. */
export async function saveContext($: EngineInterface, sessionId: string, value: StoredContext | null): Promise<void> {
  const held = await $.store.get('usage:contexts')
  const entries: [string, unknown][] =
    typeof held === 'object' && held !== null && !Array.isArray(held) ? Object.entries(held).filter(entry => entry[0] !== sessionId && parseStoredContext(entry[1]) !== null) : []
  if (value !== null) entries.push([sessionId, value])
  await $.store.set('usage:contexts', Object.fromEntries(entries.slice(-SESSION_CAP)))
}
