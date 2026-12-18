import { clean } from './format'

// Pure parsing of the session's task list from the model's own tool calls (0 extra tokens).
// No engine, no `$`: the caller feeds tool name + input (+ result for TaskCreate) and gets the new list.

export type TaskStatus = 'pending' | 'active' | 'done'

export type TaskItem = { id?: string; title: string; status: TaskStatus }

export type TaskListState = { items: TaskItem[]; title?: string }

/** `'unchanged'`: this call says nothing about the list. `null`: the list is gone (empty TodoWrite). */
export type TaskListUpdate = TaskListState | null | 'unchanged'

export const MAX_TASK_ITEMS = 50

type Obj = Record<string, unknown>

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStr(value: unknown): value is string {
  return typeof value === 'string'
}

/** in_progress is active, completed is done, pending is pending; anything else is not a status. */
function mapStatus(value: unknown): TaskStatus | undefined {
  if (value === 'in_progress') return 'active'
  if (value === 'completed') return 'done'
  if (value === 'pending') return 'pending'

  return undefined
}

function withItems(prev: TaskListState | null, items: TaskItem[], title: string | undefined = prev?.title): TaskListState {
  return title === undefined ? { items } : { items, title }
}

/** Reads `[{content,status}]`; one bad entry makes the whole list malformed (undefined). Empty titles are dropped. */
function readEntries(value: unknown): TaskItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items: TaskItem[] = []
  for (const entry of value as unknown[]) {
    if (!isObj(entry) || !isStr(entry['content'])) return undefined
    const status = mapStatus(entry['status'])
    if (status === undefined) return undefined
    const title = clean(entry['content'])
    if (title !== '') items.push({ title, status })
  }

  return items
}

function isIndexList(value: unknown, size: number): value is number[] {
  return Array.isArray(value) && (value as unknown[]).every(n => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= size)
}

function updatePlan(prev: TaskListState | null, input: Obj): TaskListUpdate {
  let state: TaskListState | null = prev
  let touched = false

  if (input['items'] !== undefined) {
    const items = readEntries(input['items'])
    if (items === undefined || items.length === 0) return 'unchanged'
    const intro = isStr(input['intro']) ? clean(input['intro']) : ''
    state = withItems(prev, items.slice(0, MAX_TASK_ITEMS), intro !== '' ? intro : prev?.title)
    touched = true
  }

  const hasDone = input['done'] !== undefined
  const hasStart = input['start'] !== undefined
  if (input['advance'] === true || hasDone || hasStart) {
    if (state === null || state.items.length === 0) return 'unchanged'
    const size = state.items.length
    const items = state.items.map(item => ({ ...item }))
    if (input['advance'] === true) {
      const active = items.findIndex(item => item.status === 'active')
      if (active >= 0) items[active] = { ...items[active]!, status: 'done' }
      const next = items.findIndex(item => item.status === 'pending')
      if (next >= 0) items[next] = { ...items[next]!, status: 'active' }
    }
    if (hasDone) {
      if (!isIndexList(input['done'], size)) return 'unchanged'
      for (const n of input['done']) items[n - 1] = { ...items[n - 1]!, status: 'done' }
    }
    if (hasStart) {
      const start = input['start']
      if (typeof start !== 'number' || !isIndexList([start], size)) return 'unchanged'
      // One active step at a time: a started step takes over from any other active one.
      for (let i = 0; i < items.length; i += 1) {
        if (items[i]!.status === 'active') items[i] = { ...items[i]!, status: 'pending' }
      }
      items[start - 1] = { ...items[start - 1]!, status: 'active' }
    }
    state = withItems(state, items)
    touched = true
  }

  return touched ? state : 'unchanged'
}

function wrapUp(prev: TaskListState | null): TaskListUpdate {
  if (prev === null || prev.items.every(item => item.status === 'done')) return 'unchanged'

  return withItems(prev, prev.items.map(item => ({ ...item, status: 'done' as const })))
}

function todoWrite(prev: TaskListState | null, input: Obj): TaskListUpdate {
  const items = readEntries(input['todos'])
  if (items === undefined) return 'unchanged'
  // Claude Code itself clears the list when it is written empty.
  if (items.length === 0) return Array.isArray(input['todos']) && (input['todos'] as unknown[]).length === 0 ? null : 'unchanged'

  return withItems(prev, items.slice(0, MAX_TASK_ITEMS))
}

function taskUpdate(prev: TaskListState | null, input: Obj): TaskListUpdate {
  const id = input['taskId']
  if (prev === null || !isStr(id)) return 'unchanged'
  const index = prev.items.findIndex(item => item.id === id)
  if (index < 0) return 'unchanged'

  if (input['status'] === 'deleted') {
    const items = prev.items.filter((_, i) => i !== index)

    return items.length === 0 ? null : withItems(prev, items)
  }
  const current = prev.items[index]!
  const status = input['status'] === undefined ? current.status : mapStatus(input['status'])
  const subject = isStr(input['subject']) ? clean(input['subject']) : ''
  if (status === undefined) return 'unchanged'
  const title = subject !== '' ? subject : current.title
  if (status === current.status && title === current.title) return 'unchanged'
  const items = prev.items.slice()
  items[index] = { id, title, status }

  return withItems(prev, items)
}

/**
 * Applies a tool call (name + input as the model wrote it) to the list.
 * TaskCreate returns 'unchanged' here: its id exists only in the tool result, see `applyTaskListResult`.
 */
export function applyTaskListCall(prev: TaskListState | null, tool: string, input: unknown): TaskListUpdate {
  if (!isObj(input)) return 'unchanged'
  switch (tool) {
    case 'mcp__ccd_turn__update_plan':
      return updatePlan(prev, input)
    case 'mcp__ccd_turn__wrap_up':
      return wrapUp(prev)
    case 'TodoWrite':
      return todoWrite(prev, input)
    case 'TaskUpdate':
      return taskUpdate(prev, input)
    default:
      return 'unchanged'
  }
}

function resultTask(result: unknown): { id: string; subject?: string } | undefined {
  let value: unknown = result
  if (isStr(value)) {
    const text: string = value
    try {
      value = JSON.parse(text) as unknown
    } catch {
      // Not JSON: a sub-agent's task call carries plain result text ("Task #3 created successfully: ...").
      const found = /^Task #([^\s:]+) created/.exec(text.trim())

      return found?.[1] === undefined ? undefined : { id: found[1] }
    }
  }
  if (!isObj(value) || !isObj(value['task']) || !isStr(value['task']['id']) || value['task']['id'] === '') return undefined
  const subject = value['task']['subject']

  return isStr(subject) ? { id: value['task']['id'], subject } : { id: value['task']['id'] }
}

/** True when a TaskUpdate result (object or its JSON text) says `success: true`. */
function updateSucceeded(result: unknown): boolean {
  let value: unknown = result
  if (isStr(value)) {
    try {
      value = JSON.parse(value) as unknown
    } catch {
      return false
    }
  }

  return isObj(value) && value['success'] === true
}

function createTask(prev: TaskListState | null, input: unknown, result: unknown): TaskListUpdate {
  const task = resultTask(result)
  if (task === undefined) return 'unchanged'
  const subject = isObj(input) && isStr(input['subject']) ? input['subject'] : (task.subject ?? '')
  const title = clean(subject)
  if (title === '') return 'unchanged'
  const items = prev?.items ?? []
  if (items.some(item => item.id === task.id) || items.length >= MAX_TASK_ITEMS) return 'unchanged'

  return withItems(prev, [...items, { id: task.id, title, status: 'pending' }])
}

/**
 * TaskCreate: the new task's id is only in the result (`{task:{id,subject}}`, object or its JSON text), so the item
 * is added here: pending, titled by the input's subject (else the result's). TaskUpdate counts only when the result
 * says `success: true`. Every other tool defers to `applyTaskListCall`.
 */
export function applyTaskListResult(prev: TaskListState | null, tool: string, input: unknown, result: unknown): TaskListUpdate {
  if (tool === 'TaskCreate') return createTask(prev, input, result)
  if (tool === 'TaskUpdate' && !updateSucceeded(result)) return 'unchanged'

  return applyTaskListCall(prev, tool, input)
}

/** One entry of an `Agent` tool result's `taskCalls` (only calls that succeeded are listed). */
export type TaskCall = { name: string; input: unknown; result: unknown }

/** Reads `taskCalls` off an `Agent` tool result; entries of the wrong shape are skipped. */
export function readTaskCalls(result: unknown): TaskCall[] {
  if (!isObj(result) || !Array.isArray(result['taskCalls'])) return []
  const calls: TaskCall[] = []
  for (const entry of result['taskCalls'] as unknown[]) {
    if (isObj(entry) && isStr(entry['name'])) calls.push({ name: entry['name'], input: entry['input'], result: entry['result'] })
  }

  return calls
}

/**
 * Applies a sub-agent's task calls in order. They are listed only when they succeeded, so a TaskUpdate needs no
 * `success` check here. 'unchanged' when no call changed the list.
 */
export function applyTaskCalls(prev: TaskListState | null, calls: readonly TaskCall[]): TaskListUpdate {
  let state: TaskListState | null = prev
  let changed = false
  for (const call of calls) {
    const next = call.name === 'TaskCreate' ? createTask(state, call.input, call.result) : applyTaskListCall(state, call.name, call.input)
    if (next === 'unchanged') continue
    state = next
    changed = true
  }

  return changed ? state : 'unchanged'
}
