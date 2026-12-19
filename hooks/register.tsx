import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, Timer } from 'claude-code'

import type { AgentRow, EarlyReport, Task } from '../types'
import { endedTasks, inFlightTasks, startedTask, stoppedTaskId } from './background'
import type { TaskOutcome } from './background'
import { loadOverride, parseStored, persist, report, safely, saveOverride, stripText, summaryLine, toolLabel } from './bridge'
import { MESSAGES } from './i18n'
import { checkModelAction, checkModelPlan, progress, reduce } from './engine'
import type { CoreEvent, CoreState, ListedAgent } from './engine'
import { parsePlan } from './plan'
import { applyTaskCalls, applyTaskListResult, readTaskCalls } from './taskList'
import type { TaskListState, TaskListUpdate } from './taskList'
import { RULE_TEXT, SECTION_ID, TOOL_DESCRIPTION, TOOL_FULL_NAME, TOOL_NAME, TOOL_SCHEMA, parseReport } from './report'
import { expandedView, terminalExpandedView } from './expanded'
import { compactRow } from './row'
import { commandList, effectiveReporting, readSettings } from './settings'
import type { Settings } from './settings'
import type { Lang } from './i18n'
import { terminalRow } from './terminalRow'

const taskRef = { plugin: 'phasebar', key: 'task' } as const
const task = atom(taskRef, null as Task | null)
const agentsRef = { plugin: 'phasebar', key: 'agents' } as const
const agents = atom(agentsRef, [] as AgentRow[])
const lastEventAtRef = { plugin: 'phasebar', key: 'lastEventAt' } as const
const lastEventAt = atom(lastEventAtRef, 0)
/** When the current main turn started (0 = none seen); the no-plan strip's clock. */
const turnStartedAtRef = { plugin: 'phasebar', key: 'turnStartedAt' } as const
const turnStartedAt = atom(turnStartedAtRef, 0)
/** The main session's model as the last model request named it ('' = not seen yet). */
const mainModelRef = { plugin: 'phasebar', key: 'mainModel' } as const
const mainModelAtom = atom(mainModelRef, '')
/** Session-only: reports that beat their spawn (see engine onReport). */
const earlyReportsRef = { plugin: 'phasebar', key: 'earlyReports' } as const
const earlyReports = atom(earlyReportsRef, [] as EarlyReport[])
/** The session's task list (see taskList.ts); persisted with the task. */
const taskListRef = { plugin: 'phasebar', key: 'taskList' } as const
const taskList = atom(taskListRef, null as TaskListState | null)
/**
 * What the person closed with the x: the id of the row that was showing ('activity' for the strip), or null
 * while nothing is closed. Scoped to that work: see `unhideOn`.
 */
const hiddenFor = atom({ plugin: 'phasebar', key: 'hiddenFor' } as const, null as string | null)
const isExpanded = atom({ plugin: 'phasebar', key: 'isExpanded' } as const, false)
const reportingOverride = atom(
  { plugin: 'phasebar', key: 'reportingOverride' } as const,
  null as boolean | null,
)
const activityRef = { plugin: 'phasebar', key: 'activity' } as const
const activity = atom(activityRef, null as string | null)
/** Read only by the terminal render path; the frame timer is its only writer. */
const motionFrame = atom({ plugin: 'phasebar', key: 'motionFrame' } as const, 0)

const TICK_MS = 5000
/** A model stream that sent nothing for this many ticks (5 min) is no longer counted as work: a hung one may stall. */
const STREAM_QUIET_TICKS = 60
/** Terminal shimmer: at most 10 frames a second. */
const FRAME_MS = 100
const FRAME_WRAP = 1_000_000
const RENDER_ERROR_GAP_MS = 60_000
const DEFAULT_ROW_WIDTH = 720
const DEFAULT_COLUMNS = 100
/** The desktop gives the band's width in cells only; this is a rough px per cell. */
const PX_PER_CELL = 8

/** An event without its timestamp: the dispatcher stamps it with `$.clock.now()`. */
type Draft = CoreEvent extends infer E ? (E extends { at: number } ? Omit<E, 'at'> : never) : never

/**
 * The atoms as stored right now. Reads one moment per dispatch (`$.state.get`), so it is stale for work that
 * queued behind another job: only render code (read-only) and the first load of the cache use it.
 */
async function readAtoms($: EngineInterface): Promise<CoreState> {
  return {
    task: await read($, task),
    agents: await read($, agents),
    lastEventAt: await read($, lastEventAt),
    activity: await read($, activity),
    earlyReports: await read($, earlyReports),
    taskList: await read($, taskList),
    ...(((await read($, turnStartedAt)) > 0) ? { turnStartedAt: await read($, turnStartedAt) } : {}),
    ...(((await read($, mainModelAtom)) !== '') ? { mainModel: await read($, mainModelAtom) } : {}),
  }
}

/** The source of truth for the five core atoms; call only from inside the `enqueue` chain. */
async function readCore($: EngineInterface): Promise<CoreState> {
  cache ??= await readAtoms($)

  return cache
}

/** Sets the cache first, then publishes what changed with plain sets (no ifVersion: nothing to miss), so drawings redraw. */
async function writeCore($: EngineInterface, before: CoreState, after: CoreState): Promise<void> {
  cache = after
  try {
    if (before.task !== after.task) await $.state.set(taskRef, after.task)
    if (before.agents !== after.agents) await $.state.set(agentsRef, after.agents)
    if (before.lastEventAt !== after.lastEventAt) await $.state.set(lastEventAtRef, after.lastEventAt)
    if (before.activity !== after.activity) await $.state.set(activityRef, after.activity)
    if (before.earlyReports !== after.earlyReports) await $.state.set(earlyReportsRef, after.earlyReports ?? [])
    if ((before.taskList ?? null) !== (after.taskList ?? null)) await $.state.set(taskListRef, after.taskList ?? null)
    if ((before.turnStartedAt ?? 0) !== (after.turnStartedAt ?? 0)) await $.state.set(turnStartedAtRef, after.turnStartedAt ?? 0)
    if ((before.mainModel ?? '') !== (after.mainModel ?? '')) await $.state.set(mainModelRef, after.mainModel ?? '')
  } catch (error) {
    // A half-published state: drop the cache so the next job reloads what the atoms really hold.
    cache = null
    throw error
  }
}

/** The core state for code outside the chain (the layer-2 tool): read after every queued job has written. */
function coreNow($: EngineInterface): Promise<CoreState> {
  return enqueue(() => readCore($))
}

function isLive(core: CoreState): boolean {
  // The no-plan strip animates too while it stands for running work.
  if (core.task === null) return core.activity !== null || core.agents.some(agent => agent.status === 'running')

  return core.task.status === 'running' || core.task.status === 'stalled'
}

/** The approved plan text of an ExitPlanMode result, or null. */
function planTextOf(result: unknown): string | null {
  if (typeof result !== 'object' || result === null) return null
  const text: unknown = Reflect.get(result, 'plan')

  return typeof text === 'string' ? text : null
}

// Module state: one dispatcher per loaded copy of the module. A hot reload starts it afresh and
// `session.start` re-arms the timer from the atoms, which survive.
let chain: Promise<void> = Promise.resolve()
/** In-memory truth of task/agents/lastEventAt/activity/earlyReports; null until first loaded from the atoms (fresh load or hot reload). Chain only. */
let cache: CoreState | null = null
let timer: Timer | null = null
let sessionId: string | null = null
/** The settings of this load (see settings.ts); a /config change reloads the module, which reads them again. */
let settings: Settings = readSettings({})
let lastRenderErrorAt = Number.NEGATIVE_INFINITY
let lastWaiting = false
let doneTimer: Timer | null = null
let motionTimer: Timer | null = null
/** The terminal row has rendered and is not hidden: only then does the frame timer run. */
let terminalMounted = false
let motionSlow = false
let motionTicks = 0
/** The registered `progress` tool while reporting is on; null while it is off (or after a reload, which drops it). */
let reportTool: { dispose: () => Promise<void> } | null = null
let toolChain: Promise<void> = Promise.resolve()
/**
 * Model requests in flight (the main model's and the agents'), keyed by turn and step. `quiet` counts the ticks since
 * the stream last sent a chunk (thinking, text, tool arguments); it is reset by every chunk and costs no store write.
 */
const streams = new Map<string, { quiet: number }>()
/** The last main model dispatched; an unchanged model costs nothing. */
let lastMainModel = ''

/** Whether any model stream is alive (sent a chunk within STREAM_QUIET_TICKS ticks); counts the tick that asks. */
function streamingNow(): boolean {
  let alive = false
  for (const stream of streams.values()) {
    if (stream.quiet < STREAM_QUIET_TICKS) alive = true
    stream.quiet += 1
  }

  return alive
}

// One event at a time through read -> reduce -> write, so concurrent hooks never lose an update.
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job)
  // The caller's `safely` reports a failure; the chain itself must go on after one.
  chain = run.then(
    () => undefined,
    () => undefined,
  )

  return run
}

async function currentSessionId($: EngineInterface): Promise<string> {
  sessionId ??= await $.session.id()

  return sessionId
}

function syncTimer($: EngineInterface, core: CoreState): void {
  if (isLive(core) && timer === null) {
    timer = $.clock.every(TICK_MS, () => {
      const streaming = streamingNow()
      void safely($, 'tick', () => dispatch($, { type: 'tick', stallMs: settings.stallMs, lastPhaseStallMs: settings.lastPhaseStallMs, streaming }))
    })
  } else if (!isLive(core) && timer !== null) {
    timer.cancel()
    timer = null
  }
}

function stopTick(): void {
  if (timer !== null) {
    timer.cancel()
    timer = null
  }
}

function stopMotion(): void {
  if (motionTimer !== null) {
    motionTimer.cancel()
    motionTimer = null
  }
}

/**
 * The terminal shimmer's frame timer: runs only while the terminal row is mounted (the desktop animates
 * in CSS and never gets here), the shimmer setting is on and the task is running or stalled. Any other
 * state stops it, so an idle session costs nothing. A stalled task advances every other tick (half speed).
 */
function syncMotion($: EngineInterface, core: CoreState): void {
  motionSlow = core.task?.status === 'stalled'
  if (!(settings.shimmer && terminalMounted && isLive(core))) return stopMotion()
  if (motionTimer !== null) return
  motionTicks = 0
  motionTimer = $.clock.every(FRAME_MS, () => {
    motionTicks += 1
    if (motionSlow && motionTicks % 2 === 1) return
    void safely($, 'frame', async () => {
      await update($, motionFrame, current => (current + 1) % FRAME_WRAP)
    })
  })
}

/**
 * The finished task leaves: the done timeout (or the next message with doneSeconds 0) clears it like /phasebar-clear
 * does, so the next work builds a fresh bar. It never touches the person's own close (`hiddenFor`).
 * Only a task that is still done goes; a reopened one is also spared by `cancelDoneTimer`.
 */
function dismissDone($: EngineInterface): void {
  void safely($, 'done', () =>
    enqueue(async () => {
      if ((await readCore($)).task?.status !== 'done') return
      await dispatchNow($, { type: 'clear' })
    }),
  )
}

/** The row id the bar shows for `core` ('activity' for the strip), or null when nothing shows. */
function shownId(core: CoreState): string | null {
  if (core.task !== null) return core.task.id

  return stripText(core, settings.showAgents, settings.lang) === null ? null : 'activity'
}

/**
 * Whether this change brings a closed bar back: a new plan or task list, a new subagent, another row id (a new
 * task, or the strip appearing or going), or the task leaving done (reopened). The same task progressing stays closed.
 */
function unhideOn(draft: Draft, before: CoreState, after: CoreState, closedFor: string): boolean {
  if (draft.type === 'plan' || draft.type === 'spawn' || (draft.type === 'taskList' && draft.list !== null)) return true
  if (shownId(after) !== closedFor) return true

  return before.task?.status === 'done' && after.task?.status !== 'done'
}

/** One timeout per finished task: after doneSeconds the finished bar leaves. 0 keeps it until the next message. */
function armDoneTimer($: EngineInterface, endedAt: number, now: number): void {
  cancelDoneTimer()
  if (settings.doneMs <= 0) return
  doneTimer = $.clock.after(Math.max(endedAt + settings.doneMs - now, 0), () => {
    doneTimer = null
    dismissDone($)
  })
}

function cancelDoneTimer(): void {
  if (doneTimer !== null) {
    doneTimer.cancel()
    doneTimer = null
  }
}

/** Reactions to a change of the task's "done" state: collapse once, arm or clear the done timeout. */
async function onDoneChange($: EngineInterface, draft: Draft, before: CoreState, after: CoreState, now: number): Promise<void> {
  const was = before.task?.status === 'done'
  const is = after.task?.status === 'done'
  if (is && !was) {
    // The card shrinks to its one line once; the person may open it again afterwards.
    await update($, isExpanded, () => false)
    armDoneTimer($, after.task?.endedAt ?? now, now)
  } else if (!is) {
    cancelDoneTimer()
  } else if (draft.type === 'turnStart' && settings.doneMs <= 0) {
    // doneSeconds 0: the finished bar stays until the next message.
    dismissDone($)
  }
}

/** One event through read -> reduce -> write. Chain only: call it from inside `enqueue`. */
async function dispatchNow($: EngineInterface, draft: Draft): Promise<void> {
  const at = await $.clock.now()
  const before = await readCore($)
  const after = reduce(before, { ...draft, at })
  if (after === before) return
  await writeCore($, before, after)
  syncTimer($, after)
  syncMotion($, after)
  // Tool labels and stall ticks are transient: not worth a store write.
  // New work brings a closed bar back (see unhideOn).
  const closedFor = await read($, hiddenFor)
  if (closedFor !== null && unhideOn(draft, before, after, closedFor)) await update($, hiddenFor, () => null)
  const droppedTask = before.task !== null && after.task === null
  if ((draft.type !== 'tool' || droppedTask) && draft.type !== 'tick') await persist($, await currentSessionId($), after)
  await onDoneChange($, draft, before, after, at)
}

function dispatch($: EngineInterface, draft: Draft): Promise<void> {
  return enqueue(() => dispatchNow($, draft))
}

/**
 * The task tools that change the session's list from the main session. A sub-agent's TaskCreate and TaskUpdate
 * reach the list through the `taskCalls` of its `Agent` result instead.
 */
const MAIN_LIST_TOOLS: ReadonlySet<string> = new Set(['mcp__ccd_turn__update_plan', 'mcp__ccd_turn__wrap_up', 'TodoWrite', 'TaskCreate', 'TaskUpdate'])
/** The task-list tools whose transcript row is the host's own card (wrap_up writes the recap, not the list, so it stays). */
const TASK_CARD_TOOLS: ReadonlySet<string> = new Set([...MAIN_LIST_TOOLS].filter(tool => tool !== 'mcp__ccd_turn__wrap_up'))

/** Reads the list inside the chain, so two quick task calls never work from the same stale list, and dispatches the result. */
function applyToList($: EngineInterface, compute: (prev: TaskListState | null) => TaskListUpdate): Promise<void> {
  return enqueue(async () => {
    const next = compute((await readCore($)).taskList ?? null)
    if (next === 'unchanged') return
    await dispatchNow($, { type: 'taskList', list: next, fallbackTitle: MESSAGES[settings.lang].tasks })
  })
}

/**
 * Ends a background task row (shell command or Monitor) by its task id: a notification, TaskStop, or a list check.
 * An id that is no task row of ours (a subagent, which agent.report ends, or a task from before the mod) is left alone.
 */
function settleTask($: EngineInterface, id: string, status: TaskOutcome): Promise<void> {
  return enqueue(async () => {
    const row = (await readCore($)).agents.find(agent => agent.agentId === id)
    if (row?.taskKind === undefined) return
    await dispatchNow($, { type: 'report', agentId: id, status })
  })
}

/** The engine's agent list as the reducer takes it: ids it still runs, and this session's subagents (teammates are not tasks of the bar). */
type AgentListing = { alive: string[]; listed: ListedAgent[] }

const STATE_OF: Readonly<Record<string, ListedAgent['state']>> = {
  pending: 'running',
  running: 'running',
  paused: 'running',
  completed: 'completed',
  failed: 'failed',
  killed: 'stopped',
}

/** A missing or failing `$.agent.list` is reported once per load, not on every call. */
let listErrorReported = false

/**
 * Reads `$.agent.list()`. Alive = task status pending, running or paused (a subagent that ended is
 * 'completed'/'failed'/'killed'; `status` alone would call a paused or waiting one dead). A teammate
 * is never listed as an agent of the bar. Null when the list is missing or fails: the error is
 * recorded (the toast only the first time) and the caller keeps what it has.
 */
async function listAgents($: EngineInterface): Promise<AgentListing | null> {
  try {
    const list = await $.agent.list()
    const alive: string[] = []
    const listed: ListedAgent[] = []
    for (const info of list) {
      const state = STATE_OF[info.taskStatus]
      if (state === 'running') alive.push(info.id)
      if (info.kind !== 'local_agent' || state === undefined) continue
      listed.push({
        id: info.id,
        description: info.description,
        subagentType: info.type,
        state,
        startedAt: typeof info.startTime === 'number' && info.startTime > 0 ? info.startTime : 0,
      })
    }

    return { alive, listed }
  } catch (error) {
    await report($, 'agent.list', error, listErrorReported)
    listErrorReported = true

    return null
  }
}

/**
 * Layer 2 (model reporting): the session's /phasebar-report override when there is one, else the
 * setting. The reporting tool and rule text (next step) ask this and nothing else.
 */
export async function reportingEnabled($: EngineInterface): Promise<boolean> {
  return effectiveReporting(settings.reporting, await read($, reportingOverride))
}

/**
 * Keeps the model's `progress` tool in step with `reportingEnabled`: registered while on, taken off the
 * tool list (`dispose`) while off. Serialized, so quick toggles end in the right state.
 */
function syncReportTool($: EngineInterface): Promise<void> {
  const run = toolChain.then(async () => {
    const on = await reportingEnabled($)
    if (on && reportTool === null) {
      reportTool = await $.tool.register({
        name: TOOL_NAME,
        description: TOOL_DESCRIPTION,
        inputSchema: TOOL_SCHEMA,
        isDeferred: false,
        title: 'Progress',
      })
    } else if (!on && reportTool !== null) {
      const held = reportTool
      reportTool = null
      await held.dispose()
    }
  })
  // The caller's `safely` reports a failure of `run`; the chain itself must go on after one.
  toolChain = run.then(
    () => undefined,
    () => undefined,
  )

  return run
}

/** One call of the model's `progress` tool: returns the one line the model reads. Never throws. */
async function runReportTool($: EngineInterface, input: unknown): Promise<string> {
  try {
    if (!(await reportingEnabled($))) return 'error: progress reporting is off'
    const parsed = parseReport(input)
    if (!parsed.ok) return parsed.error
    const { call } = parsed
    if (call.kind === 'create') {
      // An unfinished task is only revised (shared step titles), never replaced by the model.
      const problem = checkModelPlan((await coreNow($)).task, call.plan)
      if (problem !== null) return problem
      await dispatch($, { type: 'modelPlan', plan: call.plan })
      await dispatch($, { type: 'modelStep', action: { kind: 'start' } })
    } else {
      const problem = checkModelAction((await coreNow($)).task, call.action)
      if (problem !== null) return problem
      await dispatch($, { type: 'modelStep', action: call.action })
    }
    const { doneSteps, totalSteps } = progress((await coreNow($)).task)

    return `ok · ${doneSteps}/${totalSteps}`
  } catch (error) {
    await report($, 'progress tool', error)

    return 'error: phasebar failed'
  }
}

/** /phasebar: shows a closed bar; says so when it already shows or when there is no bar to show. */
async function runProgress($: EngineInterface): Promise<string> {
  let text: string = MESSAGES[settings.lang].reply.nothing
  await enqueue(async () => {
    // The engine's list is the truth: pick up agents that began while the mod was off, drop ghosts.
    const listing = await listAgents($)
    if (listing !== null) {
      const known = await readCore($)
      const unknown = listing.listed.some(a => a.state === 'running' && !known.agents.some(row => row.agentId === a.id))
      // The agent list holds no background task: those rows are never ghosts of it.
      const ghosts = known.agents.some(row => row.status === 'running' && row.taskKind === undefined && !listing.alive.includes(row.agentId))
      if (unknown || ghosts || listing.listed.some(a => a.state !== 'running' && known.agents.some(row => row.agentId === a.id && row.status === 'running'))) {
        await dispatchNow($, { type: 'restore', alive: listing.alive, resumed: false, listed: listing.listed })
      }
    }
    const core = await readCore($)
    if (core.task === null && stripText(core, true, settings.lang) === null) return
    if ((await read($, hiddenFor)) === null) {
      text = MESSAGES[settings.lang].reply.showing

      return
    }
    await update($, hiddenFor, () => null)
    text = MESSAGES[settings.lang].reply.shown
  })

  return text
}

/** /phasebar-clear: removes task and agents (engine `clear`, persisted) and stops the done timeout and both timers. */
async function runClear($: EngineInterface): Promise<string> {
  await dispatch($, { type: 'clear' })
  cancelDoneTimer()
  stopTick()
  stopMotion()

  return MESSAGES[settings.lang].reply.cleared
}

/** /phasebar-report: flips the effective reporting value for this session and keeps it for a resume. */
async function runReport($: EngineInterface): Promise<string> {
  let on = false
  await enqueue(async () => {
    on = !(await reportingEnabled($))
    await update($, reportingOverride, () => on)
    await saveOverride($, await currentSessionId($), on)
  })
  await safely($, 'reporting tool', () => syncReportTool($))

  return on ? MESSAGES[settings.lang].reply.reportOn : MESSAGES[settings.lang].reply.reportOff
}

export const register: Register = (on, options) => {
  settings = readSettings(options)
  chain = Promise.resolve()
  cache = null
  listErrorReported = false
  timer = null
  sessionId = null
  lastWaiting = false
  doneTimer = null
  motionTimer = null
  terminalMounted = false
  motionSlow = false
  // A reload drops the old copy's registration along with its hooks; the new copy registers again at session.start.
  reportTool = null
  toolChain = Promise.resolve()

  // Only our own names: a matcher on `command` leaves every other command untouched. A failure is
  // reported and the command falls through to what was there.
  on('command.run', { command: 'phasebar' }, async ($, e, next) => {
    try {
      return { text: await runProgress($) }
    } catch (error) {
      await report($, '/phasebar', error)

      return next(e)
    }
  })
  on('command.run', { command: 'phasebar-clear' }, async ($, e, next) => {
    try {
      return { text: await runClear($) }
    } catch (error) {
      await report($, '/phasebar-clear', error)

      return next(e)
    }
  })
  on('command.run', { command: 'phasebar-report' }, async ($, e, next) => {
    try {
      return { text: await runReport($) }
    } catch (error) {
      await report($, '/phasebar-report', error)

      return next(e)
    }
  })

  on('session.start', async ($, e, next) => {
    const ran = await next(e)
    await safely($, 'command.register', async () => {
      for (const command of commandList(settings.lang)) await $.command.register({ name: command.name, description: command.description })
    })
    await safely($, 'reporting', async () => {
      // A resumed session keeps its /phasebar-report choice; the atom already holds it after a hot reload.
      if ((await read($, reportingOverride)) === null) {
        const stored = await loadOverride($, await currentSessionId($))
        if (stored !== null) await update($, reportingOverride, () => stored)
      }
    })
    await safely($, 'reporting tool', () => syncReportTool($))
    await safely($, 'session.start', () =>
      enqueue(async () => {
        // Reload from the atoms: a real start or resume must not trust a cache from before.
        cache = null
        const held = await readCore($)
        let base = held
        let resumed = false
        if (held.task === null) {
          const stored = parseStored(await $.store.get(`session:${await currentSessionId($)}`))
          if (stored !== null) {
            base = stored
            resumed = true
          }
        }
        // Resume: no agent of the stored state survives unless the engine lists it. Hot reload: the
        // atoms survived and so did the background agents; reconcile those that ended in the gap. Agents the
        // list runs that the state never saw (the mod was off when they spawned) join through the spawn path.
        const listing = await listAgents($)
        const keep = resumed ? [] : base.agents.filter(a => a.status === 'running').map(a => a.agentId)
        if (listing === null && base.task === null && base.agents.length === 0) return
        if (listing !== null && base.task === null && base.agents.length === 0 && listing.listed.every(a => a.state !== 'running')) return
        const restored = reduce(base, {
          type: 'restore',
          at: await $.clock.now(),
          alive: listing?.alive ?? keep,
          resumed,
          ...(listing === null ? {} : { listed: listing.listed }),
        })
        await writeCore($, held, restored)
        syncTimer($, restored)
        syncMotion($, restored)
        // A finished bar that was left behind goes once its doneSeconds are over (no collapse: that is for the transition).
        if (restored.task?.status === 'done') armDoneTimer($, restored.task.endedAt ?? 0, await $.clock.now())
        await persist($, await currentSessionId($), restored)
      }),
    )

    return ran
  })

  on('tool.call', async ($, e, next) => {
    const needsPerson = e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode'
    const label = toolLabel(e.tool, { filePath: Reflect.get(e, 'file_path'), command: Reflect.get(e, 'command') })
    // Fire and forget: the tool call never waits on the mod. Both dispatches are queued here, before
    // `next` runs, so the "waiting" flag is always on the chain ahead of the "no longer waiting" one below.
    const own = MAIN_LIST_TOOLS.has(e.tool) || e.tool === 'Agent' || e.tool === TOOL_FULL_NAME
    void safely($, 'tool.call', () => dispatch($, e.agentId === undefined ? { type: 'tool', label, ...(own ? { own } : {}) } : { type: 'tool', agentId: e.agentId, label }))
    if (needsPerson) void safely($, 'tool.call', () => dispatch($, { type: 'awaitingInput', on: true }))

    const ran = await next(e).finally(async () => {
      if (needsPerson) await safely($, 'tool.call', () => dispatch($, { type: 'awaitingInput', on: false }))
    })

    if (e.tool === 'ExitPlanMode' && ran.deny === undefined && ran.isError !== true) {
      await safely($, 'plan', async () => {
        const text = planTextOf(ran.result)
        const plan = text === null ? null : parsePlan(text)
        if (plan !== null) await dispatch($, { type: 'plan', plan })
      })
    }

    if (ran.deny === undefined && ran.isError !== true) {
      const tool: string = e.tool
      if (MAIN_LIST_TOOLS.has(tool) && e.agentId === undefined) {
        const { tool: _tool, agentId: _agent, ...input } = e as Record<string, unknown>
        void _tool
        void _agent
        await safely($, 'taskList', () => applyToList($, prev => applyTaskListResult(prev, tool, input, ran.result)))
      } else if (tool === 'Agent') {
        const calls = readTaskCalls(ran.result)
        if (calls.length > 0) await safely($, 'taskList', () => applyToList($, prev => applyTaskCalls(prev, calls)))
      }
      // A command run in the background (or a Monitor) is a row and a segment like an agent; TaskStop / KillShell ends one.
      const started = startedTask(tool, e, ran.result)
      if (started !== null) {
        await safely($, 'background task', () =>
          dispatch($, { type: 'spawn', agentId: started.id, description: started.description, subagentType: started.kind, taskKind: started.kind }),
        )
      }
      const stopped = stoppedTaskId(tool, e)
      if (stopped !== null) await safely($, 'background task', () => settleTask($, stopped, 'stopped'))
    }

    return ran
  })

  // Layer 2. The tool serves its own calls at `tool.call` (ahead of the permission check: a progress note
  // must never open a dialog). Off: `tool.offer` keeps it from every model and refuses a stray call.
  on('tool.call', { tool: TOOL_FULL_NAME }, async ($, e) => {
    const text = e.agentId === undefined ? await runReportTool($, e) : 'error: progress is for the main session'

    return { result: text }
  })
  on('tool.offer', { tool: TOOL_FULL_NAME }, async ($, e, next) => {
    try {
      return { isOffered: e.agentId === undefined && (await reportingEnabled($)) }
    } catch (error) {
      await report($, 'tool.offer', error)

      return next(e)
    }
  })
  // The rule text joins the system prompt only while reporting is on; any failure leaves the sections as they were.
  on('prompt.compose', async ($, e, next) => {
    const ran = await next(e)
    try {
      if (!(await reportingEnabled($))) return ran

      return { sections: [...ran.sections.filter(section => section.id !== SECTION_ID), { id: SECTION_ID, text: RULE_TEXT, scope: 'session' }] }
    } catch (error) {
      await report($, 'prompt.compose', error)

      return ran
    }
  })

  on('agent.spawn', async ($, e, next) => {
    const ran = await next(e)
    // A resume (SendMessage to a finished subagent) runs under the id it had: it maps onto the existing row.
    const agentId = e.resume?.agentId ?? ran.agentId
    if (ran.deny === undefined && agentId !== undefined) {
      await safely($, 'agent.spawn', () =>
        dispatch($, {
          type: 'spawn',
          agentId,
          description: e.description,
          subagentType: e.subagentType,
          ...(ran.model !== undefined && ran.model !== '' ? { model: ran.model } : {}),
        }),
      )
    }

    return ran
  })

  on('agent.report', async ($, e, next) => {
    const ran = await next(e)
    await safely($, 'agent.report', () => dispatch($, { type: 'report', agentId: e.agentId, status: e.status }))

    return ran
  })

  // A background task's end arrives as a notification prompt (origin `task-notification`) naming the task and how it ended.
  // The prompt itself is never touched: the hook reads it, then passes it on unchanged.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'task-notification') {
      await safely($, 'task notification', async () => {
        for (const ended of endedTasks(e.text)) await settleTask($, ended.id, ended.outcome)
      })
    }

    return next(e)
  })

  // The Stop hook's input lists the background work still in flight: the one list of tasks the engine gives a mod.
  // It catches a task whose notification was missed (the mod was off, a restart) and one that started while the mod was off.
  on('classic.Stop', async ($, e, next) => {
    const ran = await next(e)
    await safely($, 'background tasks', async () => {
      const tasks = inFlightTasks(Reflect.get(e, 'background_tasks'))
      if (tasks !== null) await dispatch($, { type: 'bgTasks', tasks })
    })

    return ran
  })

  on('turn.start', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined) await safely($, 'turn.start', () => dispatch($, { type: 'turnStart' }))

    return ran
  })

  on('turn.complete', async ($, e, next) => {
    const ran = await next(e)
    if (e.agentId === undefined) {
      await safely($, 'turn.complete', () => dispatch($, { type: 'turnComplete', isAborted: e.isAborted }))
    }

    return ran
  })

  // One model request. Its stream (thinking, text, tool arguments) is the proof the model works: while chunks arrive
  // the bar is never stalled (see `streams`). The main request also names the session's model, which can change with /model.
  // The chunks pass through untouched.
  on('turn.step', async function* ($, e, next) {
    const key = `${e.turnId}:${e.index}`
    const stream = { quiet: 0 }
    streams.set(key, stream)
    if (e.agentId === undefined && e.model !== '' && e.model !== lastMainModel) {
      lastMainModel = e.model
      await safely($, 'turn.step', () => dispatch($, { type: 'mainModel', model: e.model }))
    }
    try {
      for await (const chunk of next(e)) {
        stream.quiet = 0
        yield chunk
      }
    } finally {
      streams.delete(key)
    }
  })

  // The session's own "waiting on the person" state: permission prompts, questions, dialogs.
  on('session.state', async ($, e, next) => {
    const ran = await next(e)
    const waiting = e.status === 'waiting'
    if (waiting !== lastWaiting) {
      lastWaiting = waiting
      await safely($, 'session.state', () => dispatch($, { type: 'awaitingInput', on: waiting }))
    }

    return ran
  })

  // The host's own task-list card: hidden (an empty Box) while the option is on. Errored, interrupted and expanded rows
  // (ctrl+o, --verbose) and every other tool pass untouched; any failure leaves the row as it was.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    try {
      const props = e.props
      if (!settings.hideTaskCard || !TASK_CARD_TOOLS.has(props.tool)) return next(e)
      if (props.isErrored || props.isInterrupted || props.isExpanded === true) return next(e)
      const { Box } = $.ui.resolve(e)

      return <Box />
    } catch (error) {
      await report($, 'tool card', error)

      return next(e)
    }
  })

  // Desktop and terminal: the compact row. Every other surface: the temporary one-line summary.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    let row: RenderElement | null = null
    try {
      if ((await read($, hiddenFor)) !== null) {
        if (e.surface === 'terminal') {
          terminalMounted = false
          stopMotion()
        }
      } else {
        const held = await readAtoms($)
        // showAgents off: no agent row, no step-row agent info, no "N agents" suffix, on any surface.
        // The strip text is worked out first, from the full agent list (with showAgents off it is only the count).
        const activity = stripText(held, settings.showAgents, settings.lang)
        const core = { ...held, agents: settings.showAgents ? held.agents : [], activity }
        if (e.surface === 'desktop') {
          row = await desktopRow($, e, core)
        } else if (e.surface === 'terminal') {
          row = await terminalBandRow($, e, core)
        } else {
          const line = summaryLine(core, settings.lang)
          if (line !== null) {
            const { Text } = $.ui.resolve(e)
            row = <Text>{line}</Text>
          }
        }
      }
    } catch (error) {
      const now = await $.clock.now()
      if (now - lastRenderErrorAt >= RENDER_ERROR_GAP_MS) {
        lastRenderErrorAt = now
        await report($, 'render', error)
      }
    }

    return row ?? next(e)
  })
}

/** Without a plan the row shows the activity strip, but only while there is an activity to show. */
function rowTask(core: CoreState, now: number, lang: Lang): Task | null {
  return (
    core.task ??
    (core.activity === null
      ? null
      : { id: 'activity', title: MESSAGES[lang].session, phases: [], status: 'noPlan', startedAt: stripStartedAt(core, now) })
  )
}

/**
 * When the strip's clock starts: the first running agent's start (the title names the agent, the time is its time, as a
 * task bar shows the time since its work began), so it does not restart with every event or redraw. Without a running agent
 * (main-session work) the current turn's start, else the last event.
 */
function stripStartedAt(core: CoreState, now: number): number {
  const starts = core.agents.filter(agent => agent.status === 'running' && agent.startedAt > 0).map(agent => agent.startedAt)
  if (starts.length > 0) return Math.min(...starts)
  if (core.turnStartedAt !== undefined && core.turnStartedAt > 0) return core.turnStartedAt

  return core.lastEventAt > 0 ? core.lastEventAt : now
}

async function terminalBandRow(
  $: EngineInterface,
  e: RenderInput<'AbovePrompt', 'terminal'>,
  core: CoreState,
): Promise<RenderElement | null> {
  const now = await $.clock.now()
  const task = rowTask(core, now, settings.lang)
  if (task === null) return null
  const expanded = await read($, isExpanded)
  // The terminal is the only surface that animates from here: mark it mounted and start or stop the frame timer.
  terminalMounted = true
  syncMotion($, core)
  const frame = settings.shimmer && isLive(core) ? await read($, motionFrame) : undefined

  const el = $.ui.resolve(e)
  const columns = e.props.bodyColumns > 0 ? e.props.bodyColumns : DEFAULT_COLUMNS
  const { Box, Text } = el
  const compact = terminalRow(el, task, core.agents, {
    now,
    columns: e.props.bodyColumns,
    activity: core.activity,
    collapsed: !expanded,
    expanded,
    lang: settings.lang,
    ...(frame === undefined ? {} : { frame }),
    onCollapse: () => {
      void safely($, 'collapse', async () => {
        await update($, isExpanded, current => !current)
      })
    },
    onClose: () => {
      void safely($, 'close', async () => {
        await update($, hiddenFor, () => task.id)
      })
    },
  })
  if (!expanded) return compact

  return (
    <Box key="progress-block" flexDirection="column">
      {compact}
      <Box key="divider" flexShrink={0}>
        <Text dimColor wrap="clip">
          {'─'.repeat(columns)}
        </Text>
      </Box>
      {terminalExpandedView(el, task, core.agents, { now, lang: settings.lang })}
    </Box>
  )
}

async function desktopRow(
  $: EngineInterface,
  e: RenderInput<'AbovePrompt', 'desktop'>,
  core: CoreState,
): Promise<RenderElement | null> {
  const now = await $.clock.now()
  const task = rowTask(core, now, settings.lang)
  if (task === null) return null
  const expanded = await read($, isExpanded)
  const columns = e.props.bodyColumns
  const rowWidth = columns > 0 ? Math.min(Math.max(columns * PX_PER_CELL, 320), 960) : DEFAULT_ROW_WIDTH

  const el = $.ui.resolve(e)
  const { Box } = el
  const compact = compactRow(el, task, core.agents, {
    now,
    rowWidth,
    shimmer: settings.shimmer,
    theme: 'auto',
    activity: core.activity,
    collapsed: !expanded,
    expanded,
    lang: settings.lang,
    onCollapse: () => {
      void safely($, 'collapse', async () => {
        await update($, isExpanded, current => !current)
      })
    },
    onClose: () => {
      void safely($, 'close', async () => {
        await update($, hiddenFor, () => task.id)
      })
    },
  })

  if (!expanded) return compact

  // BoxProps has a full border only (no single side), so the divider is a dim outline round the detail.
  return (
    <Box key="progress-block" flexDirection="column" gap="xs">
      {compact}
      <Box key="divider" flexDirection="column" borderStyle="single" borderDimColor paddingLeft={1} paddingRight={1}>
        {expandedView(el, task, core.agents, { now, theme: 'auto', lang: settings.lang })}
      </Box>
    </Box>
  )
}
