import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { EngineInterface, On } from 'claude-code'

import type { ErrorRecord } from './bridge'

// Shared fixtures of the stub-engine tests: a fixed plan, the band props, an in-memory world beneath
// the mod (clock, store with a readable map, toasts, a switch that makes every state read fail) and
// a few drivers. Not a test file itself; the *.test.ts files import it.

export const PLAN = ['# Login ekle', '', '## Backend', '- Rota oluştur', '- Şema yaz', '', '## Frontend', '- Form çiz'].join('\n')

export const BAND = {
  hasSurvey: false,
  isCollapsed: false,
  isWorking: false,
  maxRows: 6,
  bodyColumns: 100,
  scroll: { offset: 0, bodyRows: 5 },
  view: {},
} as const

export type Surface = 'desktop' | 'terminal' | 'vscode' | 'mobile'

export type World = {
  /** Everything the mod wrote with `$.store.set`, by key. */
  held: Map<string, unknown>
  toasts: string[]
  statuses: string[]
  clock: ReturnType<typeof mock.clock>
  /** Names the mod registered as tools (`$.tool.register`). */
  registered: string[]
  /** While `state` is true every `$.state.get` and `$.state.set` is refused: the mod's own work throws, the store still works. */
  broken: { state: boolean }
  errors: () => ErrorRecord[]
}

export type WorldOptions = {
  now?: number
  sessionId?: string
  /** The store refuses writes to the `errors` key (last-resort path: `$.ui.status`). */
  denyErrorWrites?: boolean
  /** The store refuses writes to `session:*` keys. */
  denySessionWrites?: boolean
  /** What `agent.list` answers; the default is no agent alive. */
  alive?: { id: string; taskStatus: 'pending' | 'running' | 'paused' | 'completed' }[]
  /** Seeded store entries. */
  seed?: Readonly<Record<string, unknown>>
}

/** Registers the world beneath the mod. Call before the first `$` call of a test. */
export function world(on: On, options: WorldOptions = {}): World {
  const held = new Map<string, unknown>(Object.entries(options.seed ?? {}))
  const toasts: string[] = []
  const statuses: string[] = []
  const broken = { state: false }
  const registered: string[] = []
  const clock = mock.clock(on, { now: options.now ?? 1_000 })
  const alive = options.alive ?? []

  on('session.id', () => ({ value: options.sessionId ?? 's1' }))
  on('ui.toast', (_$, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('ui.status', (_$, e) => {
    statuses.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('store.get', (_$, e) => ({ value: held.get(e.key), version: 1 }))
  on('store.set', (_$, e) => {
    if (options.denyErrorWrites === true && e.key === 'errors') return { deny: 'store is full' }
    if (options.denySessionWrites === true && e.key.startsWith('session:')) return { deny: 'disk full' }
    held.set(e.key, e.value)

    return { value: undefined }
  })
  on('store.delete', (_$, e) => {
    held.delete(e.key)

    return { value: { isDeleted: true, version: 1 } }
  })
  on('store.keys', () => ({ value: [...held.keys()] }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }) as never)
  on('agent.list', () => ({
    value: alive.map(item => ({
      id: item.id,
      description: 'd',
      type: 'x',
      status: 'running' as const,
      kind: 'local_agent' as const,
      taskStatus: item.taskStatus,
      label: 'l',
      startTime: 0,
      cwd: '/',
      tokenCount: 0,
      tokenSamples: [],
      hasRow: false,
    })),
  }))
  on('tool.register', (_$, e) => {
    registered.push(e.name)

    return { value: { tool: `mcp__phasebar__${e.name}` } }
  })
  on('state.get', (_$, e, next) => (broken.state ? ({ deny: 'state is gone' } as never) : next(e)))
  on('state.set', (_$, e, next) => (broken.state ? ({ deny: 'state is gone' } as never) : next(e)))

  return {
    held,
    toasts,
    statuses,
    clock,
    registered,
    broken,
    errors: () => {
      const list = held.get('errors')

      return Array.isArray(list) ? (list as ErrorRecord[]) : []
    },
  }
}

/** The bottom answers of the other events, so a test only names the ones it cares about. */
export function bottoms(on: On, plan: { text: string } = { text: PLAN }): void {
  on('session.start', () => ({ cwd: '/' }))
  on('turn.start', () => ({ turnId: 'tt' }))
  on('turn.complete', () => ({ text: '' }))
  on('agent.report', () => ({ text: '' }))
  on('agent.spawn', (_$, e) => ({ agentId: `id-${e.description}`, model: 'sonnet' }))
  on('session.state', () => ({ status: 'busy' }) as never)
  on('tool.call', { tool: 'ExitPlanMode' }, () => ({ result: { plan: plan.text, isAgent: false } }))
}

export const approvePlan = ($: Engine): Promise<unknown> => $.tool.call({ tool: 'ExitPlanMode' })

export const start = ($: Engine): Promise<unknown> => $.session.start({ cwd: '/', surface: null, isInteractive: true })

export const spawn = ($: Engine, description: string): Promise<unknown> =>
  $.agent.spawn({ tool_use_id: description, prompt: 'p', description, subagentType: 'x', parentModel: 'm' } as never)

export const finish = ($: Engine, description: string, status: 'completed' | 'failed' | 'stopped' = 'completed'): Promise<unknown> =>
  $.agent.report({ agentId: `id-${description}`, subagentType: 'x', provider: { plugin: 'x', tier: 'user' }, status, text: '' } as never)

export const endTurn = ($: Engine, isAborted = false): Promise<unknown> =>
  $.turn.complete({ answer: '', durationMs: 1, isAborted, turnId: 't', reason: 'answer' })

// The test runtime has setTimeout; the kit's typings do not declare it.
declare function setTimeout(handler: () => void, ms?: number): unknown

/** Lets work the hooks left running unawaited (fire-and-forget dispatches) settle. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 3; round++) {
    await new Promise<void>(resolve => {
      setTimeout(resolve, 0)
    })
  }
}

/** What a surface draws for the band, as one string (every text and prop of the tree). */
export async function drawnText($: Engine, surface: 'desktop' | 'terminal', props: Record<string, unknown> = {}): Promise<string> {
  const ui = await $.ui.mount({ plugin: 'phasebar', surface, component: 'AbovePrompt', props: { ...BAND, ...props } } as never)
  const text = JSON.stringify(await ui.drawn())
  await ui.unmount()

  return text
}

/** The `[width, height]` of every Svg the desktop row draws (dot, bar), in tree order. */
export async function desktopSvgBoxes($: Engine, props: Record<string, unknown> = {}): Promise<[number, number][]> {
  const ui = await $.ui.mount({ plugin: 'phasebar', surface: 'desktop', component: 'AbovePrompt', props: { ...BAND, ...props } } as never)
  const found = await ui.findAll({ type: 'Svg' })
  await ui.unmount()

  return found.map((svg): [number, number] => [Number(svg.props['width']), Number(svg.props['height'])])
}

export type Fake = {
  $: EngineInterface
  held: Map<string, unknown>
  toasts: string[]
  statuses: string[]
  /** Switches that make one part of the fake refuse, to walk the reporting fallbacks. */
  fail: { toast: boolean; storeGet: boolean; storeSet: boolean; status: boolean }
}

/**
 * A minimal `$` for the helpers that take one (`persist`, `report`): clock, store and the two
 * messages, nothing else. The cast is the one place a test builds an EngineInterface by hand.
 */
export function fakeEngine(now = 1_000): Fake {
  const held = new Map<string, unknown>()
  const toasts: string[] = []
  const statuses: string[] = []
  const fail = { toast: false, storeGet: false, storeSet: false, status: false }
  const parts = {
    clock: { now: async (): Promise<number> => now },
    store: {
      get: async (key: string): Promise<unknown> => {
        if (fail.storeGet) throw new Error('get refused')

        return held.get(key)
      },
      set: async (key: string, value: unknown): Promise<void> => {
        if (fail.storeSet) throw new Error('set refused')
        held.set(key, value)
      },
      delete: async (key: string): Promise<void> => {
        held.delete(key)
      },
    },
    ui: {
      toast: (text: string): void => {
        if (fail.toast) throw new Error('toast refused')
        toasts.push(text)
      },
      status: (text: string): void => {
        if (fail.status) throw new Error('status refused')
        statuses.push(text)
      },
    },
  }

  return { $: parts as unknown as EngineInterface, held, toasts, statuses, fail }
}
