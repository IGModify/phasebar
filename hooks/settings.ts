// The mod's settings, read in ONE place. Pure: no `$`, no I/O. `register(on, options)` calls
// `readSettings` once per load; the engine reloads the module (so `register` runs again with the
// new `options`) whenever a userConfig field changes in /config.

export type Settings = {
  /** Layer 2 (model reporting) as configured; the session override of /phasebar-report wins over it. */
  reporting: boolean
  shimmer: boolean
  showAgents: boolean
  /** Milliseconds a finished bar stays; 0 keeps it until the next message. */
  doneMs: number
  /** Milliseconds without any event before a task counts as stalled. */
  stallMs: number
  /** The stall threshold of the last phase: the setting, but at most 30 s. */
  lastPhaseStallMs: number
}

export const DEFAULT_DONE_SECONDS = 60
export const DEFAULT_STALL_SECONDS = 60
export const MIN_STALL_SECONDS = 10
export const MAX_SECONDS = 86_400
export const LAST_PHASE_STALL_SECONDS = 30

/** A whole number from `options`, clamped to [min, max]; a missing, non-numeric or non-finite value gives the fallback. */
function whole(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback

  return Math.min(Math.max(Math.round(value), min), max)
}

export function readSettings(options: Readonly<Record<string, unknown>>): Settings {
  const stallSeconds = whole(options['stallSeconds'], DEFAULT_STALL_SECONDS, MIN_STALL_SECONDS, MAX_SECONDS)

  return {
    reporting: options['reporting'] === true,
    shimmer: options['shimmer'] !== false,
    showAgents: options['showAgents'] !== false,
    doneMs: whole(options['doneSeconds'], DEFAULT_DONE_SECONDS, 0, MAX_SECONDS) * 1000,
    stallMs: stallSeconds * 1000,
    lastPhaseStallMs: Math.min(stallSeconds, LAST_PHASE_STALL_SECONDS) * 1000,
  }
}

/** The effective layer-2 switch: the session's override when there is one, else the setting. */
export function effectiveReporting(setting: boolean, override: boolean | null): boolean {
  return override ?? setting
}

export const COMMAND_TEXT = {
  hidden: 'İlerleme çubuğu gizlendi.',
  shown: 'İlerleme çubuğu gösteriliyor.',
  nothing: 'Gösterilecek bir çubuk yok.',
  cleared: 'Çubuk kaldırıldı.',
  reportOn: 'Raporlama bu oturum için açık (katman 2, iş başına ~%1–3 token).',
  reportOff: 'Raporlama bu oturum için kapalı.',
} as const

export const COMMANDS = [
  { name: 'phasebar', description: 'İlerleme çubuğunu gizler ya da gösterir.' },
  { name: 'phasebar-clear', description: 'İlerleme çubuğunu ve alt ajan satırlarını kaldırır.' },
  { name: 'phasebar-report', description: 'Modelin ilerleme raporlamasını (katman 2) bu oturum için açar ya da kapatır.' },
] as const
