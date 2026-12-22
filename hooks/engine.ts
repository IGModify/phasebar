import type { AgentRow, Attempt, EarlyReport, Step, StepStatus, Task, TaskStatus } from '../types'
import type { ParsedPlan } from './plan'
import type { TaskListState } from './taskList'

// Pure state engine. No I/O, no clock, no try/catch: the hook layer catches and reports errors.

export type CoreState = {
  task: Task | null
  agents: AgentRow[]
  lastEventAt: number
  activity: string | null
  /** Reports that arrived before their spawn (session-only, never restored); applied when the spawn lands. */
  earlyReports?: EarlyReport[]
  /** The session's task list (the default source of the bar); absent or null when there is none. */
  taskList?: TaskListState | null
  /** When the current main turn started (ms); the strip's clock and its relevance cut. Absent before the first turn start. */
  turnStartedAt?: number
  /** The main session's model as the last model request named it (changes with /model); absent before the first request. */
  mainModel?: string
}

/** One subagent of this session as the engine's list shows it (the caller leaves teammates out). */
export type ListedAgent = {
  id: string
  description: string
  subagentType: string
  state: 'running' | 'completed' | 'failed' | 'stopped'
  /** Start time in ms; 0 or less when the list gives none. */
  startedAt: number
}

/** One running background task (shell command or Monitor) as the engine's own list of in-flight work shows it. */
export type ListedTask = {
  id: string
  kind: 'shell' | 'monitor'
  description: string
}

const EARLY_REPORT_CAP = 20
/** Finished agent rows kept that belong to no step (agents of a session without a task); the oldest go first. */
const UNBOUND_FINISHED_CAP = 20

/** Drops the oldest finished rows that no step claimed, past the cap; running rows and step rows stay. */
function capUnbound(agents: AgentRow[]): AgentRow[] {
  const unbound = agents.filter(agent => agent.status !== 'running' && agent.stepId === undefined)
  if (unbound.length <= UNBOUND_FINISHED_CAP) return agents
  const drop = new Set(unbound.slice(0, unbound.length - UNBOUND_FINISHED_CAP))

  return agents.filter(agent => !drop.has(agent))
}

export type CoreEvent =
  | { type: 'plan'; plan: ParsedPlan; at: number }
  /** The task list changed; `null` = it is gone. `fallbackTitle` names a list that has no title (the localized "Tasks"). */
  | { type: 'taskList'; list: TaskListState | null; fallbackTitle?: string; at: number }
  /** `taskKind`: a background task (shell command, Monitor) joins the rows like an agent; its id is the task id. */
  | { type: 'spawn'; agentId: string; description: string; subagentType: string; taskKind?: 'shell' | 'monitor'; model?: string; at: number }
  | { type: 'report'; agentId: string; status: 'completed' | 'failed' | 'stopped'; at: number }
  /** `own`: a call of the task list's own tools (or the Agent tool): not new work, so it leaves a done task alone. */
  | { type: 'tool'; agentId?: string; label: string; own?: boolean; at: number }
  | { type: 'turnStart'; at: number }
  | { type: 'turnComplete'; isAborted: boolean; at: number }
  | { type: 'awaitingInput'; on: boolean; at: number }
  /** The main session's model, as a model request names it; only a change matters. */
  | { type: 'mainModel'; model: string; at: number }
  /** `listed`: the engine's own agent list; a running one the state lacks is added, a running row it shows ended is settled by it. */
  | { type: 'restore'; at: number; alive: string[]; resumed: boolean; listed?: ListedAgent[] }
  /** `isDismissal`: a finished bar leaving by itself, which keeps the rows still running; the person's own clear drops them all. */
  | { type: 'clear'; isDismissal?: boolean; at: number }
  /** The engine's list of tasks still in flight at a turn's end: a running one the state lacks is added, a running row it no longer lists is settled as stopped. */
  | { type: 'bgTasks'; tasks: ListedTask[]; at: number }
  | { type: 'modelStep'; action: ModelAction; at: number }
  | { type: 'modelPlan'; plan: ParsedPlan; at: number }

/** Layer 2: what the model's `progress` tool does to the steps of the current task. */
export type ModelAction =
  | { kind: 'start' }
  | { kind: 'next' }
  | { kind: 'finish' }
  | { kind: 'set'; step: string | number; status: 'active' | 'done' | 'failed' }

/** The agent id the attempts of main-session (layer 2) work are logged under. */
export const MAIN_AGENT = 'main'

export type Progress = {
  doneSteps: number
  totalSteps: number
  /** 1-based phase of the active step (else the first unfinished, else the last phase). 0 without a task. */
  phaseIndex: number
  phaseCount: number
  /** 1-based overall index of the active step, else of the last done step, else 0. */
  stepIndex: number
}

export function initialState(): CoreState {
  return { task: null, agents: [], lastEventAt: 0, activity: null }
}

const COMBINING_MARKS = /[̀-ͯ]/g

/** Trim, collapse whitespace, strip emphasis/backticks, Turkish-safe case folding, drop diacritics. */
export function normalizeTitle(text: string): string {
  const plain = text
    .replace(/[`*]+/g, '')
    .replace(/~~/g, '')
    .replace(/(^|[^\w])_+|_+(?=[^\w]|$)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  // Fold the dotted/dotless i family by hand: toLocaleLowerCase('tr') may lack locale data.
  const folded = plain.replace(/[İIı]/g, 'i').toLowerCase()

  return folded.normalize('NFD').replace(COMBINING_MARKS, '')
}

function allSteps(task: Task): Step[] {
  return task.phases.flatMap(phase => phase.steps)
}

export function activeStep(task: Task | null): Step | null {
  if (task === null) return null

  return allSteps(task).find(step => step.status === 'active') ?? null
}

/**
 * Next step still to be started: the first pending or errored step in plan order, else the
 * first step that is active but not done. Null when every step is done.
 */
export function nextOpenStep(task: Task | null): Step | null {
  if (task === null) return null
  const steps = allSteps(task)

  return (
    steps.find(step => step.status === 'pending' || step.status === 'error') ??
    steps.find(step => step.status !== 'done') ??
    null
  )
}

/** Real elapsed time: length of the union of the attempts' intervals (running ones end at `now`). */
export function stepDurationMs(step: Step, now: number): number {
  const spans = (step.attemptLog ?? [])
    .map(attempt => ({ from: attempt.startedAt, to: attempt.endedAt ?? now }))
    .filter(span => span.to > span.from)
    .sort((x, y) => x.from - y.from)
  let total = 0
  let curFrom = 0
  let curTo = 0
  let open = false
  for (const span of spans) {
    if (open && span.from <= curTo) {
      curTo = Math.max(curTo, span.to)
      continue
    }
    if (open) total += curTo - curFrom
    curFrom = span.from
    curTo = span.to
    open = true
  }

  return open ? total + (curTo - curFrom) : total
}

export function progress(task: Task | null): Progress {
  if (task === null) return { doneSteps: 0, totalSteps: 0, phaseIndex: 0, phaseCount: 0, stepIndex: 0 }
  const steps = allSteps(task)
  const doneSteps = steps.filter(step => step.status === 'done').length
  const active = steps.findIndex(step => step.status === 'active')
  let lastDone = -1
  steps.forEach((step, i) => {
    if (step.status === 'done') lastDone = i
  })
  const stepIdx = active !== -1 ? active : lastDone

  return {
    doneSteps,
    totalSteps: steps.length,
    phaseIndex: phaseIndexOf(task, active) + 1,
    phaseCount: task.phases.length,
    stepIndex: stepIdx + 1,
  }
}

/** 0-based phase index for the active step; falls back to the first unfinished step, then the last phase. */
function phaseIndexOf(task: Task, activeFlat: number): number {
  const steps = allSteps(task)
  let flat = activeFlat
  if (flat === -1) flat = steps.findIndex(step => step.status !== 'done')
  if (flat === -1) return Math.max(task.phases.length - 1, 0)
  let seen = 0
  for (let p = 0; p < task.phases.length; p++) {
    seen += task.phases[p]?.steps.length ?? 0
    if (flat < seen) return p
  }

  return Math.max(task.phases.length - 1, 0)
}

function mapSteps(task: Task, fn: (step: Step) => Step): Task {
  return { ...task, phases: task.phases.map(phase => ({ ...phase, steps: phase.steps.map(fn) })) }
}

function allDone(task: Task): boolean {
  const steps = allSteps(task)

  return steps.length > 0 && steps.every(step => step.status === 'done')
}

/**
 * True when every step is done but an agent (bound or not) is still running: the task is not finished yet.
 * Its status stays running (or yourTurn per the usual overlays) and turns done when the last agent reports.
 * There is no timeout: a running agent or background task is work, however quiet it is.
 */
export function waitingOnAgents(task: Task | null, agents: AgentRow[]): boolean {
  return task !== null && task.status !== 'done' && allDone(task) && runsAgent(agents)
}

/**
 * True while a subagent runs. A background task (shell command, Monitor) is not one: it may run for the whole session
 * (a dev server), so it never holds a finished task open or takes the turn from the person; its row and segment stay.
 */
export function runsAgent(agents: AgentRow[]): boolean {
  return agents.some(agent => agent.status === 'running' && agent.taskKind === undefined)
}

const AGENT_STEP_STATUS: Record<AgentRow['status'], StepStatus> = { running: 'active', completed: 'done', failed: 'error', stopped: 'pending' }

/** One agent as a bar step (running = active, completed = done, failed = error, stopped = faint). */
export function agentStep(agent: AgentRow): Step {
  return { id: `agent:${agent.agentId}`, title: agent.description, status: AGENT_STEP_STATUS[agent.status], startedAt: agent.startedAt, ...(agent.endedAt === undefined ? {} : { endedAt: agent.endedAt }) }
}

/**
 * Agent rows that draw an extra bar segment: bound to no step, in start order. A background task from before this task
 * (a dev server) is a row of the list only: it may never end, so its segment would keep the bar from ever filling.
 */
export function segmentAgents(task: Task, agents: AgentRow[]): AgentRow[] {
  return agents.filter(agent => agent.stepId === undefined && (agent.taskKind === undefined || agent.startedAt >= task.startedAt)).sort((x, y) => x.startedAt - y.startedAt)
}

/**
 * The task as the bar draws it: one extra segment per unbound agent of this task, appended as a last phase
 * (so the phase gap separates it from the steps). Running = active, completed = done, failed = error, stopped = faint.
 * For the bar and the n/m count only; the engine's own task (status, waiting rules) is never changed.
 */
export function withAgentSegments(task: Task, agents: AgentRow[]): Task {
  if (task.status === 'noPlan' || allSteps(task).length === 0) return task
  const extra = segmentAgents(task, agents)
  if (extra.length === 0) return task
  const steps = extra.map(agentStep)

  return { ...task, phases: [...task.phases, { title: 'Agents', steps }] }
}

function withoutTool(row: AgentRow): AgentRow {
  const { currentTool: _dropped, ...rest } = row
  void _dropped

  return rest
}

/** The rows that outlive their task: the ones still running, bound to no step of it any more. */
function carriedOver(agents: AgentRow[]): AgentRow[] {
  return agents
    .filter(agent => agent.status === 'running')
    .map(agent => {
      const { stepId: _step, ...rest } = agent
      void _step

      return rest
    })
}

function withoutOverlay(task: Task, key: 'awaiting' | 'turnEnd'): Task {
  const copy: Task = { ...task }
  delete copy[key]

  return copy
}

/**
 * A stored task as this version knows it; an up-to-date one is returned untouched. 'stalled' (status or flag) is running now,
 * and the done steps an older version kept, flagged, after a revision left them out are gone.
 */
export function upgradeTask(task: Task | null): Task | null {
  if (task === null) return null
  const old = task as { status: string; stalled?: unknown }
  let out = task
  if (old.status === 'stalled' || 'stalled' in old) {
    const { stalled: _stalled, ...rest } = old
    void _stalled
    out = { ...(rest as unknown as Task), status: old.status === 'stalled' ? 'running' : task.status }
  }
  if (!allSteps(out).some(step => 'removedInRevision' in step)) return out
  const phases = out.phases
    .map(phase => ({ ...phase, steps: phase.steps.filter(step => !('removedInRevision' in step)) }))
    .filter(phase => phase.steps.length > 0)

  return { ...out, phases }
}

/**
 * Task status is never set directly by events; it is derived here from steps, agents and the
 * overlay flags (awaiting, turnEnd). Precedence, highest first:
 * done > awaitingInput > error > yourTurn/paused > running.
 * - yourTurn: the main turn ended AND no agent runs. While an agent runs the turn is not the person's (Claude
 *   continues when it reports), so the status stays running; the turnEnd flag is kept, and the
 *   last report settles it to yourTurn (or done). A new main turn clears the flag. 'paused' (aborted) is unaffected.
 * - done: every step is done and no agent is running. Drops all overlays. Not terminal: an agent running while the task
 *   is done (a spawn after the finish, or stored state) reopens it as running (waiting on agents) until the last report.
 * - error: some step is 'error' and no running agent is attached to it. Not sticky: a retry
 *   that starts makes the step active again, so the status falls back to running.
 */
function settle(current: Task, agents: AgentRow[], at: number): Task {
  let task = current
  if (task.status === 'done') {
    if (!runsAgent(agents)) return task
    // Reopen: an agent runs while the task shows done (spawned after the finish, or a stored/resumed done task).
    // Steps stay done, so the row shows the waiting state; the last report settles it to done again with a new endedAt.
    const { endedAt: _ended, ...open } = task
    void _ended
    task = { ...open, status: 'running' }
  }
  if (allDone(task) && !runsAgent(agents)) {
    return { ...withoutOverlay(withoutOverlay(task, 'awaiting'), 'turnEnd'), status: 'done', endedAt: at }
  }
  const hasError = allSteps(task).some(
    step => step.status === 'error' && !agents.some(agent => agent.stepId === step.id && agent.status === 'running'),
  )
  let status: TaskStatus = 'running'
  if (task.awaiting === true) status = 'awaitingInput'
  else if (hasError) status = 'error'
  else if (task.turnEnd === 'paused' || (task.turnEnd === 'yourTurn' && !runsAgent(agents))) status = task.turnEnd

  return status === task.status ? task : { ...task, status }
}

function newTask(plan: ParsedPlan, at: number): Task {
  return {
    id: `task-${at}`,
    title: plan.fullTitle,
    phases: plan.phases.map((phase, p) => ({
      title: phase.title,
      steps: phase.steps.map((step, s): Step => ({ id: step.id !== '' ? step.id : `p${p}s${s}`, title: step.title, status: 'pending' })),
    })),
    status: 'running',
    startedAt: at,
  }
}

function sharesTitle(task: Task, plan: ParsedPlan): boolean {
  const old = new Set(allSteps(task).map(step => normalizeTitle(step.title)))

  return plan.phases.some(phase => phase.steps.some(step => old.has(normalizeTitle(step.title))))
}

// Revision: phases and order come from the new plan. A new step whose normalized title matches an
// old one (each old step used at most once, first come first served) keeps that old step whole,
// including its id. Unmatched new steps get fresh ids; unmatched old steps are dropped, done ones too: the bar, the list and
// the count show the current plan only. The finished agents of a dropped done step go with it.
function revise(task: Task, agents: AgentRow[], plan: ParsedPlan, at: number): { task: Task; agents: AgentRow[] } {
  const pool = allSteps(task)
  const used = new Set(pool.map(step => step.id))
  const taken = new Set<string>()
  const kept = new Set<string>()
  let added = 0

  const phases = plan.phases.map((phase, p) => ({
    title: phase.title,
    steps: phase.steps.map((parsed, s): Step => {
      const key = normalizeTitle(parsed.title)
      const old = pool.find(step => !taken.has(step.id) && normalizeTitle(step.title) === key)
      if (old) {
        taken.add(old.id)
        kept.add(old.id)

        return old
      }
      added++
      let id = `p${p}s${s}`
      for (let n = 1; used.has(id); n++) id = `p${p}s${s}-${n}`
      used.add(id)

      return { id, title: parsed.title, status: 'pending', addedInRevision: at }
    }),
  }))

  const next: Task = { ...task, phases }
  if (added > 0) next.addedBadge = { count: added, at }
  else delete next.addedBadge
  const goneDone = new Set(pool.filter(step => step.status === 'done' && !kept.has(step.id)).map(step => step.id))
  const nextAgents = agents.filter(agent => agent.status === 'running' || agent.stepId === undefined || !goneDone.has(agent.stepId)).map(agent => {
    if (agent.stepId === undefined || kept.has(agent.stepId)) return agent
    const { stepId: _dropped, ...rest } = agent
    void _dropped

    return rest
  })

  return { task: next, agents: nextAgents }
}

const DEFAULT_LIST_TITLE = 'Tasks'

function sameList(a: TaskListState | null | undefined, b: TaskListState | null | undefined): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

function listPlan(list: TaskListState, fallback: string): ParsedPlan {
  const title = list.title ?? fallback

  return { title, fullTitle: title, phases: [{ title, steps: list.items.map(item => ({ id: '', title: item.title })) }] }
}

/**
 * Brings the steps' statuses in line with the list, item by item (steps in list order).
 * A done step stays done. Active starts a main-session attempt, done closes it. Pending takes an active step back only
 * when no sub-agent is still running on it.
 */
function applyListStatuses(task: Task, list: TaskListState, at: number): Task {
  const items = list.items
  let index = 0

  return mapSteps(task, step => {
    const item = items[index]
    index += 1
    if (item === undefined || step.status === 'done') return step
    if (item.status === 'done') return closeStep(step, 'done', at)
    if (item.status === 'active') return step.status === 'active' ? step : startStep(step, at)
    if (step.status !== 'active') return step
    if ((step.attemptLog ?? []).some(a => a.status === 'running' && a.agentId !== MAIN_AGENT)) return step
    const attemptLog = (step.attemptLog ?? []).map((a): Attempt => (a.status === 'running' ? { ...a, status: 'stopped', endedAt: at } : a))

    return { ...step, status: 'pending', attemptLog }
  })
}

function onTaskList(state: CoreState, event: Extract<CoreEvent, { type: 'taskList' }>): CoreState {
  const { list } = event
  const task = state.task
  if (list === null || list.items.length === 0) {
    const bare: CoreState = { ...state, taskList: null }
    if (task === null || task.source !== 'taskList' || task.status === 'done') return bare

    return { ...bare, task: null, agents: carriedOver(state.agents), activity: null }
  }
  if (task !== null && task.source === 'taskList' && task.status === 'done' && sameList(state.taskList, list)) return state

  const plan = listPlan(list, event.fallbackTitle ?? DEFAULT_LIST_TITLE)
  let next: { task: Task; agents: AgentRow[] }
  if (task !== null && task.status !== 'done' && sharesTitle(task, plan)) {
    const revised = revise(task, state.agents, plan, event.at)
    next = { task: { ...revised.task, title: plan.fullTitle }, agents: revised.agents }
  } else {
    next = { task: newTask(plan, event.at), agents: carriedOver(state.agents) }
  }
  const built = applyListStatuses({ ...next.task, source: 'taskList' }, list, event.at)

  return { ...state, task: built, agents: next.agents, taskList: list, activity: null }
}

function onPlan(state: CoreState, event: Extract<CoreEvent, { type: 'plan' }>): CoreState {
  const task = state.task
  if (task !== null && task.status !== 'done' && sharesTitle(task, event.plan)) {
    const revised = revise(task, state.agents, event.plan, event.at)

    return { ...state, ...revised, activity: null }
  }
  // Otherwise the new plan replaces the task: steps, finished agents and overlays are dropped.
  return { ...state, task: newTask(event.plan, event.at), agents: carriedOver(state.agents), activity: null }
}

type Claim = { step: Step; mode: 'title' | 'order' | 'active' }

function pickStep(task: Task, description: string, byOrder = true): Claim | null {
  const steps = allSteps(task)
  // A step is open for a new attempt when pending or errored.
  const open = steps.filter(step => step.status === 'pending' || step.status === 'error')
  const key = normalizeTitle(description)
  if (key !== '') {
    const matches = (step: Step): boolean => normalizeTitle(step.title) === key
    // Prefer an open step; else join a step already active (parallel attempts). Done steps never match.
    const byTitle = open.find(matches) ?? steps.find(step => step.status === 'active' && matches(step))
    if (byTitle) return { step: byTitle, mode: 'title' }
  }
  // A task-list task: the one active step is what the model is working on and delegating, so the agent joins it.
  // No active step or several: unbound (its own segment). Never a pending or done step.
  if (task.source === 'taskList') {
    const active = steps.filter(step => step.status === 'active')
    const only = active.length === 1 ? active[0] : undefined

    return only === undefined ? null : { step: only, mode: 'active' }
  }
  // Order fallback is only allowed while no agent in this task has matched by title, and never for a
  // task-list task: there the main model drives step status itself, so a helper agent must not claim a step.
  if (byOrder && task.matchMode !== 'title') {
    const first = open[0]
    if (first) return { step: first, mode: 'order' }
  }

  return null
}

/**
 * A spawn for an agent id the state already knows whose row ended is a resume (SendMessage to a finished subagent
 * raises agent.spawn again with the same id): the row runs again with a new startedAt (the header time counts this run),
 * keeping its description. A step it was bound to goes back to active while the task is open (a real rerun, so the
 * attempt count follows nextAttempts); a done task is reopened by settle; a step that is gone leaves the row unbound.
 */
function onResume(state: CoreState, row: AgentRow, event: Extract<CoreEvent, { type: 'spawn' }>): CoreState {
  const { endedAt: _ended, ...rest } = withoutTool(row)
  void _ended
  const resumed: AgentRow = { ...rest, startedAt: event.at, status: 'running' }
  if (event.model !== undefined) resumed.model = event.model
  let task = state.task
  const stepId = row.stepId
  if (stepId !== undefined) {
    const bound = task === null ? undefined : allSteps(task).find(step => step.id === stepId)
    if (task === null || bound === undefined) {
      delete resumed.stepId
    } else if (task.status !== 'done') {
      const attempt: Attempt = { agentId: event.agentId, startedAt: event.at, status: 'running' }
      task = mapSteps(task, step => {
        if (step.id !== stepId) return step
        const { endedAt: _e, ...open } = step
        void _e

        return {
          ...open,
          status: 'active',
          agentId: event.agentId,
          startedAt: step.startedAt ?? event.at,
          attempts: nextAttempts(step),
          attemptLog: [...(step.attemptLog ?? []), attempt],
        }
      })
    }
  }

  return { ...state, task, agents: capUnbound(state.agents.map(agent => (agent.agentId === event.agentId ? resumed : agent))) }
}

function onSpawn(state: CoreState, event: Extract<CoreEvent, { type: 'spawn' }>): CoreState {
  const known = state.agents.find(agent => agent.agentId === event.agentId)
  if (known !== undefined) return known.status === 'running' || event.taskKind !== undefined ? state : onResume(state, known, event)

  let task = state.task
  let stepId: string | undefined
  if (task !== null && task.status !== 'done') {
    // A background task never claims a plan step by order (it is no step's worker); a title match or the list's active step binds it.
    const claim = pickStep(task, event.description, event.taskKind === undefined)
    if (claim) {
      stepId = claim.step.id
      const attempt: Attempt = { agentId: event.agentId, startedAt: event.at, status: 'running' }
      const claimed = mapSteps(task, step => {
        if (step.id !== claim.step.id) return step
        const { endedAt: _e, ...rest } = step
        void _e

        return {
          ...rest,
          status: 'active',
          agentId: event.agentId,
          startedAt: step.startedAt ?? event.at,
          attempts: nextAttempts(step),
          attemptLog: [...(step.attemptLog ?? []), attempt],
        }
      })
      task = { ...claimed, matchMode: claim.mode === 'title' ? 'title' : claim.mode === 'active' ? claimed.matchMode : (claimed.matchMode ?? 'order') }
    }
  }

  const row: AgentRow = {
    agentId: event.agentId,
    description: event.description,
    subagentType: event.subagentType,
    startedAt: event.at,
    status: 'running',
  }
  if (event.taskKind !== undefined) row.taskKind = event.taskKind
  if (event.model !== undefined) row.model = event.model
  if (stepId !== undefined) row.stepId = stepId

  const spawned: CoreState = { ...state, task, agents: capUnbound([...state.agents, row]) }
  const early = state.earlyReports?.find(item => item.agentId === event.agentId)
  if (early === undefined) return spawned

  // The report beat its spawn: settle it now, through the normal report path.
  const rest = (state.earlyReports ?? []).filter(item => item.agentId !== event.agentId)
  const { earlyReports: _drop, ...bare } = spawned
  void _drop
  const settled = onReport(bare, { type: 'report', agentId: early.agentId, status: early.status, at: early.at })

  return rest.length > 0 ? { ...settled, earlyReports: rest } : settled
}

function onReport(state: CoreState, event: Extract<CoreEvent, { type: 'report' }>): CoreState {
  const row = state.agents.find(agent => agent.agentId === event.agentId)
  if (row === undefined) {
    // Spawn not seen yet (its hook awaits the tool first): remember the report for onSpawn.
    const held = (state.earlyReports ?? []).filter(item => item.agentId !== event.agentId)
    const earlyReports = [...held, { agentId: event.agentId, status: event.status, at: event.at }].slice(-EARLY_REPORT_CAP)

    return { ...state, earlyReports }
  }
  // A task row a list check settled as stopped (it was no longer listed) takes the real outcome when its notification arrives.
  const lateOutcome = row.taskKind !== undefined && row.status === 'stopped' && event.status !== 'stopped'
  if (row.status !== 'running' && !lateOutcome) return state

  const agents = state.agents.map(agent =>
    agent.agentId === event.agentId ? { ...withoutTool(agent), status: event.status, endedAt: event.at } : agent,
  )
  let task = state.task
  if (task !== null && row.stepId !== undefined && row.status === 'running') {
    const stepId = row.stepId
    task = mapSteps(task, step => {
      if (step.id !== stepId) return step
      const attemptLog = (step.attemptLog ?? []).map(a =>
        a.agentId === event.agentId && a.status === 'running' ? { ...a, status: event.status, endedAt: event.at } : a,
      )
      const updated: Step = { ...step, attemptLog }
      // A background task ending is not its step's outcome: the step keeps what the model reports (only the attempt closes).
      if (step.status === 'done' || row.taskKind !== undefined) return updated
      // A task list says itself when its item is done: a helper ending is not that. Only an agent named as the item is its worker.
      if (event.status === 'completed' && state.task?.source === 'taskList' && normalizeTitle(row.description) !== normalizeTitle(step.title)) return updated
      // The step is done with its last agent: while another one still works on it, it stays active. Finishing also
      // closes the main session's attempt, whose time would otherwise go on counting on a finished step.
      if (event.status === 'completed') {
        return attemptLog.some(a => a.status === 'running' && a.agentId !== MAIN_AGENT) ? updated : closeStep(updated, 'done', event.at)
      }
      // A failed attempt only errors the step when no other attempt is still running.
      const otherRunning = attemptLog.some(a => a.status === 'running')

      return otherRunning ? updated : { ...updated, status: 'error', endedAt: event.at }
    })
  }

  // A finished unbound row counts against the cap as soon as it finishes (the bar draws one segment per row).
  return { ...state, task, agents: capUnbound(agents) }
}

/** A step by 1-based index, or by title (normalized exact match, else the one step whose title contains it). */
export function findStep(task: Task, ref: string | number): Step | null {
  const steps = allSteps(task)
  if (typeof ref === 'number') return Number.isInteger(ref) ? (steps[ref - 1] ?? null) : null
  const text = ref.trim()
  if (/^\d+$/.test(text)) return steps[Number(text) - 1] ?? null
  const key = normalizeTitle(text)
  if (key === '') return null
  const exact = steps.find(step => normalizeTitle(step.title) === key)
  if (exact !== undefined) return exact
  const partial = steps.filter(step => normalizeTitle(step.title).includes(key))

  return partial.length === 1 ? (partial[0] ?? null) : null
}

/**
 * Layer 2 create: no task or a finished one is replaced; an unfinished task is revised when the plan shares
 * a step title with it, else left alone (the reason is returned, one line for the model).
 */
export function checkModelPlan(task: Task | null, plan: ParsedPlan): string | null {
  if (task === null || task.status === 'done' || sharesTitle(task, plan)) return null
  const { doneSteps, totalSteps } = progress(task)

  return `error: a bar is already tracked (${doneSteps}/${totalSteps}); use {next:true} or {step, status}`
}

/** A short reason why the action cannot apply to this task, or null when it can. */
export function checkModelAction(task: Task | null, action: ModelAction): string | null {
  if (task === null) return 'error: no task yet, create one with title and phases'
  if (task.status === 'done') return 'error: task already done'
  if (action.kind !== 'set') return null
  const step = findStep(task, action.step)
  if (step === null) return 'error: unknown step'
  // A done step stays done: the fill never goes back (only a revision that adds steps or leaves done ones out lowers it).
  if (step.status === 'done' && action.status !== 'done') return 'error: step already done'

  return null
}

/**
 * The attempt count after a new attempt claims the step. Only a step that ended (failed, or done) and runs again
 * is a retry; joining a step that is already active (an agent bound to the main session's step, parallel agents)
 * or starting a pending one is the same attempt, so the count never drops below 1 and never shows a false retry.
 */
function nextAttempts(step: Step): number {
  const n = step.attempts ?? 0

  return step.status === 'error' || step.status === 'done' ? n + 1 : Math.max(n, 1)
}

function startStep(step: Step, at: number): Step {
  const { endedAt: _e, ...rest } = step
  void _e
  const attempt: Attempt = { agentId: MAIN_AGENT, startedAt: at, status: 'running' }

  return {
    ...rest,
    status: 'active',
    startedAt: step.startedAt ?? at,
    attempts: nextAttempts(step),
    attemptLog: [...(step.attemptLog ?? []), attempt],
  }
}

function closeStep(step: Step, outcome: 'done' | 'error', at: number): Step {
  const attemptLog = (step.attemptLog ?? []).map((a): Attempt =>
    a.agentId === MAIN_AGENT && a.status === 'running' ? { ...a, status: outcome === 'done' ? 'completed' : 'failed', endedAt: at } : a,
  )

  return { ...step, status: outcome, startedAt: step.startedAt ?? at, endedAt: at, ...(attemptLog.length > 0 ? { attemptLog } : {}) }
}

function onModelStep(state: CoreState, event: Extract<CoreEvent, { type: 'modelStep' }>): CoreState {
  const before = state.task
  if (before === null || before.status === 'done' || checkModelAction(before, event.action) !== null) return state
  const { action, at } = event
  const replace = (task: Task, id: string, fn: (step: Step) => Step): Task => mapSteps(task, step => (step.id === id ? fn(step) : step))
  // The next step still to begin; one that is already active is never started twice.
  const begin = (task: Task): Task => {
    const target = nextOpenStep(task)

    return target === null || target.status === 'active' ? task : replace(task, target.id, step => startStep(step, at))
  }
  let task = before
  if (action.kind === 'start') {
    if (!allSteps(task).some(step => step.status === 'active')) task = begin(task)
  } else if (action.kind === 'next') {
    const active = activeStep(task)
    if (active !== null) task = replace(task, active.id, step => closeStep(step, 'done', at))
    task = begin(task)
  } else if (action.kind === 'finish') {
    task = mapSteps(task, step => (step.status === 'done' ? step : closeStep(step, 'done', at)))
  } else {
    const target = findStep(task, action.step)
    if (target !== null) {
      if (action.status === 'active') {
        if (target.status !== 'active') task = replace(task, target.id, step => startStep(step, at))
      } else {
        task = replace(task, target.id, step => closeStep(step, action.status === 'done' ? 'done' : 'error', at))
      }
    }
  }

  return task === before ? state : { ...state, task }
}

/** Drops the task, its agents and the list, keeping the rest of the state. Rows still running stay, unless `all` (the person's own clear). */
function dropTask(state: CoreState, all = false): CoreState {
  const { earlyReports: _drop, taskList: _list, ...bare } = state
  void _drop
  void _list

  return { ...bare, task: null, agents: all ? [] : carriedOver(state.agents), activity: null }
}

function onTool(state: CoreState, event: Extract<CoreEvent, { type: 'tool' }>): CoreState {
  if (event.agentId === undefined) {
    // New work in the main session while a finished task is on screen: the old green bar leaves, the strip shows the work.
    // A running agent keeps the finished task reopened (settle), so only an idle done task goes.
    if (state.task?.status === 'done' && event.own !== true && !runsAgent(state.agents)) return { ...dropTask(state), activity: event.label }

    return state.activity === event.label ? state : { ...state, activity: event.label }
  }
  const id = event.agentId
  const row = state.agents.find(agent => agent.agentId === id)
  if (row === undefined || row.currentTool === event.label) return state

  return { ...state, agents: state.agents.map(agent => (agent.agentId === id ? { ...agent, currentTool: event.label } : agent)) }
}

function onTurnStart(start: CoreState, at: number): CoreState {
  // Without a task the strip shows only the current work: agents that finished in earlier turns are dropped here
  // (running ones stay; a pruned id that is resumed comes back through the spawn path as a new running row).
  const finished = start.task === null && start.agents.some(agent => agent.status !== 'running')
  const state: CoreState = { ...start, turnStartedAt: at, ...(finished ? { agents: start.agents.filter(agent => agent.status === 'running') } : {}) }
  const task = state.task
  // A new turn starts: a finished task does not stay on screen over the new work (a later task list builds a fresh bar).
  if (task !== null && task.status === 'done') return { ...dropTask(state), turnStartedAt: at }
  if (task === null || task.turnEnd === undefined) return { ...state, activity: null }

  return { ...state, task: withoutOverlay(task, 'turnEnd'), activity: null }
}

// A main turn ending never finishes the task ('done' only when the last open step is done).
// Not aborted: the plan still has open steps, so it is the user's turn ('yourTurn').
// Aborted: the user stopped the turn ('paused'); running agents lose their "current tool".
// Both are cleared by the next main turnStart.
function onTurnComplete(state: CoreState, event: Extract<CoreEvent, { type: 'turnComplete' }>): CoreState {
  const agents = event.isAborted
    ? state.agents.map(agent => (agent.status === 'running' ? withoutTool(agent) : agent))
    : state.agents
  const turnEnd: 'paused' | 'yourTurn' = event.isAborted ? 'paused' : 'yourTurn'
  const task = state.task === null || state.task.status === 'done' ? state.task : { ...state.task, turnEnd }

  return { ...state, task, agents, activity: null }
}

function onAwaitingInput(state: CoreState, event: Extract<CoreEvent, { type: 'awaitingInput' }>): CoreState {
  const task = state.task
  if (task === null || task.status === 'done') return state
  if (event.on) return { ...state, task: { ...task, awaiting: true } }

  return { ...state, task: withoutOverlay(task, 'awaiting') }
}

// Reconcile with the engine after a load. `alive` = agent ids the engine still runs.
// Running rows in `alive` are left whole (a later report attaches normally). Other running rows
// become 'stopped' (kept as history; their steps do NOT turn to 'error'), their open attempts close,
// and active steps left with no running attempt go back to 'pending' (attempts kept, still claimable).
// `resumed` (new process, state from the store): also clear activity and give the turn to the
// person ('yourTurn'). Not resumed (hot reload, atoms survived): overlays and activity stay.
function onRestore(start: CoreState, event: Extract<CoreEvent, { type: 'restore' }>): CoreState {
  const listed = event.listed ?? []
  // A row we think runs but the list shows ended: settle it through the normal report path (a finished agent closes its step).
  let state = start
  for (const info of listed) {
    if (info.state === 'running') continue
    if (state.agents.some(agent => agent.agentId === info.id && agent.status === 'running')) {
      state = onReport(state, { type: 'report', agentId: info.id, status: info.state, at: event.at })
    }
  }
  // A running agent of the list that the state never saw (the mod was off when it spawned) takes the spawn path,
  // so it binds to a step by the usual rules (exact title, else the active list step, else its own segment/strip).
  let out = restoreRows(state, event)
  for (const info of listed) {
    if (info.state !== 'running') continue
    // A stored row that ended while the list runs it is a resume: the new run starts now, not at the first start.
    const ended = out.agents.some(agent => agent.agentId === info.id && agent.status !== 'running')
    out = onSpawn(out, {
      type: 'spawn',
      agentId: info.id,
      description: info.description,
      subagentType: info.subagentType,
      at: !ended && info.startedAt > 0 ? info.startedAt : event.at,
    })
  }

  return out
}

/** The list of tasks in flight, taken at a turn's end (see CoreEvent `bgTasks`). */
function onBgTasks(start: CoreState, event: Extract<CoreEvent, { type: 'bgTasks' }>): CoreState {
  const listed = new Set(event.tasks.map(task => task.id))
  let state = start
  for (const row of start.agents) {
    if (row.taskKind !== undefined && row.status === 'running' && !listed.has(row.agentId)) {
      state = onReport(state, { type: 'report', agentId: row.agentId, status: 'stopped', at: event.at })
    }
  }
  for (const info of event.tasks) {
    if (state.agents.some(agent => agent.agentId === info.id)) continue
    state = onSpawn(state, { type: 'spawn', agentId: info.id, description: info.description, subagentType: info.kind, taskKind: info.kind, at: event.at })
  }

  return state
}

function restoreRows(state: CoreState, event: Extract<CoreEvent, { type: 'restore' }>): CoreState {
  const alive = new Set(event.alive)
  // The agent list knows no background task: after a hot reload (not a resume) the running ones are still there.
  const keeps = (agent: AgentRow): boolean => agent.status === 'running' && (alive.has(agent.agentId) || (agent.taskKind !== undefined && !event.resumed))
  const agents = state.agents.map((agent): AgentRow => {
    if (agent.status !== 'running') return agent
    if (keeps(agent)) return agent

    return { ...withoutTool(agent), status: 'stopped', endedAt: event.at }
  })
  const kept = new Set(state.agents.filter(keeps).map(agent => agent.agentId))
  let task = state.task
  if (task !== null) {
    const fixed = mapSteps(task, step => {
      const attemptLog = step.attemptLog?.map((a): Attempt =>
        a.status === 'running' && !kept.has(a.agentId) && !(a.agentId === MAIN_AGENT && !event.resumed)
          ? { ...a, status: 'stopped', endedAt: event.at }
          : a,
      )
      const base: Step = attemptLog === undefined ? step : { ...step, attemptLog }
      const stillRunning = base.attemptLog?.some(a => a.status === 'running') === true

      return base.status === 'active' && !stillRunning ? { ...base, status: 'pending' } : base
    })
    task = event.resumed && fixed.status !== 'done' ? { ...fixed, turnEnd: 'yourTurn' } : fixed
  }

  return { ...state, task, agents, activity: event.resumed ? null : state.activity }
}

function apply(state: CoreState, event: CoreEvent): CoreState {
  switch (event.type) {
    case 'plan':
      // A task list already draws the bar: a plan-mode plan only builds one while there is no list.
      if (state.task?.source === 'taskList' && state.task.status !== 'done') return state
      // A plan that replaces a finished list's bar also forgets that list, so the next list starts fresh.
      return onPlan(state.taskList == null ? state : { ...state, taskList: null }, event)
    case 'taskList':
      return onTaskList(state, event)
    case 'spawn':
      return onSpawn(state, event)
    case 'report':
      return onReport(state, event)
    case 'tool':
      return onTool(state, event)
    case 'turnStart':
      return onTurnStart(state, event.at)
    case 'turnComplete':
      return onTurnComplete(state, event)
    case 'awaitingInput':
      return onAwaitingInput(state, event)
    case 'restore':
      return onRestore(state, event)
    case 'bgTasks':
      return onBgTasks(state, event)
    case 'clear':
      return dropTask(state, event.isDismissal !== true)
    case 'mainModel':
      return event.model === state.mainModel ? state : { ...state, mainModel: event.model }
    case 'modelStep':
      return onModelStep(state, event)
    case 'modelPlan':
      return checkModelPlan(state.task, event.plan) === null ? onPlan(state, { type: 'plan', plan: event.plan, at: event.at }) : state
  }
}

/**
 * Gives the main session's attempts the model that worked them: the running ones always (so a /model change moves
 * the active step along), a just-closed one without a model once. Earlier finished attempts keep the model they had.
 */
function stampMainModel(task: Task, model: string, at: number): Task {
  let changed = false
  const stamp = (attempt: Attempt): Attempt => {
    if (attempt.agentId !== MAIN_AGENT || attempt.model === model) return attempt
    if (attempt.status !== 'running' && !(attempt.model === undefined && attempt.endedAt === at)) return attempt
    changed = true

    return { ...attempt, model }
  }
  const out = mapSteps(task, step => (step.attemptLog === undefined ? step : { ...step, attemptLog: step.attemptLog.map(stamp) }))

  return changed ? out : task
}

export function reduce(state: CoreState, event: CoreEvent): CoreState {
  const next = apply(state, event)
  const stamped = next.task === null || next.mainModel === undefined ? next.task : stampMainModel(next.task, next.mainModel, event.at)
  const task = stamped === null ? null : settle(stamped, next.agents, event.at)

  // A tool call is not a state change of its own: it leaves lastEventAt alone (the other events stamp it), so a call
  // that changes nothing returns the very same state and nothing is written or redrawn.
  const lastEventAt = event.type === 'tool' ? next.lastEventAt : event.at
  if (task === next.task && lastEventAt === next.lastEventAt) return next

  return { ...next, task, lastEventAt }
}
