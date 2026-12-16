export interface ReplySuggestionContext {
  contactName?: string
  contactJid?: string
  isGroup?: boolean
  latestMessage?: string
  history?: Array<{ direction?: string; text?: string; from?: string }>
  language?: string
}

export interface ReplySuggestionLlm {
  has?: (method: string) => boolean
  completeJson?: <T = any>(opts: {
    system?: string
    user?: string
    temperature?: number
    maxTokens?: number
    timeoutMs?: number
    signal?: AbortSignal
  }) => Promise<{ data: T }>
  complete?: (opts: {
    system?: string
    user?: string
    temperature?: number
    maxTokens?: number
    timeoutMs?: number
    signal?: AbortSignal
  }) => Promise<{ text: string; json?: unknown }>
}

export interface ReplySuggestionApi {
  post?: (path: string, body?: Record<string, unknown>) => Promise<unknown>
}

export interface ReplySuggestionCache {
  get(key: string): string[] | null
  set(key: string, value: string[]): void
}

export const REPLY_SUGGESTIONS_CACHE_TTL_MS = 30000
export const REPLY_SUGGESTIONS_CACHE_MAX_ENTRIES = 50

const MAX_HISTORY_LINES = 8
const MAX_HISTORY_LINE_CHARS = 200
const MAX_TRANSCRIPT_CHARS = 1500
const MAX_SUGGESTIONS = 3
const MAX_SUGGESTION_CHARS = 120
const MAX_ATTEMPTS = 2
const RETRY_DELAY_MS = 700
// Reasoning models spend the output budget on hidden reasoning before writing
// the JSON. 160 tokens were fully consumed by `reasoning_content`, leaving an
// empty `content` and forcing the overlay into its fallback chips. Leave room
// for the reasoning plus the three short suggestions; the retry doubles it for
// longer chains.
export const REPLY_SUGGESTION_MAX_TOKENS = 1200
export const REPLY_SUGGESTION_RETRY_MAX_TOKENS = 2400

function clipText(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value
}

// Untrusted names/messages must not be able to close or forge the prompt
// delimiters (`<conversa>`, `<contato>`), and header values must stay on one
// line so a display name cannot inject a fake speaker/instruction line.
function neutralizePromptDelimiters(value: unknown): string {
  return String(value ?? '').replace(/[<>]/g, '')
}

function sanitizePromptHeader(value: unknown): string {
  return neutralizePromptDelimiters(value).replace(/\s+/g, ' ').trim()
}

function hashCacheKeyPart(value: string): string {
  let hash = 0x811c9dc5
  const text = String(value || '')
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function buildReplySuggestionPrompt(ctx: ReplySuggestionContext): {
  system: string
  user: string
} {
  const language = ctx.language || 'pt-BR'
  const lines = (ctx.history || [])
    .filter((line) => line && typeof line.text === 'string' && line.text.trim())
    .slice(-MAX_HISTORY_LINES)
    .map((line) => {
      const text = neutralizePromptDelimiters(
        clipText(String(line.text).trim(), MAX_HISTORY_LINE_CHARS)
      )
      if (line.direction === 'outgoing') return `Eu: ${text}`
      const speaker = sanitizePromptHeader(line.from)
      return isGenericSpeaker(speaker) ? text : `${speaker}: ${text}`
    })
  const latest = neutralizePromptDelimiters(
    clipText(String(ctx.latestMessage || '').trim(), MAX_HISTORY_LINE_CHARS)
  )
  const rawTranscript =
    lines.length > 0 ? lines.join('\n') : latest ? `Última mensagem recebida: "${latest}"` : ''
  // Untrusted conversation content is delimited, stripped of delimiter
  // characters and size-capped so it can never be mistaken for instructions,
  // close the wrapper or blow the model context (item 11).
  const transcript = rawTranscript
    ? `<conversa>\n${clipText(rawTranscript, MAX_TRANSCRIPT_CHARS)}\n</conversa>`
    : ''
  const counterpart = ctx.isGroup ? 'Grupo' : 'Conversa com'
  const safeContactName = sanitizePromptHeader(ctx.contactName)
  const header = safeContactName
    ? `${counterpart}: <contato>${safeContactName}</contato>`
    : ''

  const system = [
    'Você sugere respostas curtas de WhatsApp para o usuário enviar.',
    `Responda no idioma "${language}".`,
    'Gere exatamente 2 sugestões curtas e diferentes entre si, cada uma com no máximo 80 caracteres.',
    'Uma sugestão deve ser direta e objetiva; a outra pode confirmar, perguntar ou propor um próximo passo.',
    'Use o contexto da conversa e não invente fatos nem preços.',
    "Nunca use rótulos como 'Contato' ou 'Participante' como nome de pessoa; se não souber o nome, não se dirija pelo nome.",
    ctx.isGroup
      ? 'É um grupo: considere quem enviou a última mensagem ao sugerir a resposta.'
      : '',
    'Não explique as sugestões.',
    'Responda APENAS com JSON no formato {"suggestions": ["...", "..."]}.'
  ]
    .filter(Boolean)
    .join(' ')

  const user = [header, transcript].filter(Boolean).join('\n\n')

  return { system, user }
}

export function sanitizeSuggestions(raw: unknown, max = MAX_SUGGESTIONS): string[] {
  const records = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { suggestions?: unknown }).suggestions)
      ? ((raw as { suggestions: unknown[] }).suggestions as unknown[])
      : []

  const out: string[] = []
  for (const item of records) {
    if (typeof item !== 'string') continue
    const value = item.replace(/\s+/g, ' ').trim()
    if (!value) continue
    const clipped =
      value.length > MAX_SUGGESTION_CHARS ? value.slice(0, MAX_SUGGESTION_CHARS).trim() : value
    if (!out.includes(clipped)) out.push(clipped)
    if (out.length >= max) break
  }
  return out
}

export function createReplySuggestionCache(
  ttlMs = REPLY_SUGGESTIONS_CACHE_TTL_MS,
  now: () => number = () => Date.now(),
  maxEntries = REPLY_SUGGESTIONS_CACHE_MAX_ENTRIES
): ReplySuggestionCache {
  const store = new Map<string, { value: string[]; expiresAt: number }>()
  const limit = Math.max(0, Math.floor(maxEntries))
  const pruneExpired = (current: number) => {
    for (const [key, entry] of store) {
      if (current >= entry.expiresAt) store.delete(key)
    }
  }
  return {
    get(key: string): string[] | null {
      const entry = store.get(key)
      if (!entry) return null
      if (now() >= entry.expiresAt) {
        store.delete(key)
        return null
      }
      // LRU touch: recently read entries survive eviction longer.
      store.delete(key)
      store.set(key, entry)
      return entry.value
    },
    set(key: string, value: string[]): void {
      const current = now()
      pruneExpired(current)
      if (store.has(key)) store.delete(key)
      if (limit > 0) {
        store.set(key, { value, expiresAt: current + ttlMs })
        while (store.size > limit) {
          const oldest = store.keys().next().value
          if (oldest === undefined) break
          store.delete(oldest)
        }
      }
    }
  }
}

export function replySuggestionCacheKey(ctx: ReplySuggestionContext): string {
  const chat = String(ctx.contactJid || '').trim().toLowerCase()
  const nameHash = hashCacheKeyPart(String(ctx.contactName || '').trim().toLowerCase())
  const chatPart = chat || `name:${nameHash}`
  const latestHash = hashCacheKeyPart(String(ctx.latestMessage || '').trim())
  const history = (ctx.history || [])
    .filter((line) => line && typeof line.text === 'string' && line.text.trim())
    .slice(-MAX_HISTORY_LINES)
    .map(
      (line) =>
        `${line.direction || ''}\u0001${String(line.from || '').trim()}\u0001${String(line.text || '').trim()}`
    )
    .join('\u0002')
  const historyHash = hashCacheKeyPart(history)
  return `${chatPart}|${ctx.isGroup ? 'g' : 'd'}|${nameHash}|${latestHash}|${historyHash}|${ctx.language || ''}`
}

function hasContext(ctx: ReplySuggestionContext): boolean {
  if (String(ctx.latestMessage || '').trim()) return true
  return (ctx.history || []).some((line) => line && typeof line.text === 'string' && line.text.trim())
}

// Tolerant JSON extraction: models often wrap the payload in prose or fences.
export function extractJson(text: unknown): unknown {
  const value = String(text || '').trim()
  if (!value) return undefined
  const fenced = value.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidate = (fenced ? fenced[1] : value).trim()
  try {
    return JSON.parse(candidate)
  } catch {
    // Fall through to the brace/bracket extraction below.
  }
  const start = candidate.search(/[[{]/)
  if (start === -1) return undefined
  const end = Math.max(candidate.lastIndexOf('}'), candidate.lastIndexOf(']'))
  if (end <= start) return undefined
  try {
    return JSON.parse(candidate.slice(start, end + 1))
  } catch {
    return undefined
  }
}

function methodAvailable(llm: ReplySuggestionLlm, method: string): boolean {
  if (typeof llm.has !== 'function') return true
  return llm.has(method)
}

// Placeholders from the UI/history must never reach the model as if they were
// a person's name — otherwise it starts replies with "Contato, ...".
const GENERIC_SPEAKERS = new Set([
  'contato',
  'contact',
  'participante',
  'participant',
  'grupo',
  'group',
  'unknown',
  'desconhecido',
  'sem nome',
  'voce',
  'você'
])

function isGenericSpeaker(speaker: string): boolean {
  return !speaker || GENERIC_SPEAKERS.has(speaker.toLowerCase())
}

// Small local models often wrap JSON in prose, use bullet lists or add
// numbering. Accept all of them instead of failing the whole request.
function parseLineSuggestions(text: unknown, max = MAX_SUGGESTIONS): string[] {
  const lines = String(text || '').split(/\r?\n/)
  const cleaned = lines
    .map((line) =>
      line
        .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim()
    )
    .filter(
      (line) =>
        line.length > 0 &&
        line.length <= MAX_SUGGESTION_CHARS &&
        // Never surface JSON/brackets fragments as a suggestion.
        !/[{}[\]"]/.test(line)
    )
  return sanitizeSuggestions(cleaned, max)
}

function parseSuggestionsText(text: unknown): string[] {
  const fromJson = sanitizeSuggestions(extractJson(text))
  if (fromJson.length > 0) return fromJson
  return parseLineSuggestions(text)
}

async function requestSuggestions(
  llm: ReplySuggestionLlm,
  system: string,
  user: string,
  maxTokens: number,
  signal?: AbortSignal
): Promise<string[]> {
  const opts = {
    system,
    user,
    temperature: 0.5,
    maxTokens,
    timeoutMs: 15000,
    format: 'json',
    signal
  }
  // `complete` returns the raw text, so we can parse it tolerantly even when
  // the model does not produce strict JSON. The host also pre-parses it into
  // `json`; use that first so a valid answer never costs a second request.
  if (typeof llm.complete === 'function' && methodAvailable(llm, 'llm.complete')) {
    const result = await llm.complete(opts)
    const fromJson = sanitizeSuggestions(result?.json)
    if (fromJson.length > 0) return fromJson
    const parsed = parseSuggestionsText(result?.text)
    if (parsed.length > 0) return parsed
  }
  if (typeof llm.completeJson === 'function' && methodAvailable(llm, 'llm.completeJson')) {
    const result = await llm.completeJson(opts)
    const parsed = sanitizeSuggestions(result?.data)
    if (parsed.length > 0) return parsed
  }
  return []
}

// Overlay windows may only expose the minimal SDK shim (api/events/overlay)
// without `llm` — fall back to the raw host route the same way the panel
// already expands quick replies.
function unwrapApiResponse(response: unknown): Record<string, unknown> | null {
  if (!response || typeof response !== 'object') return null
  const record = response as Record<string, unknown>
  if ('data' in record && record.data !== undefined) {
    return (record.data || null) as Record<string, unknown> | null
  }
  return record
}

async function requestSuggestionsViaApi(
  api: ReplySuggestionApi,
  system: string,
  user: string,
  maxTokens: number
): Promise<string[]> {
  if (!api || typeof api.post !== 'function') return []
  const response = await api.post('/extensions/llm/complete', {
    system,
    user,
    format: 'json',
    temperature: 0.5,
    maxTokens
  })
  const data = unwrapApiResponse(response)
  if (!data) return []
  const text = typeof data.text === 'string' ? data.text : ''
  if (data.json !== undefined) {
    const fromJson = sanitizeSuggestions(data.json)
    if (fromJson.length > 0) return fromJson
  }
  return parseSuggestionsText(text)
}

function isTimeoutOrAbort(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name
  return name === 'AbortError' || name === 'TimeoutError'
}

export async function generateReplySuggestions(
  llm: ReplySuggestionLlm | null | undefined,
  ctx: ReplySuggestionContext,
  options: {
    cache?: ReplySuggestionCache
    fallback?: string[]
    api?: ReplySuggestionApi
    signal?: AbortSignal
  } = {}
): Promise<string[]> {
  const fallback = (options.fallback || []).filter(
    (suggestion) => typeof suggestion === 'string' && suggestion.trim()
  )
  const canApi = Boolean(options.api && typeof options.api.post === 'function')
  const canJson = Boolean(
    llm && typeof llm.completeJson === 'function' && methodAvailable(llm, 'llm.completeJson')
  )
  const canText = Boolean(
    llm && typeof llm.complete === 'function' && methodAvailable(llm, 'llm.complete')
  )
  if (!canJson && !canText && !canApi) return fallback
  if (!hasContext(ctx)) return fallback

  const cache = options.cache
  const key = replySuggestionCacheKey(ctx)
  if (cache) {
    const cached = cache.get(key)
    if (cached && cached.length > 0) return cached
  }

  const { system, user } = buildReplySuggestionPrompt(ctx)
  let lastError: unknown = null
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    const maxTokens =
      attempt === 1 ? REPLY_SUGGESTION_MAX_TOKENS : REPLY_SUGGESTION_RETRY_MAX_TOKENS
    try {
      let suggestions = canJson || canText
        ? await requestSuggestions(llm!, system, user, maxTokens, options.signal)
        : []
      if (suggestions.length === 0 && canApi) {
        suggestions = await requestSuggestionsViaApi(options.api!, system, user, maxTokens)
      }
      if (suggestions.length > 0) {
        if (cache) cache.set(key, suggestions)
        return suggestions
      }
    } catch (err) {
      lastError = err
      // A timeout already spent the full request budget; another attempt would
      // double the wait for zero new information.
      if (isTimeoutOrAbort(err)) break
    }
    if (options.signal?.aborted) break
    if (attempt < MAX_ATTEMPTS) await delay(RETRY_DELAY_MS)
  }
  if (!options.signal?.aborted && !isTimeoutOrAbort(lastError)) {
    console.warn(
      '[replySuggestions] falling back:',
      lastError ? (lastError as Error)?.message || lastError : 'model returned no usable suggestions'
    )
  }
  return fallback
}
