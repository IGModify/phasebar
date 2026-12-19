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
  stalled: string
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
    showing: string
    shown: string
    nothing: string
    cleared: string
    reportOn: string
    reportOff: string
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
  stalled: 'waiting',
  error: 'Error',
  awaitingInput: 'Waiting for input',
  paused: 'Stopped',
  done: 'Done',
  session: 'Session',
  tasks: 'Tasks',
  markAlt: { done: 'done', active: 'running', pending: 'pending', error: 'error', stopped: 'stopped' },
  addedAlt: 'added in revision',
  removedInRevision: 'removed in revision',
  seconds: s => `${s} s`,
  minutesSeconds: (m, s) => `${m} min ${s} s`,
  hoursMinutes: (h, m) => `${h} h ${m} min`,
  steps: n => `${n} ${n === 1 ? 'step' : 'steps'}`,
  agents: n => `${n} ${n === 1 ? 'agent' : 'agents'}`,
  background: n => `${n} background ${n === 1 ? 'task' : 'tasks'}`,
  taskKinds: { shell: 'shell', monitor: 'monitor' },
  earlierAgents: n => `+${n} earlier ${n === 1 ? 'agent' : 'agents'}`,
  counter: (p, c, d, t) => `Phase ${p}/${c} · ${d}/${t} ${t === 1 ? 'step' : 'steps'} done`,
  reply: {
    showing: 'The bar is already showing. Its x hides it.',
    shown: 'Progress bar shown.',
    nothing: 'There is no bar to show.',
    cleared: 'Bar cleared.',
    reportOn: 'Reporting is on for this session (layer 2, about 1–3% tokens per task).',
    reportOff: 'Reporting is off for this session.',
  },
  describe: {
    phasebar: 'Shows the progress bar again after you closed it.',
    clear: 'Removes the progress bar and the subagent rows.',
    report: "Turns the model's progress reporting (layer 2) on or off for this session.",
  },
}

const TR: Messages = {
  yourTurn: 'Sıra sende',
  stalled: 'bekliyor',
  error: 'Hata',
  awaitingInput: 'Girdi bekliyor',
  paused: 'Durduruldu',
  done: 'Bitti',
  session: 'Oturum',
  tasks: 'Görevler',
  markAlt: { done: 'bitti', active: 'çalışıyor', pending: 'bekliyor', error: 'hata', stopped: 'durduruldu' },
  addedAlt: 'revizyonda eklendi',
  removedInRevision: 'revizyonda çıkarıldı',
  seconds: s => `${s} sn`,
  minutesSeconds: (m, s) => `${m} dk ${s} sn`,
  hoursMinutes: (h, m) => `${h} sa ${m} dk`,
  steps: n => `${n} adım`,
  agents: n => `${n} ajan`,
  background: n => `${n} arka plan görevi`,
  taskKinds: { shell: 'kabuk', monitor: 'izleyici' },
  earlierAgents: n => `+${n} önceki ajan`,
  counter: (p, c, d, t) => `Aşama ${p}/${c} · ${d}/${t} adım bitti`,
  reply: {
    showing: 'Çubuk zaten görünüyor. Çubuktaki x onu gizler.',
    shown: 'İlerleme çubuğu gösteriliyor.',
    nothing: 'Gösterilecek bir çubuk yok.',
    cleared: 'Çubuk kaldırıldı.',
    reportOn: 'Raporlama bu oturum için açık (katman 2, iş başına ~%1–3 token).',
    reportOff: 'Raporlama bu oturum için kapalı.',
  },
  describe: {
    phasebar: 'Kapattığın ilerleme çubuğunu yeniden gösterir.',
    clear: 'İlerleme çubuğunu ve alt ajan satırlarını kaldırır.',
    report: 'Modelin ilerleme raporlamasını (katman 2) bu oturum için açar ya da kapatır.',
  },
}

const ES: Messages = {
  yourTurn: 'Tu turno',
  stalled: 'en espera',
  error: 'Error',
  awaitingInput: 'Esperando respuesta',
  paused: 'Detenido',
  done: 'Listo',
  session: 'Sesión',
  tasks: 'Tareas',
  markAlt: { done: 'hecho', active: 'en curso', pending: 'pendiente', error: 'error', stopped: 'detenido' },
  addedAlt: 'añadido en la revisión',
  removedInRevision: 'quitado en la revisión',
  seconds: s => `${s} s`,
  minutesSeconds: (m, s) => `${m} min ${s} s`,
  hoursMinutes: (h, m) => `${h} h ${m} min`,
  steps: n => `${n} ${n === 1 ? 'paso' : 'pasos'}`,
  agents: n => `${n} ${n === 1 ? 'agente' : 'agentes'}`,
  background: n => `${n} ${n === 1 ? 'tarea' : 'tareas'} en segundo plano`,
  taskKinds: { shell: 'shell', monitor: 'monitor' },
  earlierAgents: n => `+${n} ${n === 1 ? 'agente anterior' : 'agentes anteriores'}`,
  counter: (p, c, d, t) => `Fase ${p}/${c} · ${d}/${t} ${t === 1 ? 'paso hecho' : 'pasos hechos'}`,
  reply: {
    showing: 'La barra ya se ve. La x de la barra la oculta.',
    shown: 'Barra de progreso visible.',
    nothing: 'No hay ninguna barra que mostrar.',
    cleared: 'Barra eliminada.',
    reportOn: 'El informe está activado en esta sesión (capa 2, ~1–3 % de tokens por tarea).',
    reportOff: 'El informe está desactivado en esta sesión.',
  },
  describe: {
    phasebar: 'Vuelve a mostrar la barra de progreso que cerraste.',
    clear: 'Quita la barra de progreso y las filas de subagentes.',
    report: 'Activa o desactiva en esta sesión el informe de progreso del modelo (capa 2).',
  },
}

const ZH: Messages = {
  yourTurn: '轮到你',
  stalled: '等待中',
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
    showing: '进度条已在显示。点击条上的 x 可隐藏。',
    shown: '进度条已显示。',
    nothing: '没有可显示的进度条。',
    cleared: '进度条已清除。',
    reportOn: '本会话已开启汇报（第 2 层，每项任务约占 1–3% 的 token）。',
    reportOff: '本会话已关闭汇报。',
  },
  describe: {
    phasebar: '重新显示你关闭的进度条。',
    clear: '移除进度条和子代理行。',
    report: '为本会话开启或关闭模型的进度汇报（第 2 层）。',
  },
}

const JA: Messages = {
  yourTurn: 'あなたの番',
  stalled: '待機中',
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
    showing: 'バーはすでに表示されています。バーの x で非表示にできます。',
    shown: '進捗バーを表示しています。',
    nothing: '表示できるバーがありません。',
    cleared: 'バーを削除しました。',
    reportOn: 'このセッションでは報告がオンです（レイヤー2、1タスクあたり約1〜3%のトークン）。',
    reportOff: 'このセッションでは報告がオフです。',
  },
  describe: {
    phasebar: '閉じた進捗バーを再表示します。',
    clear: '進捗バーとサブエージェントの行を削除します。',
    report: 'このセッションでモデルの進捗報告（レイヤー2）をオン/オフします。',
  },
}

const DE: Messages = {
  yourTurn: 'Du bist dran',
  stalled: 'wartet',
  error: 'Fehler',
  awaitingInput: 'Wartet auf Eingabe',
  paused: 'Gestoppt',
  done: 'Fertig',
  session: 'Sitzung',
  tasks: 'Aufgaben',
  markAlt: { done: 'fertig', active: 'läuft', pending: 'ausstehend', error: 'Fehler', stopped: 'gestoppt' },
  addedAlt: 'in der Überarbeitung hinzugefügt',
  removedInRevision: 'in der Überarbeitung entfernt',
  seconds: s => `${s} Sek.`,
  minutesSeconds: (m, s) => `${m} Min. ${s} Sek.`,
  hoursMinutes: (h, m) => `${h} Std. ${m} Min.`,
  steps: n => `${n} ${n === 1 ? 'Schritt' : 'Schritte'}`,
  agents: n => `${n} ${n === 1 ? 'Agent' : 'Agenten'}`,
  background: n => `${n} ${n === 1 ? 'Hintergrundaufgabe' : 'Hintergrundaufgaben'}`,
  taskKinds: { shell: 'Shell', monitor: 'Monitor' },
  earlierAgents: n => `+${n} ${n === 1 ? 'früherer Agent' : 'frühere Agenten'}`,
  counter: (p, c, d, t) => `Phase ${p}/${c} · ${d}/${t} ${t === 1 ? 'Schritt' : 'Schritte'} erledigt`,
  reply: {
    showing: 'Die Leiste ist schon sichtbar. Das x auf der Leiste blendet sie aus.',
    shown: 'Fortschrittsleiste wird angezeigt.',
    nothing: 'Es gibt keine Leiste zum Anzeigen.',
    cleared: 'Leiste entfernt.',
    reportOn: 'Berichte sind für diese Sitzung an (Ebene 2, etwa 1–3 % Tokens pro Aufgabe).',
    reportOff: 'Berichte sind für diese Sitzung aus.',
  },
  describe: {
    phasebar: 'Zeigt die geschlossene Fortschrittsleiste wieder an.',
    clear: 'Entfernt die Fortschrittsleiste und die Subagent-Zeilen.',
    report: 'Schaltet die Fortschrittsberichte des Modells (Ebene 2) für diese Sitzung an oder aus.',
  },
}

const RU: Messages = {
  yourTurn: 'Ваш ход',
  stalled: 'ожидание',
  error: 'Ошибка',
  awaitingInput: 'Ждёт ввода',
  paused: 'Остановлено',
  done: 'Готово',
  session: 'Сессия',
  tasks: 'Задачи',
  markAlt: { done: 'готово', active: 'выполняется', pending: 'ожидает', error: 'ошибка', stopped: 'остановлено' },
  addedAlt: 'добавлено при пересмотре',
  removedInRevision: 'убрано при пересмотре',
  seconds: s => `${s} с`,
  minutesSeconds: (m, s) => `${m} мин ${s} с`,
  hoursMinutes: (h, m) => `${h} ч ${m} мин`,
  steps: n => `${n} ${ru(n, 'шаг', 'шага', 'шагов')}`,
  agents: n => `${n} ${ru(n, 'агент', 'агента', 'агентов')}`,
  background: n => `${n} ${ru(n, 'фоновая задача', 'фоновые задачи', 'фоновых задач')}`,
  taskKinds: { shell: 'оболочка', monitor: 'монитор' },
  earlierAgents: n => `+${n} ${ru(n, 'прежний агент', 'прежних агента', 'прежних агентов')}`,
  counter: (p, c, d, t) => `Этап ${p}/${c} · готово ${d}/${t} шагов`,
  reply: {
    showing: 'Индикатор уже показан. Крестик на нём скрывает его.',
    shown: 'Индикатор прогресса показан.',
    nothing: 'Нет индикатора для показа.',
    cleared: 'Индикатор удалён.',
    reportOn: 'Отчёты включены для этой сессии (уровень 2, около 1–3 % токенов на задачу).',
    reportOff: 'Отчёты выключены для этой сессии.',
  },
  describe: {
    phasebar: 'Снова показывает закрытый индикатор прогресса.',
    clear: 'Убирает индикатор прогресса и строки субагентов.',
    report: 'Включает или выключает отчёты модели о прогрессе (уровень 2) для этой сессии.',
  },
}

const FR: Messages = {
  yourTurn: 'À vous',
  stalled: 'en attente',
  error: 'Erreur',
  awaitingInput: 'Attend votre saisie',
  paused: 'Arrêté',
  done: 'Terminé',
  session: 'Session',
  tasks: 'Tâches',
  markAlt: { done: 'terminé', active: 'en cours', pending: 'en attente', error: 'erreur', stopped: 'arrêté' },
  addedAlt: 'ajoutée à la révision',
  removedInRevision: 'retirée à la révision',
  seconds: s => `${s} s`,
  minutesSeconds: (m, s) => `${m} min ${s} s`,
  hoursMinutes: (h, m) => `${h} h ${m} min`,
  steps: n => `${n} ${n < 2 ? 'étape' : 'étapes'}`,
  agents: n => `${n} ${n < 2 ? 'agent' : 'agents'}`,
  background: n => `${n} ${n < 2 ? 'tâche' : 'tâches'} en arrière-plan`,
  taskKinds: { shell: 'shell', monitor: 'moniteur' },
  earlierAgents: n => `+${n} ${n < 2 ? 'agent précédent' : 'agents précédents'}`,
  counter: (p, c, d, t) => `Phase ${p}/${c} · ${d}/${t} ${t < 2 ? 'étape terminée' : 'étapes terminées'}`,
  reply: {
    showing: 'La barre est déjà visible. Son x la masque.',
    shown: 'Barre de progression affichée.',
    nothing: 'Aucune barre à afficher.',
    cleared: 'Barre supprimée.',
    reportOn: 'Le suivi est activé pour cette session (couche 2, environ 1 à 3 % de tokens par tâche).',
    reportOff: 'Le suivi est désactivé pour cette session.',
  },
  describe: {
    phasebar: 'Réaffiche la barre de progression que vous avez fermée.',
    clear: 'Supprime la barre de progression et les lignes de sous-agents.',
    report: 'Active ou désactive le suivi de progression du modèle (couche 2) pour cette session.',
  },
}

const PT: Messages = {
  yourTurn: 'Sua vez',
  stalled: 'aguardando',
  error: 'Erro',
  awaitingInput: 'Aguardando entrada',
  paused: 'Parado',
  done: 'Concluído',
  session: 'Sessão',
  tasks: 'Tarefas',
  markAlt: { done: 'concluído', active: 'em andamento', pending: 'pendente', error: 'erro', stopped: 'parado' },
  addedAlt: 'adicionada na revisão',
  removedInRevision: 'removida na revisão',
  seconds: s => `${s} s`,
  minutesSeconds: (m, s) => `${m} min ${s} s`,
  hoursMinutes: (h, m) => `${h} h ${m} min`,
  steps: n => `${n} ${n === 1 ? 'etapa' : 'etapas'}`,
  agents: n => `${n} ${n === 1 ? 'agente' : 'agentes'}`,
  background: n => `${n} ${n === 1 ? 'tarefa' : 'tarefas'} em segundo plano`,
  taskKinds: { shell: 'shell', monitor: 'monitor' },
  earlierAgents: n => `+${n} ${n === 1 ? 'agente anterior' : 'agentes anteriores'}`,
  counter: (p, c, d, t) => `Fase ${p}/${c} · ${d}/${t} ${t === 1 ? 'etapa concluída' : 'etapas concluídas'}`,
  reply: {
    showing: 'A barra já está visível. O x da barra oculta-a.',
    shown: 'Barra de progresso visível.',
    nothing: 'Não há barra para mostrar.',
    cleared: 'Barra removida.',
    reportOn: 'O relatório está ativado nesta sessão (camada 2, cerca de 1–3% de tokens por tarefa).',
    reportOff: 'O relatório está desativado nesta sessão.',
  },
  describe: {
    phasebar: 'Mostra de novo a barra de progresso que você fechou.',
    clear: 'Remove a barra de progresso e as linhas de subagentes.',
    report: 'Ativa ou desativa nesta sessão o relatório de progresso do modelo (camada 2).',
  },
}

const KO: Messages = {
  yourTurn: '내 차례',
  stalled: '대기 중',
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
    showing: '막대가 이미 표시되어 있습니다. 막대의 x로 숨깁니다.',
    shown: '진행 막대를 표시합니다.',
    nothing: '표시할 막대가 없습니다.',
    cleared: '막대를 제거했습니다.',
    reportOn: '이 세션에서 보고가 켜져 있습니다(2계층, 작업당 토큰 약 1–3%).',
    reportOff: '이 세션에서 보고가 꺼져 있습니다.',
  },
  describe: {
    phasebar: '닫은 진행 막대를 다시 표시합니다.',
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
  const words = [m.awaitingInput, m.paused, m.done, `${m.yourTurn} ·`, `${m.stalled} ·`, `${m.error} ·`]

  return words.reduce((widest, word) => (displayWidth(word) > displayWidth(widest) ? word : widest))
}

/** The longest elapsed text a row reserves room for ("00 min 00 s"). */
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
