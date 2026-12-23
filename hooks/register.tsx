import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, Timer } from 'claude-code'

import type { AgentRow, EarlyReport, Task } from '../types'
import { endedTasks, inFlightTasks, queuedEnds, startedTask, stoppedTaskId } from './background'
import type { TaskOutcome } from './background'
import { activityLabel, loadContext, loadLimits, loadOverride, parseStored, persist, report, safely, saveContext, saveLimits, saveOverride, stripText, summaryLine, toolLabel } from './bridge'
import { ROW_INSET } from './barSvg'
import { MESSAGES } from './i18n'
import { checkModelAction, checkModelPlan, upgradeTask, progress, reduce, runsAgent } from './engine'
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
import { EMPTY_USAGE, hasMeters, mergeLimits, mergeUsage, metersOf, sameUsage, snapOf } from './usage'
import type { UsageSnap } from './usage'
import { DIVIDER_COLOR, DIVIDER_PX, GAP_HEADER_TO_LIST_PX, GAP_USAGE_TO_HEADER_PX } from './typeScale'
import { desktopUsage, terminalUsage } from './usageRow'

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
 * Whether the person hid the bar with /phasebar. Per session; it stays until /phasebar is typed again (no new work,
 * no timeout brings it back). The old `hiddenFor` key of earlier versions is never read.
 */
const isHidden = atom({ plugin: 'phasebar', key: 'isHidden' } as const, false)
const isExpanded = atom({ plugin: 'phasebar', key: 'isExpanded' } as const, false)
const reportingOverride = atom(
  { plugin: 'phasebar', key: 'reportingOverride' } as const,
  null as boolean | null,
)
const activityRef = { plugin: 'phasebar', key: 'activity' } as const
const activity = atom(activityRef, null as string | null)
/** The last usage reading (context fill, plan windows); written by the measure hook, read by the render. */
const usageAtom = atom({ plugin: 'phasebar', key: 'usage' } as const, EMPTY_USAGE as UsageSnap)
/** A compaction started from the Compact now button is running: the button stays away until it ends. */
const compactingAtom = atom({ plugin: 'phasebar', key: 'compacting' } as const, false)
/** Read only by the terminal render path; the frame timer is its only writer. */
const motionFrameRef = { plugin: 'phasebar', key: 'motionFrame' } as const
const motionFrame = atom(motionFrameRef, 0)
/** Bumped once a second while a mounted row shows running work, so its elapsed times redraw; the clock timer is its only writer. */
const clockTickRef = { plugin: 'phasebar', key: 'clockTick' } as const
const clockTick = atom(clockTickRef, 0)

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
  // Sequential on purpose: the host's docs promise a subscription per `read` made while a render draws, and say nothing of concurrent reads.
  const taskNow = upgradeTask(await read($, task))
  const agentsNow = await read($, agents)
  const lastEventAtNow = await read($, lastEventAt)
  const activityNow = await read($, activity)
  const earlyReportsNow = await read($, earlyReports)
  const taskListNow = await read($, taskList)
  const turnStartedAtNow = await read($, turnStartedAt)
  const mainModelNow = await read($, mainModelAtom)

  return {
    task: taskNow,
    agents: agentsNow,
    lastEventAt: lastEventAtNow,
    activity: activityNow,
    earlyReports: earlyReportsNow,
    taskList: taskListNow,
    ...(turnStartedAtNow > 0 ? { turnStartedAt: turnStartedAtNow } : {}),
    ...(mainModelNow !== '' ? { mainModel: mainModelNow } : {}),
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

  return core.task.status === 'running'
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
let sessionId: string | null = null
/** The settings of this load (see settings.ts); a /config change reloads the module, which reads them again. */
let settings: Settings = readSettings({})
let lastRenderErrorAt = Number.NEGATIVE_INFINITY
let lastWaiting = false
let doneTimer: Timer | null = null
let motionTimer: Timer | null = null
let clockTimer: Timer | null = null
/** The terminal row has rendered and is not hidden: only then does the frame timer run. */
let terminalMounted = false
/** The desktop row has rendered and is not hidden: with running work it needs the clock timer (it has no frame timer). */
let desktopMounted = false
/** The registered `progress` tool while reporting is on; null while it is off (or after a reload, which drops it). */
let reportTool: { dispose: () => Promise<void> } | null = null
let toolChain: Promise<void> = Promise.resolve()
/** The tick counters the two timers write (one set each, no read); a reload starts them at 0. */
let motionCount = 0
let clockCount = 0
/** When the last usage reading ran (ms); a turn end right after a measurement does not read again. */
let lastUsageRefreshAt = Number.NEGATIVE_INFINITY
/** The store held no plan windows when last asked; not asked again until this load saves some. */
let storedLimitsEmpty = false
/** A usage reading within this gap of the last one is skipped at a turn's end (the measure hook reads right after). */
const USAGE_REFRESH_GAP_MS = 1500
/** The last main model dispatched; an unchanged model costs nothing. */
let lastMainModel = ''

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

function stopMotion(): void {
  if (motionTimer !== null) {
    motionTimer.cancel()
    motionTimer = null
  }
}

/**
 * The terminal shimmer's frame timer: runs only while the terminal row is mounted (the desktop animates
 * in CSS and never gets here), the shimmer setting is on and the task is running. Any other
 * state stops it, so an idle session costs nothing.
 */
function syncMotion($: EngineInterface, core: CoreState): void {
  if (!(settings.shimmer && terminalMounted && isLive(core))) return stopMotion()
  if (motionTimer !== null) return
  motionTimer = $.clock.every(FRAME_MS, () => {
    void safely($, 'frame', async () => {
      motionCount = (motionCount + 1) % FRAME_WRAP
      await $.state.set(motionFrameRef, motionCount)
    })
  })
}

function stopClock(): void {
  if (clockTimer !== null) {
    clockTimer.cancel()
    clockTimer = null
  }
}

/**
 * The elapsed-time clock: a once-a-second `clockTick` bump so the durations in a mounted row redraw (a render only
 * re-runs when an atom it read changes). Runs while running work shows on the desktop, or on the terminal with the
 * shimmer off (with it on, the frame timer already redraws every 100 ms). Any other state stops it, so an idle session costs nothing.
 */
function syncClock($: EngineInterface, core: CoreState): void {
  const needed = isLive(core) && (desktopMounted || (terminalMounted && !settings.shimmer))
  if (!needed) return stopClock()
  if (clockTimer !== null) return
  clockTimer = $.clock.every(1000, () => {
    void safely($, 'clock', async () => {
      clockCount = (clockCount + 1) % FRAME_WRAP
      await $.state.set(clockTickRef, clockCount)
    })
  })
}

/**
 * The finished task leaves: the done timeout (or the next message with doneSeconds 0) clears it like /phasebar-clear
 * does, so the next work builds a fresh bar. It never touches the person's /phasebar choice (`isHidden`).
 * Only a task that is still done goes; a reopened one is also spared by `cancelDoneTimer`.
 */
function dismissDone($: EngineInterface): void {
  void safely($, 'done', () =>
    enqueue(async () => {
      if ((await readCore($)).task?.status !== 'done') return
      await dispatchNow($, { type: 'clear', isDismissal: true })
    }),
  )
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
  syncMotion($, after)
  syncClock($, after)
  // Tool labels are transient: not worth a store write.
  const droppedTask = before.task !== null && after.task === null
  if ((draft.type !== 'tool' || droppedTask)) await persist($, await currentSessionId($), after)
  await onDoneChange($, draft, before, after, at)
}

function dispatch($: EngineInterface, draft: Draft): Promise<void> {
  return enqueue(() => dispatchNow($, draft))
}

/** The desktop app's end-of-turn tool: it checks the whole list off. */
const WRAP_UP_TOOL = 'mcp__ccd_turn__wrap_up'
/**
 * The task tools that change the session's list from the main session. A sub-agent's TaskCreate and TaskUpdate
 * reach the list through the `taskCalls` of its `Agent` result instead.
 */
const MAIN_LIST_TOOLS: ReadonlySet<string> = new Set(['mcp__ccd_turn__update_plan', WRAP_UP_TOOL, 'TodoWrite', 'TaskCreate', 'TaskUpdate'])
/** The tool a subagent delivers its report with. */
const HANDBACK_TOOL = 'SubagentHandback'
/** The task-list tools whose transcript row is the host's own card (wrap_up writes the recap, not the list, so it stays). */
const TASK_CARD_TOOLS: ReadonlySet<string> = new Set([...MAIN_LIST_TOOLS].filter(tool => tool !== WRAP_UP_TOOL))

/** Reads the list inside the chain, so two quick task calls never work from the same stale list, and dispatches the result. */
function applyToList($: EngineInterface, compute: (prev: TaskListState | null, core: CoreState) => TaskListUpdate): Promise<void> {
  return enqueue(async () => {
    const core = await readCore($)
    const next = compute(core.taskList ?? null, core)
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

/**
 * Whether the engine still holds the agent: `status` is 'waiting' (on background work it owns, a plan's approval), or
 * 'running' while its task has not ended. `taskStatus` alone would call a waiting one ended, since a subagent that
 * ended its turn is 'completed' there whatever still holds it.
 */
function holdsAgent(info: { status: string; taskStatus: string }): boolean {
  return info.status === 'waiting' || (info.status === 'running' && STATE_OF[info.taskStatus] === 'running')
}

/** True when the engine's list still holds `agentId` (see holdsAgent); false when it does not, or when the list fails (recorded). */
async function stillWorking($: EngineInterface, agentId: string): Promise<boolean> {
  try {
    const info = (await $.agent.list()).find(entry => entry.id === agentId)

    return info !== undefined && info.kind === 'local_agent' && holdsAgent(info)
  } catch (error) {
    await report($, 'agent.list', error, listErrorReported)
    listErrorReported = true

    return false
  }
}

/** A missing or failing `$.agent.list` is reported once per load, not on every call. */
let listErrorReported = false

/** Subagents whose latest tool call is the hand-back: their report is raised from inside that call, while the engine still lists them as running. */
const handedBack = new Set<string>()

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
      const state = info.kind === 'local_agent' && holdsAgent(info) ? 'running' : STATE_OF[info.taskStatus]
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

/** /phasebar: a toggle. Showing -> hides it; hidden -> shows it. With no bar to show it makes the state visible and says so. */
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
    if (core.task === null && stripText(core, true, settings.lang) === null) {
      await update($, isHidden, () => false)

      return
    }
    if (await read($, isHidden)) {
      await update($, isHidden, () => false)
      text = MESSAGES[settings.lang].reply.shown

      return
    }
    await update($, isHidden, () => true)
    text = MESSAGES[settings.lang].reply.hidden
  })

  return text
}

/** /phasebar-clear: removes task and agents (engine `clear`, persisted) and stops the done timeout and both timers. */
async function runClear($: EngineInterface): Promise<string> {
  await dispatch($, { type: 'clear' })
  cancelDoneTimer()
  stopMotion()
  stopClock()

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
  handedBack.clear()
  sessionId = null
  lastWaiting = false
  doneTimer = null
  motionTimer = null
  clockTimer = null
  motionCount = 0
  clockCount = 0
  lastUsageRefreshAt = Number.NEGATIVE_INFINITY
  storedLimitsEmpty = false
  terminalMounted = false
  desktopMounted = false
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
    if (settings.usageMeters) {
      await safely($, 'usage', () => restoreUsage($))
      await safely($, 'usage', () => refreshUsage($))
    }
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
        syncMotion($, restored)
        syncClock($, restored)
        // A finished bar that was left behind goes once its doneSeconds are over (no collapse: that is for the transition).
        if (restored.task?.status === 'done') armDoneTimer($, restored.task.endedAt ?? 0, await $.clock.now())
        await persist($, await currentSessionId($), restored)
      }),
    )

    return ran
  })

  on('tool.call', async ($, e, next) => {
    const needsPerson = e.tool === 'AskUserQuestion' || e.tool === 'ExitPlanMode'
    const hints = { filePath: Reflect.get(e, 'file_path'), command: Reflect.get(e, 'command'), description: Reflect.get(e, 'description') }
    // The strip's title has the room for a sentence; an agent's row writes its tool next to the model, so it keeps the short label.
    const label = e.agentId === undefined ? activityLabel(e.tool, hints) : toolLabel(e.tool, hints)
    // Fire and forget: the tool call never waits on the mod. Both dispatches are queued here, before
    // `next` runs, so the "waiting" flag is always on the chain ahead of the "no longer waiting" one below.
    const own = MAIN_LIST_TOOLS.has(e.tool) || e.tool === 'Agent' || e.tool === TOOL_FULL_NAME
    void safely($, 'tool.call', () => dispatch($, e.agentId === undefined ? { type: 'tool', label, ...(own ? { own } : {}) } : { type: 'tool', agentId: e.agentId, label }))
    if (needsPerson) void safely($, 'tool.call', () => dispatch($, { type: 'awaitingInput', on: true }))
    if (e.agentId !== undefined) {
      if (String(e.tool) === HANDBACK_TOOL) handedBack.add(e.agentId)
      else handedBack.delete(e.agentId)
    }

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
        // A turn that wraps up while a subagent still works is only a pause: the app's own card keeps the list open, and so does the bar.
        await safely($, 'taskList', () =>
          applyToList($, (prev, core) => (tool === WRAP_UP_TOOL && runsAgent(core.agents) ? 'unchanged' : applyTaskListResult(prev, tool, input, ran.result))),
        )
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

  // The host also reports a stop that leaves background work the agent owns running (an interim report: the run resumes
  // and reports again). No field of the report says so; the engine's list does. Such an agent stays running, and its later
  // final report settles it. A list that fails is recorded and the report counts as final, as it always did.
  // A report handed back by the tool is the run's only one and comes before the engine ends the run, so the list is not asked.
  on('agent.report', async ($, e, next) => {
    const ran = await next(e)
    // `stillWorking` records its own failure; the report then goes on as final.
    const interim = !handedBack.delete(e.agentId) && (await stillWorking($, e.agentId).catch(() => false))
    if (!interim) await safely($, 'agent.report', () => dispatch($, { type: 'report', agentId: e.agentId, status: e.status }))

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

  // The engine queues a task's end as a row the moment it happens, whoever started the task. For a task a subagent
  // started this is the only sign: its notification goes to that agent and raises no prompt here.
  on('session.append', { door: 'queue' }, async ($, e, next) => {
    const ran = await next(e)
    if (e.origin.kind === 'engine') {
      await safely($, 'queued notification', async () => {
        for (const ended of queuedEnds(e.message)) await settleTask($, ended.id, ended.outcome)
      })
    }

    return ran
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
      if (settings.usageMeters) {
        await safely($, 'usage', async () => {
          if ((await $.clock.now()) - lastUsageRefreshAt >= USAGE_REFRESH_GAP_MS) await refreshUsage($)
        })
      }
    }

    return ran
  })

  // One model request. The main request names the session's model, which can change with /model.
  // The chunks pass through untouched.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId === undefined && e.model !== '' && e.model !== lastMainModel) {
      lastMainModel = e.model
      await safely($, 'turn.step', () => dispatch($, { type: 'mainModel', model: e.model }))
    }
    for await (const chunk of next(e)) yield chunk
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
  // Settings are the options of this activation (a change reloads the module), so the hook is registered only with the option on.
  if (settings.hideTaskCard) on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    try {
      const props = e.props
      if (!TASK_CARD_TOOLS.has(props.tool)) return next(e)
      if (props.isErrored || props.isInterrupted || props.isExpanded === true) return next(e)
      const { Box } = $.ui.resolve(e)

      return <Box />
    } catch (error) {
      await report($, 'tool card', error)

      return next(e)
    }
  })

  // Usage meters: a reading at the start and after every measurement (a turn's end, a plan window moving a point) and
  // after a compaction. Each hook passes what `next` gave on unchanged; a failed reading is reported and the meters keep
  // their last figures. Not registered with the option off.
  if (settings.usageMeters) {
    on('session.measure', async ($, e, next) => {
      const ran = await next(e)
      await safely($, 'usage', () => refreshUsage($))

      return ran
    })
    on('session.compact', async ($, e, next) => {
      const ran = await next(e)
      await safely($, 'usage', () => refreshUsage($, true))

      return ran
    })
    // The skins mod draws its own usage band as its AbovePrompt row; with the meters on that row is left out of the stack.
    on('ui.render', { component: 'AbovePromptList', plugin: '*' }, async ($, e, next) => {
      try {
        const rows = e.props.rows
        const hide = rows.some(row => row.plugin === 'phasebar') && hasMeters(await read($, usageAtom))
        if (hide) {
          const kept = rows.filter(row => !isSkinsRow(row.plugin))
          if (kept.length !== rows.length) return next({ ...e, props: { ...e.props, rows: kept } })
        }
      } catch (error) {
        await report($, 'band list', error)
      }

      return next(e)
    })
  }

  // Desktop and terminal: the compact row. Every other surface: the temporary one-line summary.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    let row: RenderElement | null = null
    // One clock reading per render: the error gap and the usage meters' countdowns share it.
    const renderNow = await $.clock.now()
    try {
      if (await read($, isHidden)) {
        if (e.surface === 'terminal') {
          terminalMounted = false
          stopMotion()
        } else if (e.surface === 'desktop') {
          desktopMounted = false
        }
        stopClock()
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
      if (renderNow - lastRenderErrorAt >= RENDER_ERROR_GAP_MS) {
        lastRenderErrorAt = renderNow
        await report($, 'render', error)
      }
    }

    const meters = await usageElement($, e, renderNow)
    if (meters === null) return row ?? next(e)
    if (row === null) return meters
    const { Box } = $.ui.resolve(e)

    // One row per plugin: the meters are its first child, directly above the progress row.
    if (e.surface !== 'desktop') {
      return (
        <Box key="phasebar-row" flexDirection="column" gap={0}>
          {meters}
          {row}
        </Box>
      )
    }

    // Desktop: a hairline in the middle of the usage-to-header spacing (half above, half below).
    return (
      <Box key="phasebar-row" flexDirection="column" gap={GAP_USAGE_TO_HEADER_PX / 2 / PX_PER_CELL}>
        {meters}
        <Box key="usage-divider" flexShrink={0} height={DIVIDER_PX / PX_PER_CELL} marginX={ROW_INSET} backgroundColor={DIVIDER_COLOR} />
        {row}
      </Box>
    )
  })
}

/** The skins mod's plugin name as a band row carries it (with or without a marketplace suffix). */
function isSkinsRow(plugin: string): boolean {
  return plugin === 'skins' || plugin.startsWith('skins@')
}

/** Puts the stored figures on the meters at a start: the account's windows, and this session's context fill (none for a session the store has not seen, so /clear starts empty). */
async function restoreUsage($: EngineInterface): Promise<void> {
  const now = await $.clock.now()
  const held = await read($, usageAtom)
  const stored = await loadLimits($, now)
  storedLimitsEmpty = stored.length === 0
  const limits = held.limits.length > 0 ? mergeLimits(stored, held.limits, now) : stored
  const context = await loadContext($, await currentSessionId($))
  const snap: UsageSnap = { context: context?.context ?? null, ...(context?.tokens === undefined ? {} : { tokens: context.tokens, window: context.window }), limits }
  if (!sameUsage(held, snap)) await update($, usageAtom, () => snap)
}

/**
 * Reads the engine's usage figures into the atom; an unchanged reading writes nothing, so nothing redraws. A reading never
 * erases what an earlier one showed: a window or the context fill it leaves out stays (see mergeUsage). `compacted` takes the
 * context as read, empty included. A change is saved: the windows for every session, the context for this one.
 */
async function refreshUsage($: EngineInterface, compacted = false): Promise<void> {
  // A summary breakdown is counted locally; it is asked for only for the compaction window it names.
  const usage = await $.session.usage({ breakdown: 'summary' })
  const now = await $.clock.now()
  lastUsageRefreshAt = now
  const held: UsageSnap = await read($, usageAtom)
  // The stored windows stand in when the atom has none yet (a reading that came before the start hook's restore).
  // An empty store is asked once; saving windows below makes it worth asking again.
  let known: UsageSnap = held
  if (held.limits.length === 0 && !storedLimitsEmpty) {
    const stored = await loadLimits($, now)
    storedLimitsEmpty = stored.length === 0
    known = { ...held, limits: stored }
  }
  const snap = mergeUsage(known, snapOf(usage.context, usage.context.breakdown?.rawMaxTokens, usage.rateLimits), now, compacted)
  if (sameUsage(held, snap)) return
  await update($, usageAtom, () => snap)
  await safely($, 'usage save', async () => {
    if (JSON.stringify(held.limits) !== JSON.stringify(snap.limits)) {
      await saveLimits($, now, snap.limits)
      storedLimitsEmpty = false
    }
    if (held.context !== snap.context || held.tokens !== snap.tokens || held.window !== snap.window) {
      await saveContext($, await currentSessionId($), snap.context === null ? null : { context: snap.context, ...(snap.tokens === undefined ? {} : { tokens: snap.tokens, window: snap.window }) })
    }
  })
}

/**
 * Compact now: the same compaction /compact makes, between turns. A skip or a failure is told; the button comes back.
 * The desktop app drives the engine as an SDK session, where `$.session.compact()` is refused, so there the press runs the
 * /compact command itself; the `session.compact` hook then takes the new reading.
 */
async function runCompact($: EngineInterface, surface: 'desktop' | 'terminal'): Promise<void> {
  // A compaction that ran resets the context: its next reading is taken as it is, empty included. A skipped one changed nothing.
  let compacted = false
  try {
    if (surface === 'desktop') {
      await $.command.run({ command: 'compact' })
      return
    }
    const result = await $.session.compact()
    compacted = result.skip === undefined
    if (result.skip !== undefined) $.ui.toast(`phasebar: ${result.skip}`.slice(0, 160))
  } catch (error) {
    await report($, 'compact', error)
  } finally {
    await safely($, 'usage', async () => {
      await update($, compactingAtom, () => false)
      await refreshUsage($, compacted)
    })
  }
}

/** The usage row for the desktop and the terminal, or null (option off, no reading, other surface, a failure). */
async function usageElement($: EngineInterface, e: RenderInput<'AbovePrompt'>, now: number): Promise<RenderElement | null> {
  if (!settings.usageMeters) return null
  try {
    if (e.surface !== 'desktop' && e.surface !== 'terminal') return null
    const snap = await read($, usageAtom)
    const meters = metersOf(snap, now, settings.lang)
    if (meters.length === 0) return null
    const surface = e.surface
    const canCompact = !e.props.isWorking && !(await read($, compactingAtom))
    const onCompact = (): void => {
      void safely($, 'compact', async () => {
        await update($, compactingAtom, () => true)
        // Work a press starts ends with the press; a timer starts the compaction in a dispatch of its own.
        $.clock.after(1, () => runCompact($, surface))
      })
    }
    // The row's room: the desktop's px as the progress row counts them (no lower bound: a narrow band never overlaps), the terminal's cells.
    const columns = e.props.bodyColumns
    const width = e.surface === 'desktop' ? (columns > 0 ? Math.min(columns * PX_PER_CELL, 960) : DEFAULT_ROW_WIDTH) - 2 * ROW_INSET * PX_PER_CELL : columns > 0 ? columns : DEFAULT_COLUMNS
    const opts = { lang: settings.lang, snap, meters, canCompact, onCompact, width, motion: settings.shimmer }
    if (e.surface === 'desktop') return desktopUsage($.ui.resolve(e), opts)

    return terminalUsage($.ui.resolve(e), opts)
  } catch (error) {
    const now = await $.clock.now()
    if (now - lastRenderErrorAt >= RENDER_ERROR_GAP_MS) {
      lastRenderErrorAt = now
      await report($, 'usage render', error)
    }

    return null
  }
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
  syncClock($, core)
  // Shimmer off: nothing else redraws the row, so the clock tick does.
  if (!settings.shimmer && isLive(core)) await read($, clockTick)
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
  // The desktop animates in CSS but has no frame timer: mark it mounted so the clock timer can tick the durations.
  desktopMounted = true
  syncClock($, core)
  if (isLive(core)) await read($, clockTick)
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
  })

  if (!expanded) return compact

  // The list is flush with the row (no card border or padding): its status marks and titles start where the row's dot
  // and title start (same 12 px mark, same gap), so one column of dots and one column of titles runs down the block.
  return (
    <Box key="progress-block" flexDirection="column" gap={GAP_HEADER_TO_LIST_PX / PX_PER_CELL}>
      {compact}
      {expandedView(el, task, core.agents, { now, theme: 'auto', lang: settings.lang, rowWidth })}
    </Box>
  )
}
