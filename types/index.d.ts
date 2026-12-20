export type StepStatus = 'pending' | 'active' | 'done' | 'error'

export type TaskStatus =
  | 'noPlan'
  | 'running'
  | 'awaitingInput'
  | 'yourTurn'
  | 'paused'
  | 'error'
  | 'done'

export type AgentStatus = 'running' | 'completed' | 'failed' | 'stopped'

export type Attempt = {
  agentId: string
  startedAt: number
  endedAt?: number
  status: AgentStatus
  /** The main session's model while it worked this attempt (main attempts only; a subagent's model is on its AgentRow). */
  model?: string
}

export type Step = {
  id: string
  title: string
  status: StepStatus
  agentId?: string
  startedAt?: number
  endedAt?: number
  /** Number of agents that claimed this step. */
  attempts?: number
  attemptLog?: Attempt[]
  /** Done step that a later plan revision left out; kept so progress never drops. */
  removedInRevision?: boolean
  /** Timestamp: the step is new in a merged plan revision (set on merge only, never on replace). */
  addedInRevision?: number
}

export type Phase = {
  title: string
  steps: Step[]
}

export type Task = {
  id: string
  title: string
  phases: Phase[]
  status: TaskStatus
  startedAt: number
  endedAt?: number
  addedBadge?: { count: number; at: number }
  /** How agents were matched to steps in this task: 'title' once any title matched, 'order' when only the fallback was used. */
  matchMode?: 'title' | 'order'
  /** Overlay flags; `status` is always derived from steps, agents and these (see engine.ts). */
  awaiting?: boolean
  /** Main turn ended. 'yourTurn' shows as status only while no agent runs (the flag is kept and settles on the last report); a new main turn clears it. */
  turnEnd?: 'yourTurn' | 'paused'
  /** Set only on the agents strip's drawing task (see stripBarTask): its pulse is the calm, slower one. Never stored. */
  calm?: boolean
  /** Where the bar came from: the session task list or a plan-mode plan. Missing means 'plan' (data saved before the task list existed). */
  source?: 'taskList' | 'plan'
}

export type AgentRow = {
  agentId: string
  description: string
  subagentType: string
  /** Set on a background task row (a shell command or a Monitor), which is not a subagent; `subagentType` then holds the same word. */
  taskKind?: 'shell' | 'monitor'
  model?: string
  stepId?: string
  currentTool?: string
  startedAt: number
  endedAt?: number
  status: AgentStatus
}

/** A report that reached the reducer before its spawn (session-only, never persisted). */
export type EarlyReport = { agentId: string; status: 'completed' | 'failed' | 'stopped'; at: number }

declare module 'claude-code' {
  /** The input of the model's `progress` tool (layer 2); hooks/report.ts reads it as unknown and checks it. */
  interface McpToolInputs {
    'mcp__phasebar__progress': {
      title?: string
      phases?: { title: string; steps: string[] }[]
      next?: boolean
      step?: string | number
      status?: 'active' | 'done' | 'failed'
      done?: boolean
    }
  }
  interface PluginState {
    'phasebar': {
      task: Task | null
      agents: AgentRow[]
      lastEventAt: number
      /** When the current main turn started (ms); 0 = none seen. */
      turnStartedAt: number
      /** The main session's model as the last model request named it; '' = not seen yet. */
      mainModel: string
      /** Id of the row the person closed with the x ('activity' for the strip); null while nothing is closed. */
      isHidden: boolean
      isExpanded: boolean
      reportingOverride: boolean | null
      activity: string | null
      earlyReports: EarlyReport[]
      /** The session's task list as last read from the model's own task calls; null when there is none. */
      taskList: { items: { id?: string; title: string; status: 'pending' | 'active' | 'done' }[]; title?: string } | null
      /** Terminal shimmer frame counter: written ~10 times a second, only while the terminal row shows a running task. */
      motionFrame: number
      /** Bumped once a second while a mounted row shows running work, so elapsed times redraw. */
      clockTick: number
      /** Usage meters: the last reading (context percent against the compaction window, plan windows with their reset times). */
      usage: { context: number | null; limits: { kind: string; percent: number; resetsAt?: number }[] }
      /** A compaction started from the Compact now button is running. */
      compacting: boolean
    }
  }
}
