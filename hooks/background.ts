import type { ListedTask } from './engine'

// Background tasks (shell commands run in the background, Monitor): how a start, an end and the engine's list of
// tasks in flight are read from what the hooks hand over. Pure and defensive: every shape is checked, anything
// unexpected reads as "nothing" (the bar then simply misses that task), never as an error.

/** What the model's tool call started: the task's id, its kind and the row text. */
export type StartedTask = { id: string; kind: 'shell' | 'monitor'; description: string }

/** How a task ended, as the bar's rows know it. */
export type TaskOutcome = 'completed' | 'failed' | 'stopped'

const DESCRIPTION_CAP = 200
// Control characters (C0, DEL, C1) are never shown.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]+/g

function str(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined
}

function field(source: unknown, key: string): unknown {
  return typeof source === 'object' && source !== null ? Reflect.get(source, key) : undefined
}

/** The row text: the call's description, else the command's first non-empty line; one line, capped. */
function rowText(input: unknown): string {
  const described = str(field(input, 'description'))
  const command = str(field(input, 'command'))?.split(/\r?\n/).find(line => line.trim() !== '')
  const text = (described ?? command ?? '').replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()

  return text.length > DESCRIPTION_CAP ? `${text.slice(0, DESCRIPTION_CAP - 1)}…` : text
}

/**
 * The background task a finished tool call started, or null. A Bash call whose result carries `backgroundTaskId`
 * (`run_in_background`, or the person's Ctrl+B) and a Monitor call (its result's `taskId`). A call that ran in the
 * foreground has no id, so it is never a task.
 */
export function startedTask(tool: string, input: unknown, result: unknown): StartedTask | null {
  if (tool === 'Bash') {
    const id = str(field(result, 'backgroundTaskId'))

    return id === undefined ? null : { id, kind: 'shell', description: rowText(input) || id }
  }
  if (tool === 'Monitor') {
    const id = str(field(result, 'taskId'))

    return id === undefined ? null : { id, kind: 'monitor', description: rowText(input) || id }
  }

  return null
}

/** The task id a TaskStop (or the older KillShell) call ends, or null. */
export function stoppedTaskId(tool: string, input: unknown): string | null {
  if (tool !== 'TaskStop' && tool !== 'KillShell') return null

  return str(field(input, 'task_id')) ?? str(field(input, 'shell_id')) ?? null
}

const OUTCOMES: Readonly<Record<string, TaskOutcome>> = {
  completed: 'completed',
  complete: 'completed',
  failed: 'failed',
  error: 'failed',
  killed: 'stopped',
  stopped: 'stopped',
  cancelled: 'stopped',
  canceled: 'stopped',
}

const TAG = (name: string): RegExp => new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`, 'i')
const TASK_ID = TAG('task-id')
const STATUS = TAG('status')

/**
 * The tasks a notification prompt reports as ended. The text holds `<task-id>…</task-id>` and
 * `<status>completed|failed|killed</status>`, in one `<task-notification>` block or several. A block without a known
 * ending status (a Monitor's event line, a progress note) is skipped.
 */
export function endedTasks(text: string): { id: string; outcome: TaskOutcome }[] {
  const blocks = text.match(/<task-notification>[\s\S]*?<\/task-notification>/gi) ?? [text]
  const ended: { id: string; outcome: TaskOutcome }[] = []
  for (const block of blocks) {
    const id = TASK_ID.exec(block)?.[1]
    const status = STATUS.exec(block)?.[1]?.toLowerCase()
    const outcome = status === undefined ? undefined : OUTCOMES[status]
    if (id !== undefined && id !== '' && outcome !== undefined) ended.push({ id, outcome })
  }

  return ended
}

/** The ended tasks of a queued conversation row: only its text blocks that are a notification themselves, not text that quotes one. */
export function queuedEnds(message: unknown): { id: string; outcome: TaskOutcome }[] {
  const content = field(message, 'content')
  const texts = Array.isArray(content) ? (content as unknown[]).map(block => str(field(block, 'text'))) : [str(content)]

  return texts.flatMap(text => (text !== undefined && text.trimStart().startsWith('<task-notification>') ? endedTasks(text) : []))
}

const IN_FLIGHT: ReadonlySet<string> = new Set(['running', 'pending'])

/**
 * The shell and monitor tasks still in flight, from a Stop hook's `background_tasks`. Null when the field is not a
 * list (an engine that gives none: no reconcile). Subagents and workflows are other rows' business, and any other
 * entry is skipped.
 */
export function inFlightTasks(list: unknown): ListedTask[] | null {
  if (!Array.isArray(list)) return null
  const tasks: ListedTask[] = []
  for (const entry of list as unknown[]) {
    const id = str(field(entry, 'id'))
    const type = field(entry, 'type')
    const status = field(entry, 'status')
    if (id === undefined || (type !== 'shell' && type !== 'monitor') || typeof status !== 'string' || !IN_FLIGHT.has(status)) continue
    tasks.push({ id, kind: type, description: rowText(entry) || id })
  }

  return tasks
}
