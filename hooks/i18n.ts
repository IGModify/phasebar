// Every person-facing string of the mod, one table per language. Pure: no `$`, no I/O.
// `Messages` is an interface and `MESSAGES` is a `Record<Lang, Messages>`, so tsc fails when a language
// misses a key. Model-facing text (the layer-2 tool description, rule text and its error lines) is NOT here:
// it stays English in report.ts.

export type Lang = 'en' | 'tr' | 'es' | 'zh' | 'ja' | 'de' | 'ru' | 'fr' | 'pt' | 'ko'

/** The codes of the `language` setting, in the order the README lists them. */
export const LANGS: readonly Lang[] = ['en', 'tr', 'es', 'zh', 'ja', 'de', 'ru', 'fr', 'pt', 'ko']

export const DEFAULT_LANG: Lang = 'en'

/** The language of a stored setting; anything outside the ten codes falls back to English. */
export function resolveLang(value: unknown): Lang {
  return LANGS.find(lang => lang === value) ?? DEFAULT_LANG
}

export type MarkWord = 'done' | 'active' | 'pending' | 'error' | 'stopped'

export interface Messages {
  /** Status words of the row. The ones that take a step title after them get " ·" added by the code. */
  yourTurn: string
  error: string
  awaitingInput: string
  paused: string
  done: string
  /** Title of the activity strip shown while there is no plan. */
  session: string
  /** Title of a task built from the session task list when the list has none. */
  tasks: string
  /** Alt texts of the expanded view's marks. */
  markAlt: Record<MarkWord, string>
  /** Alt text of the "+" mark of a step a plan revision added. */
  addedAlt: string
  /** Tooltip and fixed text of a done step that a revision left out. */
  removedInRevision: string
  /** Durations: all arguments are already-formatted numbers. */
  seconds: (s: string) => string
  minutesSeconds: (m: string, s: string) => string
  hoursMinutes: (h: string, m: string) => string
  /** "3 steps". */
  steps: (n: number) => string
  /** "2 agents". */
  agents: (n: number) => string
  /** "+2 earlier agents". */
  earlierAgents: (n: number) => string
  /** "2 background tasks": running shell commands and monitors. */
  background: (n: number) => string
  /** The detail word of a background task row. */
  taskKinds: { shell: string; monitor: string }
  /** "Phase 2/3 · 4/8 steps done": phase index and count, steps done and all steps. */
  counter: (phase: number, phases: number, done: number, total: number) => string
  /** Replies of the slash commands. */
  reply: {
    hidden: string
    shown: string
    nothing: string
    cleared: string
    reportOn: string
    reportOff: string
  }
  /** Usage meters: labels, reset countdown, the Compact now button. */
  usage: {
    context: string
    spend: string
    /** "resets in 3 h". */
    resetsIn: (time: string) => string
    minutes: (m: string) => string
    days: (d: string, h: string) => string
    compact: string
    compactLink: string
    tokens: string
    resetAt: (when: string) => string
  }
  /** Descriptions of the slash commands (the command picker). */
  describe: {
    phasebar: string
    clear: string
    report: string
  }
}

/** Russian: one, few (2-4) and many forms. */
function ru(n: number, one: string, few: string, many: string): string {
  const tens = n % 100
  const last = n % 10
  if (tens >= 11 && tens <= 14) return many
  if (last === 1) return one
  if (last >= 2 && last <= 4) return few

  return many
}

const EN: Messages = {
  yourTurn: 'Your turn',
  error: 'Error',
  awaitingInput: 'Waiting for input',
  paused: 'Stopped',
  done: 'Done',
  session: 'Session',
  tasks: 'Tasks',
  markAlt: { done: 'done', active: 'running', pending: 'pending', error: 'error', stopped: 'stopped' },
  addedAlt: 'added in revision',
  removedInRevision: 'removed in revision',
  seconds: s => `${s}s`,
  minutesSeconds: (m, s) => `${m}m ${s}s`,
  hoursMinutes: (h, m) => `${h}h ${m}m`,
  steps: n => `${n} ${n === 1 ? 'step' : 'steps'}`,
  agents: n => `${n} ${n === 1 ? 'agent' : 'agents'}`,
  background: n => `${n} background ${n === 1 ? 'task' : 'tasks'}`,
  taskKinds: { shell: 'shell', monitor: 'monitor' },
  earlierAgents: n => `+${n} earlier ${n === 1 ? 'agent' : 'agents'}`,
  counter: (p, c, d, t) => `Phase ${p}/${c} · ${d}/${t} ${t === 1 ? 'step' : 'steps'} done`,
  reply: {
    hidden: 'Progress bar hidden. /phasebar brings it back.',
    shown: 'Progress bar shown.',
    nothing: 'There is no bar to show.',
    cleared: 'Bar cleared.',
    reportOn: 'Reporting is on for this session (layer 2, about 1–3% tokens per task).',
    reportOff: 'Reporting is off for this session.',
  },  usage: {
    context: 'context',
    spend: 'spend',
    resetsIn: t => `resets in ${t}`,
    minutes: m => `${m}m`,
    days: (d, h) => `${d}d ${h}h`,
    compact: 'Compact now',
    /** The short muted link after the context meter. */
    compactLink: 'compact',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'tokens',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `Resets ${w}`,
  },
  describe: {
    phasebar: 'Hides or shows the progress bar.',
    clear: 'Removes the progress bar and the subagent rows.',
    report: "Turns the model's progress reporting (layer 2) on or off for this session.",
  },
}

const TR: Messages = {
  yourTurn: 'Sıra sende',
  error: 'Hata',
  awaitingInput: 'Girdi bekliyor',
  paused: 'Durduruldu',
  done: 'Bitti',
  session: 'Oturum',
  tasks: 'Görevler',
  markAlt: { done: 'bitti', active: 'çalışıyor', pending: 'bekliyor', error: 'hata', stopped: 'durduruldu' },
  addedAlt: 'revizyonda eklendi',
  removedInRevision: 'revizyonda çıkarıldı',
  seconds: s => `${s}sn`,
  minutesSeconds: (m, s) => `${m}dk ${s}sn`,
  hoursMinutes: (h, m) => `${h}sa ${m}dk`,
  steps: n => `${n} adım`,
  agents: n => `${n} ajan`,
  background: n => `${n} arka plan görevi`,
  taskKinds: { shell: 'kabuk', monitor: 'izleyici' },
  earlierAgents: n => `+${n} önceki ajan`,
  counter: (p, c, d, t) => `Aşama ${p}/${c} · ${d}/${t} adım bitti`,
  reply: {
    hidden: 'Çubuk gizlendi. /phasebar ile geri açılır.',
    shown: 'İlerleme çubuğu gösteriliyor.',
    nothing: 'Gösterilecek bir çubuk yok.',
    cleared: 'Çubuk kaldırıldı.',
    reportOn: 'Raporlama bu oturum için açık (katman 2, iş başına ~%1–3 token).',
    reportOff: 'Raporlama bu oturum için kapalı.',
  },  usage: {
    context: 'bağlam',
    spend: 'harcama',
    resetsIn: t => `${t} sonra sıfırlanır`,
    minutes: m => `${m}dk`,
    days: (d, h) => `${d}g ${h}sa`,
    compact: 'Şimdi sıkıştır',
    /** The short muted link after the context meter. */
    compactLink: 'sıkıştır',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'token',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `Sıfırlanma: ${w}`,
  },
  describe: {
    phasebar: 'İlerleme çubuğunu gizler veya gösterir.',
    clear: 'İlerleme çubuğunu ve alt ajan satırlarını kaldırır.',
    report: 'Modelin ilerleme raporlamasını (katman 2) bu oturum için açar ya da kapatır.',
  },
}

const ES: Messages = {
  yourTurn: 'Tu turno',
  error: 'Error',
  awaitingInput: 'Esperando respuesta',
  paused: 'Detenido',
  done: 'Listo',
  session: 'Sesión',
  tasks: 'Tareas',
  markAlt: { done: 'hecho', active: 'en curso', pending: 'pendiente', error: 'error', stopped: 'detenido' },
  addedAlt: 'añadido en la revisión',
  removedInRevision: 'quitado en la revisión',
  seconds: s => `${s}s`,
  minutesSeconds: (m, s) => `${m}min ${s}s`,
  hoursMinutes: (h, m) => `${h}h ${m}min`,
  steps: n => `${n} ${n === 1 ? 'paso' : 'pasos'}`,
  agents: n => `${n} ${n === 1 ? 'agente' : 'agentes'}`,
  background: n => `${n} ${n === 1 ? 'tarea' : 'tareas'} en segundo plano`,
  taskKinds: { shell: 'shell', monitor: 'monitor' },
  earlierAgents: n => `+${n} ${n === 1 ? 'agente anterior' : 'agentes anteriores'}`,
  counter: (p, c, d, t) => `Fase ${p}/${c} · ${d}/${t} ${t === 1 ? 'paso hecho' : 'pasos hechos'}`,
  reply: {
    hidden: 'Barra oculta. /phasebar la vuelve a mostrar.',
    shown: 'Barra de progreso visible.',
    nothing: 'No hay ninguna barra que mostrar.',
    cleared: 'Barra eliminada.',
    reportOn: 'El informe está activado en esta sesión (capa 2, ~1–3 % de tokens por tarea).',
    reportOff: 'El informe está desactivado en esta sesión.',
  },  usage: {
    context: 'contexto',
    spend: 'gasto',
    resetsIn: t => `se restablece en ${t}`,
    minutes: m => `${m}min`,
    days: (d, h) => `${d}d ${h}h`,
    compact: 'Compactar ahora',
    /** The short muted link after the context meter. */
    compactLink: 'compactar',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'tokens',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `Se restablece: ${w}`,
  },
  describe: {
    phasebar: 'Oculta o muestra la barra de progreso.',
    clear: 'Quita la barra de progreso y las filas de subagentes.',
    report: 'Activa o desactiva en esta sesión el informe de progreso del modelo (capa 2).',
  },
}

const ZH: Messages = {
  yourTurn: '轮到你',
  error: '错误',
  awaitingInput: '等待输入',
  paused: '已停止',
  done: '完成',
  session: '会话',
  tasks: '任务',
  markAlt: { done: '已完成', active: '进行中', pending: '待处理', error: '错误', stopped: '已停止' },
  addedAlt: '修订中新增',
  removedInRevision: '修订中已移除',
  seconds: s => `${s}秒`,
  minutesSeconds: (m, s) => `${m}分${s}秒`,
  hoursMinutes: (h, m) => `${h}小时${m}分`,
  steps: n => `${n} 步`,
  agents: n => `${n} 个代理`,
  background: n => `${n} 个后台任务`,
  taskKinds: { shell: 'shell', monitor: '监视' },
  earlierAgents: n => `+${n} 个更早的代理`,
  counter: (p, c, d, t) => `阶段 ${p}/${c} · 已完成 ${d}/${t} 步`,
  reply: {
    hidden: '进度条已隐藏。输入 /phasebar 可重新显示。',
    shown: '进度条已显示。',
    nothing: '没有可显示的进度条。',
    cleared: '进度条已清除。',
    reportOn: '本会话已开启汇报（第 2 层，每项任务约占 1–3% 的 token）。',
    reportOff: '本会话已关闭汇报。',
  },  usage: {
    context: '上下文',
    spend: '花费',
    resetsIn: t => `${t}后重置`,
    minutes: m => `${m}分钟`,
    days: (d, h) => `${d}天 ${h}小时`,
    compact: '立即压缩',
    /** The short muted link after the context meter. */
    compactLink: '压缩',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'tokens',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `重置时间：${w}`,
  },
  describe: {
    phasebar: '隐藏或显示进度条。',
    clear: '移除进度条和子代理行。',
    report: '为本会话开启或关闭模型的进度汇报（第 2 层）。',
  },
}

const JA: Messages = {
  yourTurn: 'あなたの番',
  error: 'エラー',
  awaitingInput: '入力待ち',
  paused: '停止',
  done: '完了',
  session: 'セッション',
  tasks: 'タスク',
  markAlt: { done: '完了', active: '実行中', pending: '待機', error: 'エラー', stopped: '停止' },
  addedAlt: '改訂で追加',
  removedInRevision: '改訂で削除',
  seconds: s => `${s}秒`,
  minutesSeconds: (m, s) => `${m}分${s}秒`,
  hoursMinutes: (h, m) => `${h}時間${m}分`,
  steps: n => `${n} ステップ`,
  agents: n => `${n} エージェント`,
  background: n => `${n} 件のバックグラウンドタスク`,
  taskKinds: { shell: 'シェル', monitor: 'モニター' },
  earlierAgents: n => `+${n} 件の過去のエージェント`,
  counter: (p, c, d, t) => `フェーズ ${p}/${c} · ${d}/${t} ステップ完了`,
  reply: {
    hidden: 'バーを非表示にしました。/phasebar で再表示できます。',
    shown: '進捗バーを表示しています。',
    nothing: '表示できるバーがありません。',
    cleared: 'バーを削除しました。',
    reportOn: 'このセッションでは報告がオンです（レイヤー2、1タスクあたり約1〜3%のトークン）。',
    reportOff: 'このセッションでは報告がオフです。',
  },  usage: {
    context: 'コンテキスト',
    spend: '支出',
    resetsIn: t => `${t}後にリセット`,
    minutes: m => `${m}分`,
    days: (d, h) => `${d}日 ${h}時間`,
    compact: '今すぐ圧縮',
    /** The short muted link after the context meter. */
    compactLink: '圧縮',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'トークン',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `リセット: ${w}`,
  },
  describe: {
    phasebar: '進捗バーを非表示または表示します。',
    clear: '進捗バーとサブエージェントの行を削除します。',
    report: 'このセッションでモデルの進捗報告（レイヤー2）をオン/オフします。',
  },
}

const DE: Messages = {
  yourTurn: 'Du bist dran',
  error: 'Fehler',
  awaitingInput: 'Wartet auf Eingabe',
  paused: 'Gestoppt',
  done: 'Fertig',
  session: 'Sitzung',
  tasks: 'Aufgaben',
  markAlt: { done: 'fertig', active: 'läuft', pending: 'ausstehend', error: 'Fehler', stopped: 'gestoppt' },
  addedAlt: 'in der Überarbeitung hinzugefügt',
  removedInRevision: 'in der Überarbeitung entfernt',
  seconds: s => `${s}Sek.`,
  minutesSeconds: (m, s) => `${m}Min. ${s}Sek.`,
  hoursMinutes: (h, m) => `${h}Std. ${m}Min.`,
  steps: n => `${n} ${n === 1 ? 'Schritt' : 'Schritte'}`,
  agents: n => `${n} ${n === 1 ? 'Agent' : 'Agenten'}`,
  background: n => `${n} ${n === 1 ? 'Hintergrundaufgabe' : 'Hintergrundaufgaben'}`,
  taskKinds: { shell: 'Shell', monitor: 'Monitor' },
  earlierAgents: n => `+${n} ${n === 1 ? 'früherer Agent' : 'frühere Agenten'}`,
  counter: (p, c, d, t) => `Phase ${p}/${c} · ${d}/${t} ${t === 1 ? 'Schritt' : 'Schritte'} erledigt`,
  reply: {
    hidden: 'Leiste ausgeblendet. /phasebar zeigt sie wieder an.',
    shown: 'Fortschrittsleiste wird angezeigt.',
    nothing: 'Es gibt keine Leiste zum Anzeigen.',
    cleared: 'Leiste entfernt.',
    reportOn: 'Berichte sind für diese Sitzung an (Ebene 2, etwa 1–3 % Tokens pro Aufgabe).',
    reportOff: 'Berichte sind für diese Sitzung aus.',
  },  usage: {
    context: 'Kontext',
    spend: 'Ausgaben',
    resetsIn: t => `Zurücksetzung in ${t}`,
    minutes: m => `${m}Min.`,
    days: (d, h) => `${d}T ${h}Std.`,
    compact: 'Jetzt komprimieren',
    /** The short muted link after the context meter. */
    compactLink: 'komprimieren',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'Tokens',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `Zurückgesetzt: ${w}`,
  },
  describe: {
    phasebar: 'Blendet die Fortschrittsleiste aus oder ein.',
    clear: 'Entfernt die Fortschrittsleiste und die Subagent-Zeilen.',
    report: 'Schaltet die Fortschrittsberichte des Modells (Ebene 2) für diese Sitzung an oder aus.',
  },
}

const RU: Messages = {
  yourTurn: 'Ваш ход',
  error: 'Ошибка',
  awaitingInput: 'Ждёт ввода',
  paused: 'Остановлено',
  done: 'Готово',
  session: 'Сессия',
  tasks: 'Задачи',
  markAlt: { done: 'готово', active: 'выполняется', pending: 'ожидает', error: 'ошибка', stopped: 'остановлено' },
  addedAlt: 'добавлено при пересмотре',
  removedInRevision: 'убрано при пересмотре',
  seconds: s => `${s}с`,
  minutesSeconds: (m, s) => `${m}мин ${s}с`,
  hoursMinutes: (h, m) => `${h}ч ${m}мин`,
  steps: n => `${n} ${ru(n, 'шаг', 'шага', 'шагов')}`,
  agents: n => `${n} ${ru(n, 'агент', 'агента', 'агентов')}`,
  background: n => `${n} ${ru(n, 'фоновая задача', 'фоновые задачи', 'фоновых задач')}`,
  taskKinds: { shell: 'оболочка', monitor: 'монитор' },
  earlierAgents: n => `+${n} ${ru(n, 'прежний агент', 'прежних агента', 'прежних агентов')}`,
  counter: (p, c, d, t) => `Этап ${p}/${c} · готово ${d}/${t} шагов`,
  reply: {
    hidden: 'Индикатор скрыт. /phasebar возвращает его.',
    shown: 'Индикатор прогресса показан.',
    nothing: 'Нет индикатора для показа.',
    cleared: 'Индикатор удалён.',
    reportOn: 'Отчёты включены для этой сессии (уровень 2, около 1–3 % токенов на задачу).',
    reportOff: 'Отчёты выключены для этой сессии.',
  },  usage: {
    context: 'контекст',
    spend: 'расходы',
    resetsIn: t => `сброс через ${t}`,
    minutes: m => `${m}мин`,
    days: (d, h) => `${d}д ${h}ч`,
    compact: 'Сжать сейчас',
    /** The short muted link after the context meter. */
    compactLink: 'сжать',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'токенов',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `Сброс: ${w}`,
  },
  describe: {
    phasebar: 'Скрывает или показывает индикатор прогресса.',
    clear: 'Убирает индикатор прогресса и строки субагентов.',
    report: 'Включает или выключает отчёты модели о прогрессе (уровень 2) для этой сессии.',
  },
}

const FR: Messages = {
  yourTurn: 'À vous',
  error: 'Erreur',
  awaitingInput: 'Attend votre saisie',
  paused: 'Arrêté',
  done: 'Terminé',
  session: 'Session',
  tasks: 'Tâches',
  markAlt: { done: 'terminé', active: 'en cours', pending: 'en attente', error: 'erreur', stopped: 'arrêté' },
  addedAlt: 'ajoutée à la révision',
  removedInRevision: 'retirée à la révision',
  seconds: s => `${s}s`,
  minutesSeconds: (m, s) => `${m}min ${s}s`,
  hoursMinutes: (h, m) => `${h}h ${m}min`,
  steps: n => `${n} ${n < 2 ? 'étape' : 'étapes'}`,
  agents: n => `${n} ${n < 2 ? 'agent' : 'agents'}`,
  background: n => `${n} ${n < 2 ? 'tâche' : 'tâches'} en arrière-plan`,
  taskKinds: { shell: 'shell', monitor: 'moniteur' },
  earlierAgents: n => `+${n} ${n < 2 ? 'agent précédent' : 'agents précédents'}`,
  counter: (p, c, d, t) => `Phase ${p}/${c} · ${d}/${t} ${t < 2 ? 'étape terminée' : 'étapes terminées'}`,
  reply: {
    hidden: 'Barre masquée. /phasebar la réaffiche.',
    shown: 'Barre de progression affichée.',
    nothing: 'Aucune barre à afficher.',
    cleared: 'Barre supprimée.',
    reportOn: 'Le suivi est activé pour cette session (couche 2, environ 1 à 3 % de tokens par tâche).',
    reportOff: 'Le suivi est désactivé pour cette session.',
  },  usage: {
    context: 'contexte',
    spend: 'dépenses',
    resetsIn: t => `réinitialisation dans ${t}`,
    minutes: m => `${m}min`,
    days: (d, h) => `${d}j ${h}h`,
    compact: 'Compacter maintenant',
    /** The short muted link after the context meter. */
    compactLink: 'compacter',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'tokens',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `Réinitialisation : ${w}`,
  },
  describe: {
    phasebar: 'Masque ou affiche la barre de progression.',
    clear: 'Supprime la barre de progression et les lignes de sous-agents.',
    report: 'Active ou désactive le suivi de progression du modèle (couche 2) pour cette session.',
  },
}

const PT: Messages = {
  yourTurn: 'Sua vez',
  error: 'Erro',
  awaitingInput: 'Aguardando entrada',
  paused: 'Parado',
  done: 'Concluído',
  session: 'Sessão',
  tasks: 'Tarefas',
  markAlt: { done: 'concluído', active: 'em andamento', pending: 'pendente', error: 'erro', stopped: 'parado' },
  addedAlt: 'adicionada na revisão',
  removedInRevision: 'removida na revisão',
  seconds: s => `${s}s`,
  minutesSeconds: (m, s) => `${m}min ${s}s`,
  hoursMinutes: (h, m) => `${h}h ${m}min`,
  steps: n => `${n} ${n === 1 ? 'etapa' : 'etapas'}`,
  agents: n => `${n} ${n === 1 ? 'agente' : 'agentes'}`,
  background: n => `${n} ${n === 1 ? 'tarefa' : 'tarefas'} em segundo plano`,
  taskKinds: { shell: 'shell', monitor: 'monitor' },
  earlierAgents: n => `+${n} ${n === 1 ? 'agente anterior' : 'agentes anteriores'}`,
  counter: (p, c, d, t) => `Fase ${p}/${c} · ${d}/${t} ${t === 1 ? 'etapa concluída' : 'etapas concluídas'}`,
  reply: {
    hidden: 'Barra oculta. /phasebar mostra-a de novo.',
    shown: 'Barra de progresso visível.',
    nothing: 'Não há barra para mostrar.',
    cleared: 'Barra removida.',
    reportOn: 'O relatório está ativado nesta sessão (camada 2, cerca de 1–3% de tokens por tarefa).',
    reportOff: 'O relatório está desativado nesta sessão.',
  },  usage: {
    context: 'contexto',
    spend: 'gasto',
    resetsIn: t => `reinicia em ${t}`,
    minutes: m => `${m}min`,
    days: (d, h) => `${d}d ${h}h`,
    compact: 'Compactar agora',
    /** The short muted link after the context meter. */
    compactLink: 'compactar',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: 'tokens',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `Redefinição: ${w}`,
  },
  describe: {
    phasebar: 'Oculta ou mostra a barra de progresso.',
    clear: 'Remove a barra de progresso e as linhas de subagentes.',
    report: 'Ativa ou desativa nesta sessão o relatório de progresso do modelo (camada 2).',
  },
}

const KO: Messages = {
  yourTurn: '내 차례',
  error: '오류',
  awaitingInput: '입력 대기',
  paused: '중지됨',
  done: '완료',
  session: '세션',
  tasks: '작업',
  markAlt: { done: '완료', active: '진행 중', pending: '대기', error: '오류', stopped: '중지됨' },
  addedAlt: '수정 시 추가됨',
  removedInRevision: '수정 시 제거됨',
  seconds: s => `${s}초`,
  minutesSeconds: (m, s) => `${m}분 ${s}초`,
  hoursMinutes: (h, m) => `${h}시간 ${m}분`,
  steps: n => `${n}개 작업`,
  agents: n => `에이전트 ${n}개`,
  background: n => `백그라운드 작업 ${n}개`,
  taskKinds: { shell: '셸', monitor: '모니터' },
  earlierAgents: n => `+이전 에이전트 ${n}개`,
  counter: (p, c, d, t) => `단계 ${p}/${c} · 작업 ${d}/${t} 완료`,
  reply: {
    hidden: '막대를 숨겼습니다. /phasebar로 다시 표시합니다.',
    shown: '진행 막대를 표시합니다.',
    nothing: '표시할 막대가 없습니다.',
    cleared: '막대를 제거했습니다.',
    reportOn: '이 세션에서 보고가 켜져 있습니다(2계층, 작업당 토큰 약 1–3%).',
    reportOff: '이 세션에서 보고가 꺼져 있습니다.',
  },  usage: {
    context: '컨텍스트',
    spend: '지출',
    resetsIn: t => `${t} 후 초기화`,
    minutes: m => `${m}분`,
    days: (d, h) => `${d}일 ${h}시간`,
    compact: '지금 압축',
    /** The short muted link after the context meter. */
    compactLink: '압축',
    /** "142k / 200k tokens": the word after the two sizes. */
    tokens: '토큰',
    /** Tooltip of a rate-limit window: when it resets ("Resets Sat 14:00"). */
    resetAt: w => `초기화: ${w}`,
  },
  describe: {
    phasebar: '진행 막대를 숨기거나 표시합니다.',
    clear: '진행 막대와 서브에이전트 행을 제거합니다.',
    report: '이 세션에서 모델의 진행 보고(2계층)를 켜거나 끕니다.',
  },
}

export const MESSAGES: Record<Lang, Messages> = {
  en: EN,
  tr: TR,
  es: ES,
  zh: ZH,
  ja: JA,
  de: DE,
  ru: RU,
  fr: FR,
  pt: PT,
  ko: KO,
}

/** The status words a row can show, with the " ·" the ones that carry a step title get; the widest one sets the reserved room. */
export function worstWord(lang: Lang): string {
  const m = MESSAGES[lang]
  const words = [m.awaitingInput, m.paused, m.done, `${m.yourTurn} ·`, `${m.error} ·`]

  return words.reduce((widest, word) => (displayWidth(word) > displayWidth(widest) ? word : widest))
}

/** The longest elapsed text a row reserves room for ("00min 00s"). */
export function worstElapsed(lang: Lang): string {
  return MESSAGES[lang].minutesSeconds('00', '00')
}

/** East Asian wide and fullwidth characters (CJK, kana, Hangul, fullwidth forms) take two cells. */
const WIDE =
  /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦]|[\u{20000}-\u{3fffd}]/u

/** Display width in cells: wide characters count 2, every other character as many UTF-16 units as it has (emoji count 2, as they draw). */
export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) width += WIDE.test(char) ? 2 : char.length

  return width
}

/** The locale tag each language's clock text is written in. */
export const LOCALE: Record<Lang, string> = { en: 'en-US', tr: 'tr-TR', es: 'es-ES', zh: 'zh-CN', ja: 'ja-JP', de: 'de-DE', ru: 'ru-RU', fr: 'fr-FR', pt: 'pt-PT', ko: 'ko-KR' }
