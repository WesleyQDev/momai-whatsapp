import { useEffect, useState, useCallback, useMemo, useRef } from 'react'
import QRCode from 'qrcode'
import sdk from 'momai:sdk'
import ContextMenu from './components/ContextMenu'
import ContactAvatar from './components/ContactAvatar'
import ConversationListItem, { RenameInput } from './components/ConversationListItem'
import ConnectionQrCard from './components/ConnectionQrCard'
import MonitoringDropdown from './components/MonitoringDropdown'
import { api } from './services/api'
import { CONNECTION_QR_CARD_TYPE } from './services/connectionQr'
import { fetchQrOutcome } from './services/qrRequest'
import { resolveSocketTransition, resolveStatsTransition } from './services/disconnectTransition'
import { useExtensionEvents, type ExtensionEvent } from './hooks/useExtensionEvents'
import { useI18n } from './hooks/useI18n'
import { usePresence } from './hooks/usePresence'
import { useUnreadConversations } from './hooks/useUnreadConversations'
import { isSameChat } from './utils/chatJid'
import { resolveWhatsAppChannel } from './utils/whatsappChannel'
import {
  SHARE_EVENT,
  clearPendingShare,
  parseShareDetail,
  readPendingShare,
  writePendingShare
} from './services/share-intent'
import { toUnixSeconds, getHistoryMessageKey, mergeHistoryWithServer, normalizeDeletedName, getDeletedNamesMap, rememberDeletedNames, isDeletedByName, toMs } from './utils/historySync'
import {
  applyRecentConversations,
  clearRecentConversations,
  emptyRecentConversations,
  isConversationVisible,
  isMessageHiddenByLedger,
  loadRecentConversations,
  markConversationDeleted,
  persistRecentConversations,
  seedDeletedConversations,
  type RecentConversationItem,
  type RecentConversationsStore
} from './utils/recentConversations'
import type { QuotedMessageInfo } from './utils/quoteDisplay'
import { copyTextToClipboard } from './utils/clipboard'
import { getApiBaseUrl } from './utils/apiBase'

const isDirectMediaUrl = (url: unknown): boolean => {
  if (typeof url !== 'string' || !url) return false
  return (
    url.startsWith('data:') ||
    url.startsWith('blob:') ||
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('file://')
  )
}

const getStickerUrl = (filename: unknown): string => {
  if (typeof filename !== 'string' || !filename || filename === 'true') return ''
  if (isDirectMediaUrl(filename)) return filename
  const base = getApiBaseUrl()
  return `${base}${sdk.media.url('momai-whatsapp', `stickers/${encodeURIComponent(filename)}`)}`
}

function isProfilePicUrlExpired(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return true
  try {
    const match = url.match(/[?&]oe=([0-9a-fA-F]+)/)
    if (match) {
      const expSec = parseInt(match[1], 16)
      return Date.now() >= (expSec - 3600) * 1000
    }
  } catch {}
  return false
}

// Modos de privacidade de presença, iguais às categorias do WhatsApp.
const PRESENCE_MODES = ['all', 'contacts', 'except', 'none'] as const

interface Message {
  id?: string | null
  from: string
  jid: string
  text: string
  timestamp: number
  direction: 'incoming' | 'outgoing'
  isGroup?: boolean
  groupName?: string | null
  senderJid?: string
  replyJid?: string
  profilePicUrl?: string | null
  quoted?: QuotedMessageInfo | null
  audio?: string
  sticker?: string
  image?: string
  document?: string
  documentName?: string
  video?: string
  gif?: string
  isGif?: boolean
}

interface ConversationTurn {
  incoming: Message
  replies: Message[]
}

interface ConversationHistoryLine {
  id?: string
  direction: 'incoming' | 'outgoing'
  text: string
  timestamp: number
  from?: string
  senderJid?: string
  quoted?: QuotedMessageInfo | null
  audio?: string
  sticker?: string
  image?: string
  document?: string
  documentName?: string
  video?: string
  gif?: string
  isGif?: boolean
}

interface ConversationSummary {
  jid: string
  turns: ConversationTurn[]
  latestIncoming: Message
  latestReplies: Message[]
  lastMessage: Message
  incomingCount: number
  contactLabel: string
  isGroup: boolean
  groupName: string | null
  profilePicUrl: string | null
  lid?: string | null
}

function normalizeTimestamp(ts: number): number {
  return ts > 1e12 ? ts : ts * 1000
}

function formatTime(ts: number, locale = 'pt-BR'): string {
  const ms = normalizeTimestamp(ts)
  if (!ms || isNaN(ms)) return '--:--'
  return new Date(ms).toLocaleDateString(locale) === new Date().toLocaleDateString(locale)
    ? new Date(ms).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })
    : new Date(ms).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })
}

function buildTurns(sorted: Message[]): ConversationTurn[] {
  const turns: ConversationTurn[] = []
  let current: ConversationTurn | null = null

  for (const msg of sorted) {
    if (msg.direction === 'incoming') {
      if (current) turns.push(current)
      current = { incoming: msg, replies: [] }
    } else if (msg.direction === 'outgoing') {
      if (current) {
        current.replies.push(msg)
      } else {
        current = {
          incoming: {
            from: msg.from || 'Contato',
            jid: msg.jid,
            text: msg.text,
            timestamp: msg.timestamp,
            direction: 'incoming',
            audio: msg.audio,
            sticker: msg.sticker,
            image: msg.image,
            document: msg.document,
            documentName: msg.documentName,
            video: msg.video,
            gif: msg.gif,
            isGif: msg.isGif,
            quoted: msg.quoted || undefined
          },
          replies: [msg]
        }
      }
    }
  }
  if (current) turns.push(current)

  return turns
}

function turnsToHistoryLines(turns: ConversationTurn[]): ConversationHistoryLine[] {
  const lines: ConversationHistoryLine[] = []
  for (const turn of turns) {
    if (turn.incoming.text || turn.incoming.audio || turn.incoming.sticker || turn.incoming.image || turn.incoming.document || turn.incoming.video || turn.incoming.gif || turn.incoming.isGif) {
      lines.push({
        id: turn.incoming.id || undefined,
        direction: 'incoming',
        text: turn.incoming.text,
        timestamp: turn.incoming.timestamp,
        from: turn.incoming.from,
        senderJid: turn.incoming.senderJid,
        quoted: turn.incoming.quoted || undefined,
        audio: turn.incoming.audio,
        sticker: turn.incoming.sticker,
        image: turn.incoming.image,
        document: turn.incoming.document,
        documentName: turn.incoming.documentName,
        video: turn.incoming.video,
        gif: turn.incoming.gif,
        isGif: turn.incoming.isGif
      })
    }
    for (const reply of turn.replies) {
      lines.push({
        id: reply.id || undefined,
        direction: 'outgoing',
        text: reply.text,
        timestamp: reply.timestamp,
        senderJid: reply.senderJid,
        quoted: reply.quoted || undefined,
        audio: reply.audio,
        sticker: reply.sticker,
        image: reply.image,
        document: reply.document,
        documentName: reply.documentName,
        video: reply.video,
        gif: reply.gif,
        isGif: reply.isGif
      })
    }
  }
  return lines
}

interface WaContact {
  id: string
  displayName: string
  name: string | null
  notify: string | null
  phone: string
  lid?: string | null
  monitoring: boolean
  profilePicUrl?: string | null
}

interface ContactsIndex {
  byJid: Map<string, WaContact>
  byLid: Map<string, WaContact>
  byPhone: Map<string, WaContact>
  byName: Map<string, WaContact>
}

function buildContactsIndex(contacts?: WaContact[]): ContactsIndex {
  const index: ContactsIndex = {
    byJid: new Map(),
    byLid: new Map(),
    byPhone: new Map(),
    byName: new Map()
  }
  for (const c of contacts || []) {
    if (c.id) {
      index.byJid.set(c.id, c)
      const clean = c.id.includes(':') ? `${c.id.split('@')[0].split(':')[0]}@${c.id.split('@')[1]}` : c.id
      index.byJid.set(clean, c)
      const digits = c.id.split('@')[0].replace(/\D/g, '')
      if (digits.length >= 7) index.byPhone.set(digits, c)
    }
    if (c.lid) {
      index.byLid.set(c.lid, c)
      const clean = c.lid.includes(':') ? `${c.lid.split('@')[0].split(':')[0]}@${c.lid.split('@')[1]}` : c.lid
      index.byLid.set(clean, c)
    }
    if (c.phone) {
      const digits = c.phone.replace(/\D/g, '')
      if (digits.length >= 7) index.byPhone.set(digits, c)
    }
    const name = c.displayName || c.name || c.notify
    if (name && name.trim()) {
      index.byName.set(name.trim().toLowerCase(), c)
    }
  }
  return index
}

/** Chave única para agrupar mensagens da mesma conversa (unifica @lid, @s.whatsapp.net, telefone e chamadas de um mesmo contato 1:1) */
function getConversationGroupKey(msg: Message, contactsIndex?: ContactsIndex): string {
  const jid = msg.jid || ''
  const senderJid = msg.senderJid || ''
  const replyJid = msg.replyJid || ''

  // Grupos sempre usam o JID limpo do grupo
  if (jid.endsWith('@g.us') || senderJid.endsWith('@g.us') || replyJid.endsWith('@g.us')) {
    const groupJid = jid.endsWith('@g.us') ? jid : replyJid.endsWith('@g.us') ? replyJid : senderJid
    const [user, domain] = groupJid.split('@')
    return `${user.split(':')[0]}@${domain}`
  }

  // 1. Se temos índice de contatos, tenta encontrar o contato canônico
  if (contactsIndex) {
    const candidates = [replyJid, senderJid, jid].filter(Boolean)
    for (const cand of candidates) {
      const clean = cand.includes(':') ? `${cand.split('@')[0].split(':')[0]}@${cand.split('@')[1]}` : cand
      if (contactsIndex.byJid.has(clean)) return contactsIndex.byJid.get(clean)!.id
      if (contactsIndex.byLid.has(clean)) return contactsIndex.byLid.get(clean)!.id
      const digits = clean.split('@')[0].replace(/\D/g, '')
      if (digits.length >= 7 && contactsIndex.byPhone.has(digits)) return contactsIndex.byPhone.get(digits)!.id
    }
    // Se o contato tem nome não genérico, agrupa com o contato de mesmo nome
    if (
      msg.from &&
      msg.from !== 'Você' &&
      msg.from !== 'Contato' &&
      msg.from !== 'Grupo' &&
      !msg.from.includes('Chamada em curso')
    ) {
      const nameKey = msg.from.trim().toLowerCase()
      if (contactsIndex.byName.has(nameKey)) {
        return contactsIndex.byName.get(nameKey)!.id
      }
    }
  }

  // 2. Extrai JID de resposta ou remetente preferindo @s.whatsapp.net com dígitos válidos
  for (const cand of [replyJid, senderJid, jid]) {
    if (typeof cand === 'string' && cand.includes('@s.whatsapp.net')) {
      const [user] = cand.split('@')
      const digits = user.split(':')[0].replace(/\D/g, '')
      if (digits.length >= 7) return `${digits}@s.whatsapp.net`
    }
  }

  // 3. Extrai dígitos de telefone limpos de qualquer JID/número (ex: +55 41 9659-6620)
  for (const cand of [replyJid, senderJid, jid]) {
    if (typeof cand === 'string') {
      const user = cand.split('@')[0]
      const digits = user.replace(/\D/g, '')
      if (digits.length >= 7 && !cand.endsWith('@lid')) {
        return `${digits}@s.whatsapp.net`
      }
    }
  }

  // 4. Se for @lid, limpa sufixo de dispositivo
  for (const cand of [replyJid, senderJid, jid]) {
    if (typeof cand === 'string' && cand.includes('@lid')) {
      const [user, domain] = cand.split('@')
      return `${user.split(':')[0]}@${domain}`
    }
  }

  // 5. Fallback limpo (strip device suffix)
  if (jid.includes(':') && jid.includes('@')) {
    const [user, domain] = jid.split('@')
    return `${user.split(':')[0]}@${domain}`
  }

  return jid
}

/** Um card por conversa (jid): preview = última mensagem (recebida ou enviada); histórico completo no overlay. */
function buildConversationSummaries(history: Message[], contactsList?: WaContact[]): ConversationSummary[] {
  const contactsIndex = buildContactsIndex(contactsList)
  const byKey = new Map<string, Message[]>()

  // Mapeia nomes não genéricos para chaves canônicas encontradas no histórico
  const nameToKey = new Map<string, string>()
  for (const msg of history) {
    if (msg.isGroup || msg.jid?.endsWith('@g.us')) continue
    const key = getConversationGroupKey(msg, contactsIndex)
    if (
      msg.from &&
      msg.from !== 'Você' &&
      msg.from !== 'Contato' &&
      msg.from !== 'Grupo' &&
      !msg.from.includes('Chamada em curso') &&
      !/^\+?\d{14,}$/.test(msg.from.trim())
    ) {
      const normalizedName = msg.from.trim().toLowerCase()
      if (!nameToKey.has(normalizedName) || key.endsWith('@s.whatsapp.net')) {
        nameToKey.set(normalizedName, key)
      }
    }
  }

  for (const msg of history) {
    let key = getConversationGroupKey(msg, contactsIndex)
    if (!msg.isGroup && !msg.jid?.endsWith('@g.us') && msg.from) {
      const normalizedName = msg.from.trim().toLowerCase()
      if (nameToKey.has(normalizedName)) {
        const canonicalKey = nameToKey.get(normalizedName)!
        if (key.endsWith('@lid') && canonicalKey.endsWith('@s.whatsapp.net')) {
          key = canonicalKey
        }
      }
    }
    const list = byKey.get(key) || []
    list.push(msg)
    byKey.set(key, list)
  }

  // Unifica mensagens @lid órfãs (ex: enviadas antes da sync de contato) com a conversa 1:1
  const standardKeys = [...byKey.keys()].filter((k) => !k.endsWith('@g.us') && k.endsWith('@s.whatsapp.net'))
  if (standardKeys.length === 1) {
    const singleStandardKey = standardKeys[0]
    for (const [key, msgs] of [...byKey.entries()]) {
      if (key !== singleStandardKey && key.endsWith('@lid')) {
        const dest = byKey.get(singleStandardKey) || []
        dest.push(...msgs)
        byKey.set(singleStandardKey, dest)
        byKey.delete(key)
      }
    }
  }

  const summaries: ConversationSummary[] = []

  for (const [key, messages] of byKey) {
    const sorted = [...messages].sort(
      (a, b) => normalizeTimestamp(a.timestamp) - normalizeTimestamp(b.timestamp)
    )
    const turns = buildTurns(sorted)
    if (turns.length === 0) continue

    const latestTurn = turns[turns.length - 1]
    const latestIncoming =
      [...sorted].reverse().find((m) => m.direction === 'incoming') || latestTurn.incoming
    const lastMessage = sorted[sorted.length - 1]
    const profilePicUrl =
      [...sorted].reverse().find((m) => m.profilePicUrl && !isProfilePicUrlExpired(m.profilePicUrl))?.profilePicUrl || null
    const isGroup = messages.some((m) => m.isGroup || m.jid?.endsWith('@g.us'))
    const groupName = isGroup
      ? ([...sorted].reverse().find((m) => m.groupName)?.groupName ?? latestIncoming.groupName ?? 'Grupo')
      : null

    const matchedContact =
      contactsIndex.byJid.get(key) ||
      contactsIndex.byLid.get(key) ||
      (key.endsWith('@s.whatsapp.net') ? contactsIndex.byPhone.get(key.split('@')[0]) : null)

    const cleanFromName = [...sorted].reverse().find(
      (m) =>
        m.from &&
        m.from !== 'Você' &&
        m.from !== 'Contato' &&
        !m.from.includes('Chamada em curso') &&
        !m.from.endsWith('@lid') &&
        !/^\+?\d{14,}$/.test(m.from.trim())
    )?.from

    const contactLabel = isGroup
      ? (groupName || 'Grupo')
      : (matchedContact?.displayName ||
         matchedContact?.name ||
         matchedContact?.notify ||
         cleanFromName ||
         (latestTurn.incoming.from &&
          latestTurn.incoming.from !== 'Você' &&
          latestTurn.incoming.from !== 'Contato' &&
          !latestTurn.incoming.from.endsWith('@lid') &&
          !/^\+?\d{14,}$/.test(latestTurn.incoming.from.trim())
            ? latestTurn.incoming.from
            : null) ||
         (key.endsWith('@s.whatsapp.net') ? `+${key.split('@')[0]}` : matchedContact?.phone ? `+${matchedContact.phone}` : 'Contato'))

    let preferredJid =
      [...sorted]
        .reverse()
        .map((m) => m.replyJid || m.jid)
        .find((j) => typeof j === 'string' && (isGroup ? j.endsWith('@g.us') : j.endsWith('@s.whatsapp.net')) && !j.includes(':')) ||
      (key.includes('@') ? key : lastMessage.jid)

    if (preferredJid && preferredJid.endsWith('@lid') && contactsIndex.byLid.has(preferredJid)) {
      preferredJid = contactsIndex.byLid.get(preferredJid)!.id
    }

    summaries.push({
      jid: preferredJid,
      turns,
      latestIncoming: latestTurn.incoming,
      latestReplies: latestTurn.replies,
      lastMessage,
      incomingCount: turns.length,
      contactLabel,
      isGroup,
      groupName,
      profilePicUrl
    })
  }

  summaries.sort((a, b) => {
    const aLatest = a.turns[a.turns.length - 1]
    const bLatest = b.turns[b.turns.length - 1]
    const aMax = Math.max(
      normalizeTimestamp(aLatest.incoming.timestamp),
      ...aLatest.replies.map((r) => normalizeTimestamp(r.timestamp))
    )
    const bMax = Math.max(
      normalizeTimestamp(bLatest.incoming.timestamp),
      ...bLatest.replies.map((r) => normalizeTimestamp(r.timestamp))
    )
    return bMax - aMax
  })

  return summaries
}

/** Message timestamps may arrive in seconds or ms; the ledger stores seconds. */
function messageTimestampSeconds(ts: number | undefined): number {
  const n = Number(ts) || 0
  if (!n) return 0
  return n > 1e12 ? Math.floor(n / 1000) : Math.floor(n)
}

/**
 * Converts a conversation summary into the ledger item. Aliases cover the JID
 * formats the same chat can arrive in (@lid, @s.whatsapp.net, digits, device
 * suffix) so a deletion survives WhatsApp re-sync and contact re-resolution.
 * For groups only the group JID is used — participant addresses must never
 * match a 1:1 conversation.
 */
function conversationLedgerItem(
  convo: ConversationSummary,
  contacts: WaContact[]
): RecentConversationItem {
  const aliases: Array<string | null | undefined> = [
    convo.jid,
    convo.lastMessage?.jid,
    convo.lastMessage?.replyJid,
    convo.latestIncoming?.jid
  ]
  if (!convo.isGroup) {
    aliases.push(convo.latestIncoming?.senderJid)
    const contact = contacts.find(
      (candidate) =>
        candidate.id === convo.jid ||
        isSameChat(candidate.id, convo.jid) ||
        (candidate.lid ? isSameChat(candidate.lid, convo.jid) : false) ||
        (candidate.phone ? isSameChat(`${candidate.phone}@s.whatsapp.net`, convo.jid) : false)
    )
    if (contact) {
      aliases.push(contact.id, contact.lid, contact.phone ? `${contact.phone}@s.whatsapp.net` : null)
    }
  }
  return {
    jid: convo.jid,
    aliases,
    label: convo.contactLabel,
    groupName: convo.groupName,
    isGroup: convo.isGroup,
    lastMessageAt: messageTimestampSeconds(convo.lastMessage?.timestamp)
  }
}

function WhatsAppIcon({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        d="M12 2.5C6.753 2.5 2.5 6.753 2.5 12c0 1.7.446 3.296 1.226 4.684L2.5 21.5l4.916-1.29A9.45 9.45 0 0 0 12 21.5c5.247 0 9.5-4.253 9.5-9.5S17.247 2.5 12 2.5z"
        fill="none"
        stroke="#25D366"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      <path
        d="M16.3 14.66c-.2.56-1.18 1.08-1.64 1.12-.42.04-.96.2-2.78-.52-2.32-.92-3.78-3.28-3.9-3.44-.12-.16-.94-1.24-.94-2.36 0-1.12.58-1.68.8-1.9.2-.22.44-.28.6-.28h.46c.14 0 .34.04.52.48l.92 2.24c.08.2.12.4.02.64-.08.16-.18.36-.3.48-.12.12-.24.26-.1.48.52.88 1.16 1.56 2.06 2.08.22.14.38.08.54-.08.14-.16.66-.76.84-1 .18-.24.36-.2.64-.1.26.1 1.68.8 1.96.94.28.14.48.2.54.32.08.12.08.68-.14 1.28z"
        fill="#25D366"
      />
    </svg>
  )
}

// Fallback labels for tools/params not yet covered by locales; toolLabel/paramLabel prefer t().
const TOOL_LABELS: Record<string, string> = {
  send_message: 'Enviar mensagem',
  list_contacts: 'Listar contatos',
  add_contact: 'Adicionar contato',
  remove_contact: 'Remover contato',
  get_stats: 'Estatísticas',
  get_history: 'Histórico',
  get_wa_contacts: 'Buscar contatos',
  get_wa_groups: 'Buscar grupos'
}

const PARAM_LABELS: Record<string, string> = {
  contact: 'Contato ou número',
  message: 'Mensagem',
  image: 'Imagem',
  media: 'Imagem'
}

const PLACEHOLDERS = [
  { token: '{contact}', label: 'Contato' },
  { token: '{message}', label: 'Texto' },
  { token: '{timestamp}', label: 'Horário' },
  { token: '{isGroup}', label: 'É grupo' },
  { token: '{event.imageDataUri}', label: 'Imagem' }
]

const ENTITY_PARAMS = new Set(['contact'])

interface AutomationWhen {
  contact?: string
  groupName?: string
  isGroup?: string
  startsWith?: string
  endsWith?: string
  contains?: string
}

interface AutomationAction {
  id?: string
  target: string
  tool: string
  args?: Record<string, unknown>
  when?: AutomationWhen
}
interface CatalogParam {
  type?: string
  description?: string
  default?: unknown
  enum?: string[]
}
interface CatalogTool {
  name: string
  description?: string
  parameters?: { properties?: Record<string, CatalogParam> } | null
}
interface CatalogExt {
  id: string
  name?: string
  installed?: boolean
  enabled?: boolean
  tools?: CatalogTool[]
}

function humanizeKey(key: string): string {
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

type TranslateFn = (key: string, vars?: Record<string, string | number>) => string

function resolveWithFallback(t: TranslateFn, key: string, fallback: string): string {
  const resolved = t(key)
  return resolved === key ? fallback : resolved
}

function toolLabel(t: TranslateFn, name: string): string {
  return resolveWithFallback(t, `tools.${name}`, TOOL_LABELS[name] || humanizeKey(name))
}

function paramLabel(t: TranslateFn, name: string): string {
  return resolveWithFallback(t, `params.${name}`, PARAM_LABELS[name] || humanizeKey(name))
}

function formatActionArgsI18n(t: TranslateFn, args?: Record<string, unknown>): string {
  if (!args) return ''
  return Object.entries(args)
    .filter(([, v]) => !(typeof v === 'string' && !v.trim()))
    .map(([k, v]) => {
      const val = v && typeof v === 'object' ? JSON.stringify(v) : String(v)
      return `${paramLabel(t, k)}: ${val}`
    })
    .join(' · ')
}

function formatWhenI18n(t: TranslateFn, when?: AutomationWhen): string {
  if (!when) return ''
  const parts: string[] = []
  if (when.contact?.trim()) parts.push(t('automations.contact', { contact: when.contact.trim() }))
  if (when.groupName?.trim()) parts.push(t('automations.group', { group: when.groupName.trim() }))
  if (when.isGroup === 'true') parts.push(t('automations.group_messages'))
  if (when.isGroup === 'false') parts.push(t('automations.direct_messages'))
  if (when.startsWith?.trim()) parts.push(t('automations.starts_with', { text: when.startsWith.trim() }))
  if (when.endsWith?.trim()) parts.push(t('automations.ends_with', { text: when.endsWith.trim() }))
  if (when.contains?.trim()) parts.push(t('automations.contains', { text: when.contains.trim() }))
  return parts.join(', ')
}

// Ao editar uma ação, remove valores que são apenas um placeholder solto de
// outro contexto (ex.: "{event.imageDataUri}") salvos por versões antigas.
const SOLO_PLACEHOLDER = /^\{[a-zA-Z0-9_.]+\}$/
function cleanSavedArgs(args?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(args || {})) {
    if (typeof v === 'string' && SOLO_PLACEHOLDER.test(v.trim())) continue
    out[k] = v
  }
  return out
}

/**
 * Modal de automações (MOM-115): lê o catálogo de extensões do host e deixa o
 * usuário montar actions (evento → ação) de forma genérica, salvas via
 * set_actions/get_actions.
 */
function AutomationsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const [catalog, setCatalog] = useState<CatalogExt[]>([])
  const [actions, setActions] = useState<AutomationAction[]>([])
  const [loading, setLoading] = useState(true)
  const [showDraft, setShowDraft] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [target, setTarget] = useState('')
  const [tool, setTool] = useState('')
  const [draftArgs, setDraftArgs] = useState<Record<string, unknown>>({})
  const [draftWhen, setDraftWhen] = useState<AutomationWhen>({})

  const load = () => {
    setLoading(true)
    Promise.all([
      api.get('/extensions'),
      api.post('/extensions/whatsapp/command', { toolName: 'get_actions' })
    ])
      .then(([cat, act]) => {
        const installed = ((cat.data || []) as CatalogExt[]).filter(
          (e: CatalogExt) =>
            e.installed !== false &&
            e.enabled !== false &&
            Array.isArray(e.tools) &&
            e.tools.length > 0
        )
        setCatalog(installed)
        setActions((act.data?.actions || []) as AutomationAction[])
        if (installed.length > 0) setTarget((prev) => prev || installed[0].id)
      })
      .catch(() => {})
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    if (open) {
      setShowDraft(false)
      setEditingId(null)
      setDraftWhen({})
      setSaveState('idle')
      load()
    }
  }, [open])

  const targetExt = catalog.find((e) => e.id === target)
  const toolDef = targetExt?.tools?.find((t) => t.name === tool)
  const props = toolDef?.parameters?.properties || {}

  function selectTarget(next: string) {
    setTarget(next)
    const ext = catalog.find((e) => e.id === next)
    const first = ext?.tools?.find((t) => t.name !== 'get_actions' && t.name !== 'set_actions') || ext?.tools?.[0]
    setTool(first?.name || '')
    setDraftArgs(first ? defaultArgsFor(first) : {})
  }

  function selectTool(next: string) {
    setTool(next)
    const def = targetExt?.tools?.find((t) => t.name === next)
    setDraftArgs(defaultArgsFor(def))
  }

  function defaultArgsFor(def?: CatalogTool): Record<string, unknown> {
    const out: Record<string, unknown> = {}
    for (const [key, param] of Object.entries(def?.parameters?.properties || {})) {
      const d = param && param.default
      // Não pré-preenche placeholders {token} vindos do schema de outra
      // extensão (ex.: {event.imageDataUri} do Vision).
      out[key] = typeof d === 'string' && d.includes('{') ? '' : (d ?? '')
    }
    return out
  }

  function persist(next: AutomationAction[]) {
    setActions(next)
    setSaveState('saving')
    api
      .post('/extensions/whatsapp/command', { toolName: 'set_actions', args: { actions: next } })
      .then(() => setSaveState('saved'))
      .catch(() => setSaveState('error'))
  }

  function startEdit(a: AutomationAction) {
    setEditingId(a.id || null)
    setTarget(a.target)
    setTool(a.tool)
    setDraftArgs(cleanSavedArgs(a.args))
    setDraftWhen(a.when ? { ...a.when } : {})
    setShowDraft(true)
  }

  function cancelDraft() {
    setShowDraft(false)
    setEditingId(null)
  }

  function saveDraft() {
    if (!target || !tool) return
    const clean: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(draftArgs)) {
      if (typeof value === 'string' && !value.trim()) continue
      clean[key] = value
    }
    const cleanWhen: AutomationWhen = {}
    for (const key of ['contact', 'groupName', 'isGroup', 'startsWith', 'endsWith', 'contains'] as const) {
      const value = draftWhen[key]
      if (typeof value === 'string' && value.trim()) cleanWhen[key] = value.trim()
    }
    const entry: AutomationAction = {
      id: editingId || `act-${Date.now()}`,
      target,
      tool,
      args: Object.keys(clean).length ? clean : undefined,
      when: Object.keys(cleanWhen).length ? cleanWhen : undefined
    }
    const next = editingId
      ? actions.map((a) => (a.id === editingId ? entry : a))
      : [...actions, entry]
    persist(next)
    cancelDraft()
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-lg bg-card border border-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-4 border-b border-border bg-input/40 shrink-0">
          <h2 className="text-base font-bold text-text">{t('page.automations')}</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-text-muted hover:text-text rounded-lg p-1.5 hover:bg-input transition-colors"
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto custom-scrollbar flex-1">
          <p className="text-xs text-text-muted">
            {t('page.automations_desc')}
          </p>

          {loading ? (
            <p className="text-xs text-text-muted">{t('page.loading_actions')}</p>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-text">{t('page.actions')}</span>
                <button
                  type="button"
                  onClick={showDraft ? cancelDraft : () => setShowDraft(true)}
                  className="text-[11px] font-medium text-accent hover:text-accent-muted border border-accent/30 hover:border-accent px-2.5 py-1 rounded-lg transition-colors"
                >
                  {showDraft ? t('page.cancel') : t('page.add_action')}
                </button>
              </div>

              {actions.length === 0 && !showDraft ? (
                <p className="text-[11px] text-text-muted">
                  {t('page.no_automations', { tokens: PLACEHOLDERS.map((p) => p.token).join(', ') })}{' '}
                  {PLACEHOLDERS.map((p) => p.token).join(', ')}
                </p>
              ) : null}

              {actions.map((a, i) => (
                <div
                  key={a.id || i}
                  className="flex items-start justify-between gap-2 bg-input/40 border border-border/50 rounded-xl px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-text">
                      {catalog.find((e) => e.id === a.target)?.name || a.target}
                      <span className="text-text-muted"> / </span>
                      {toolLabel(t, a.tool)}
                    </div>
                    {a.when && Object.keys(a.when).length > 0 ? (
                      <div className="text-[11px] text-accent truncate">
                        {t('page.when', { condition: formatWhenI18n(t, a.when) })}
                      </div>
                    ) : null}
                    {a.args && Object.keys(a.args).length > 0 ? (
                      <div className="text-[11px] text-text-muted truncate">{formatActionArgsI18n(t, a.args)}</div>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => startEdit(a)}
                      title={t('page.edit')}
                      aria-label={t('page.edit')}
                      className="text-text-muted hover:text-accent text-sm p-0.5"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      onClick={() => persist(actions.filter((_, j) => j !== i))}
                      className="text-text-muted hover:text-error text-sm"
                      aria-label={t('page.remove')}
                    >
                      ×
                    </button>
                  </div>
                </div>
              ))}

              {showDraft ? (
                <div className="space-y-3 bg-input/30 border border-border/50 rounded-xl p-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-text-muted mb-1">
                      {t('page.trigger_label')}
                    </label>
                    <div className="space-y-2">
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">{t('page.trigger_contact')}</label>
                        <SearchableInput
                          target="whatsapp"
                          paramKey="contact"
                          value={draftWhen.contact ?? ''}
                          onChange={(v) => setDraftWhen((d) => ({ ...d, contact: v }))}
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">{t('page.trigger_group')}</label>
                        <input
                          type="text"
                          value={draftWhen.groupName ?? ''}
                          onChange={(e) => setDraftWhen((d) => ({ ...d, groupName: e.target.value }))}
                          placeholder={t('page.trigger_any')}
                          className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text placeholder:text-text-muted focus:outline-none focus:border-accent/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">
                          {t('page.trigger_group_type')}
                        </label>
                        <select
                          value={draftWhen.isGroup ?? ''}
                          onChange={(e) => setDraftWhen((d) => ({ ...d, isGroup: e.target.value }))}
                          className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text focus:outline-none focus:border-accent/50"
                        >
                          <option value="">{t('page.trigger_any')}</option>
                          <option value="true">{t('page.trigger_groups')}</option>
                          <option value="false">{t('page.trigger_direct')}</option>
                        </select>
                      </div>

                      <div className="pt-1 border-t border-border/40">
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">
                          {t('page.trigger_starts')}
                        </label>
                        <input
                          type="text"
                          value={draftWhen.startsWith ?? ''}
                          onChange={(e) => setDraftWhen((d) => ({ ...d, startsWith: e.target.value }))}
                          placeholder={t('page.trigger_placeholder_starts')}
                          className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text placeholder:text-text-muted focus:outline-none focus:border-accent/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">
                          {t('page.trigger_ends')}
                        </label>
                        <input
                          type="text"
                          value={draftWhen.endsWith ?? ''}
                          onChange={(e) => setDraftWhen((d) => ({ ...d, endsWith: e.target.value }))}
                          placeholder={t('page.trigger_placeholder_ends')}
                          className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text placeholder:text-text-muted focus:outline-none focus:border-accent/50"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">
                          {t('page.trigger_contains')}
                        </label>
                        <input
                          type="text"
                          value={draftWhen.contains ?? ''}
                          onChange={(e) => setDraftWhen((d) => ({ ...d, contains: e.target.value }))}
                          placeholder={t('page.trigger_placeholder_contains')}
                          className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text placeholder:text-text-muted focus:outline-none focus:border-accent/50"
                        />
                      </div>

                      <p className="text-[10px] text-text-muted">
                        {t('page.trigger_hint')}
                      </p>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-text-muted mb-1">
                      {t('page.target_ext')}
                    </label>
                    <select
                      value={target}
                      onChange={(e) => selectTarget(e.target.value)}
                      className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text focus:outline-none focus:border-accent/50"
                    >
                      {catalog.length === 0 ? (
                        <option value="">{t('page.target_none')}</option>
                      ) : null}
                      {catalog.map((ext) => (
                        <option key={ext.id} value={ext.id}>
                          {ext.name || ext.id}
                        </option>
                      ))}
                    </select>
                  </div>

                  {toolDef ? (
                    <>
                      <div>
                        <label className="block text-[11px] font-semibold text-text-muted mb-1">{t('page.action_label')}</label>
                        <select
                          value={tool}
                          onChange={(e) => selectTool(e.target.value)}
                          className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text focus:outline-none focus:border-accent/50"
                        >
                          {targetExt?.tools
                            ?.filter((toolItem) => toolItem.name !== 'get_actions' && toolItem.name !== 'set_actions')
                            .map((toolItem) => (
                              <option key={toolItem.name} value={toolItem.name}>
                                {toolLabel(t, toolItem.name)}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="space-y-2">
                        {Object.entries(props).map(([key, param]) => (
                          <div key={key}>
                            <label className="block text-[11px] font-semibold text-text-muted mb-1">
                              {paramLabel(t, key)}
                              {param?.default !== undefined ? t('page.action_prefilled') : ''}
                            </label>
                            {param?.enum ? (
                              <select
                                value={String(draftArgs[key] ?? '')}
                                onChange={(e) => setDraftArgs((d) => ({ ...d, [key]: e.target.value }))}
                                className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text focus:outline-none focus:border-accent/50"
                              >
                                {param.enum.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            ) : ENTITY_PARAMS.has(key) ? (
                              <SearchableInput
                                target={target}
                                paramKey={key}
                                value={String(draftArgs[key] ?? '')}
                                onChange={(v) => setDraftArgs((d) => ({ ...d, [key]: v }))}
                              />
                            ) : (
                              <input
                                type="text"
                                value={String(draftArgs[key] ?? '')}
                                onChange={(e) => setDraftArgs((d) => ({ ...d, [key]: e.target.value }))}
                                placeholder={param?.description || ''}
                                className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text placeholder:text-text-muted focus:outline-none focus:border-accent/50"
                              />
                            )}
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {PLACEHOLDERS.map((p) => (
                          <button
                            key={p.token}
                            type="button"
                            onClick={() =>
                              setDraftArgs((d) => {
                                const firstEmpty = Object.keys(props).find(
                                  (k) => !String(d[k] ?? '').trim()
                                )
                                if (!firstEmpty) return d
                                return { ...d, [firstEmpty]: p.token }
                              })
                            }
                            className="text-[10px] text-text-muted border border-border/50 hover:border-accent/50 hover:text-accent rounded-lg px-2 py-0.5 transition-colors"
                          >
                            {p.label} {p.token}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={saveDraft}
                        className="text-[11px] font-semibold bg-accent hover:bg-accent/90 text-white px-3 py-1.5 rounded-lg transition-colors"
                      >
                        {editingId ? t('page.save_changes') : t('page.use_action')}
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>

        <div className="px-5 py-3 border-t border-border shrink-0 flex items-center justify-between gap-2">
          <span
            className={`text-[11px] ${saveState === 'error' ? 'text-error' : saveState === 'saved' ? 'text-dev' : 'text-text-muted'}`}
          >
            {saveState === 'saving'
              ? t('page.saving')
              : saveState === 'saved'
                ? t('page.saved')
                : saveState === 'error'
                  ? t('page.save_error')
                  : t('page.auto_save')}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="text-xs font-semibold bg-accent hover:bg-accent/90 text-white px-5 py-2 rounded-xl transition-colors"
          >
            {t('panel.close')}
          </button>
        </div>
      </div>
    </div>
  )
}

function SearchableInput({
  paramKey,
  target,
  value,
  onChange
}: {
  paramKey: string
  target: string
  value: string
  onChange: (v: string) => void
}) {
  const { t } = useI18n()
  const [options, setOptions] = useState<string[]>([])
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let cancelled = false
    const listTool = paramKey === 'contact' ? 'get_wa_contacts' : null
    if (!listTool) return
    api
      .post(`/extensions/${target}/command`, { toolName: listTool, args: {} })
      .then((res) => {
        if (cancelled || !res.ok) return
        const items = res.data?.contacts
        const names = (items || [])
          .map((c: WaContact) => c.displayName || c.name || c.notify || c.phone || '')
          .filter(Boolean) as string[]
        setOptions(Array.from(new Set(names)))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [paramKey, target])

  const normalize = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')

  const filtered = value.trim()
    ? options.filter((o) => normalize(o).includes(normalize(value)))
    : options

  return (
    <div className="relative">
      <input
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={options.length > 0 ? t('page.contact_placeholder_search') : t('page.contact_placeholder_number')}
        className="w-full bg-input border border-border/50 rounded-xl px-3 py-2 text-sm text-text placeholder:text-text-muted focus:outline-none focus:border-accent/50"
      />
      {open && filtered.length > 0 ? (
        <div className="absolute z-20 mt-1 w-full max-h-40 overflow-y-auto bg-card border border-border rounded-xl shadow-xl custom-scrollbar">
          {filtered.slice(0, 30).map((opt) => (
            <button
              key={opt}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault()
                onChange(opt)
                setOpen(false)
              }}
              className="block w-full text-left px-3 py-1.5 text-xs text-text hover:bg-accent/15 hover:text-accent transition-colors"
            >
              {opt}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

const LOCAL_STORAGE_SESSION_KEY = 'momai_whatsapp_has_session'
const LOCAL_STORAGE_STATS_KEY = 'momai_whatsapp_cached_stats'
const LOCAL_STORAGE_HISTORY_KEY = 'momai_whatsapp_cached_history'
const LOCAL_STORAGE_CONTACTS_KEY = 'momai_whatsapp_cached_contacts'
const LOCAL_STORAGE_GROUPS_KEY = 'momai_whatsapp_cached_groups'
const LOCAL_STORAGE_DELETED_JIDS_KEY = 'momai_whatsapp_deleted_jids'

function getDeletedJidsList(): string[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_JIDS_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

function rememberDeletedJid(jid: string) {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_JIDS_KEY)
    const set = new Set<string>(raw ? JSON.parse(raw) : [])
    set.add(jid)
    if (jid.includes(':') && jid.includes('@')) {
      const [user, domain] = jid.split('@')
      set.add(`${user.split(':')[0]}@${domain}`)
    }
    localStorage.setItem(LOCAL_STORAGE_DELETED_JIDS_KEY, JSON.stringify([...set]))
  } catch {}
}

function forgetDeletedJid(jid: string) {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_JIDS_KEY)
    if (!raw) return
    const list: string[] = JSON.parse(raw)
    const next = list.filter((item) => !isSameChat(item, jid))
    localStorage.setItem(LOCAL_STORAGE_DELETED_JIDS_KEY, JSON.stringify(next))
  } catch {}
}

// Migração única (05/10/2026): restaura Piriguetes + Paisão nas listas.
// Remove os tombstones locais dessas conversas para que contatos, grupos e
// mensagens futuras voltem a aparecer. O histórico antigo continua apagado
// (linhas já removidas do banco).
function migrateRestoredConversations() {
  try {
    const jids = [
      '120363409570599269@g.us',
      '120363409570599269',
      '554196863850@s.whatsapp.net',
      '554196863850',
      '179423064117270@lid',
      '179423064117270'
    ]
    const raw = localStorage.getItem(LOCAL_STORAGE_DELETED_JIDS_KEY)
    if (raw) {
      const list: string[] = JSON.parse(raw)
      const next = list.filter((item) => !jids.some((j) => isSameChat(item, j) || item === j))
      if (next.length !== list.length) {
        localStorage.setItem(LOCAL_STORAGE_DELETED_JIDS_KEY, JSON.stringify(next))
      }
    }
  } catch {}
  try {
    const rawN = localStorage.getItem('momai_whatsapp_deleted_names')
    if (rawN) {
      const map = JSON.parse(rawN) || {}
      const drop = ['piriguetes', 'pireguetes', 'paisao', 'paiso']
      let changed = false
      for (const k of Object.keys(map)) {
        if (drop.includes(k)) {
          delete map[k]
          changed = true
        }
      }
      if (changed) localStorage.setItem('momai_whatsapp_deleted_names', JSON.stringify(map))
    }
  } catch {}
}
try {
  migrateRestoredConversations()
} catch {}

function getInitialHasSession(): boolean {
  try {
    return localStorage.getItem(LOCAL_STORAGE_SESSION_KEY) === 'true'
  } catch {
    return false
  }
}

function getInitialCachedStats() {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_STATS_KEY)
    if (raw) return JSON.parse(raw)
  } catch {}
  return { totalMessages: 0, monitoredCount: 0, syncedContacts: 0 }
}

function getInitialCachedHistory(): Message[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_HISTORY_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      const deleted = getDeletedJidsList()
      const deletedNames = getDeletedNamesMap()
      const ledger = loadRecentConversations(deleted)
      if (Array.isArray(parsed)) {
        return parsed.filter((m: Message) => {
          if (isDeletedByName(m, deletedNames)) return false
          if (isMessageHiddenByLedger(ledger, m)) return false
          const isGroupMsg = Boolean(m.isGroup || m.jid?.endsWith('@g.us'))
          if (isGroupMsg) {
            return !deleted.some(
              (d) => isSameChat(m.jid, d) || isSameChat(m.replyJid || '', d)
            )
          }
          return !deleted.some(
            (d) =>
              isSameChat(m.jid, d) ||
              isSameChat(m.senderJid || '', d) ||
              isSameChat(m.replyJid || '', d)
          )
        })
      }
    }
  } catch {}
  return []
}

function getInitialCachedContacts(): WaContact[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_CONTACTS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed.filter((c: WaContact) => c && c.id && !c.id.endsWith('@lid'))
      }
    }
  } catch {}
  return []
}

function getInitialCachedGroups(): WaContact[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_GROUPS_KEY)
    if (raw) return JSON.parse(raw)
  } catch {}
  return []
}

const _initialStats = getInitialCachedStats()

const CONNECTED_HISTORY_POLL_MS = 10_000

// Module-level cache: survives component re-mounts (tab switches) so the UI
// never flashes the QR screen or empty lists when the user returns to an already-connected
// session. Cleared only on explicit disconnect / logged_out.
const _stateCache = {
  connected: getInitialHasSession(),
  hasCredentials: getInitialHasSession(),
  totalMessages: _initialStats.totalMessages,
  syncedContacts: _initialStats.syncedContacts,
  monitoredCount: _initialStats.monitoredCount,
  history: getInitialCachedHistory(),
  paginatedContacts: getInitialCachedContacts(),
  paginatedGroups: getInitialCachedGroups(),
  avatars: {} as Record<string, string | null>,
  statsLoaded: false
}

export default function WhatsAppView() {
  const { locale, t } = useI18n()
  const { unreadJids, markUnread, markRead } = useUnreadConversations()
  const [connected, _setConnected] = useState(_stateCache.connected)
  const [totalMessages, setTotalMessages] = useState(_stateCache.totalMessages)
  const [syncedContacts, setSyncedContacts] = useState(_stateCache.syncedContacts)
  const [monitoredCount, setMonitoredCount] = useState(_stateCache.monitoredCount)
  const [history, _setHistory] = useState<Message[]>(_stateCache.history)
  // Internal "Últimas Mensagens" ledger: survives restarts and ignores stale
  // WhatsApp history re-sync, so deleted conversations stay deleted.
  const [recentConversations, setRecentConversations] = useState<RecentConversationsStore>(() =>
    loadRecentConversations(getDeletedJidsList())
  )
  const [qrUrl, setQrUrl] = useState<string | null>(null)
  const [qrError, setQrError] = useState<string | null>(null)
  const [statsLoaded, setStatsLoaded] = useState(_stateCache.statsLoaded)
  const [hasCredentials, _setHasCredentials] = useState(_stateCache.hasCredentials)
  const [pairingActive, setPairingActive] = useState(false)
  const [connectionStatus, setConnectionStatus] = useState<'connected' | 'reconnecting' | 'disconnected'>(
    _stateCache.connected ? 'connected' : 'disconnected'
  )
  const [showQrFallback, setShowQrFallback] = useState(
    !_stateCache.hasCredentials && !_stateCache.connected
  )
  const disconnectGraceTimerRef = useRef<NodeJS.Timeout | null>(null)
  const explicitDisconnectRef = useRef(false)
  const pendingQrRef = useRef<string | null>(null)
  const connectedAtRef = useRef<number>(0)

  // Wrappers that also update the module-level cache and localStorage
  const setConnected = useCallback((v: boolean) => {
    _stateCache.connected = v
    _setConnected(v)
  }, [])

  const setHasCredentials = useCallback((v: boolean) => {
    _stateCache.hasCredentials = v
    _setHasCredentials(v)
    try {
      if (v) {
        localStorage.setItem(LOCAL_STORAGE_SESSION_KEY, 'true')
      } else {
        localStorage.removeItem(LOCAL_STORAGE_SESSION_KEY)
      }
    } catch {}
  }, [])

  const setHistory = useCallback((action: Message[] | ((prev: Message[]) => Message[])) => {
    _setHistory((prev) => {
      const next = typeof action === 'function' ? action(prev) : action
      _stateCache.history = next
      try {
        localStorage.setItem(LOCAL_STORAGE_HISTORY_KEY, JSON.stringify(next.slice(0, 100)))
      } catch {}
      return next
    })
  }, [])

  const clearDisconnectGraceTimer = useCallback(() => {
    if (disconnectGraceTimerRef.current) {
      clearTimeout(disconnectGraceTimerRef.current)
      disconnectGraceTimerRef.current = null
    }
  }, [])

  const qrRequestInFlight = useRef(false)
  const editingNameRef = useRef<string | null>(null)
  const editValueRef = useRef('')
  const [editingName, setEditingName] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [monitoringOverrides, setMonitoringOverrides] = useState<Record<string, boolean>>({})
  const [syncing, setSyncing] = useState(false)
  const syncingRef = useRef(false)

  const handleStartEdit = useCallback((id: string, initialValue: string) => {
    editingNameRef.current = id
    editValueRef.current = initialValue || ''
    setEditingName(id)
    setEditValue(initialValue || '')
  }, [])

  const handleCancelEdit = useCallback(() => {
    editingNameRef.current = null
    editValueRef.current = ''
    setEditingName(null)
  }, [])

  useEffect(() => {
    syncingRef.current = syncing
  }, [syncing])

  // Paginated contacts state
  const [contactsPage, setContactsPage] = useState(1)
  const [contactsPerPage] = useState(10)
  const [contactSearch, setContactSearch] = useState('')
  const [paginatedContacts, _setPaginatedContacts] = useState<WaContact[]>(_stateCache.paginatedContacts)
  const [totalFilteredContacts, setTotalFilteredContacts] = useState(0)
  const [contactsTotalPages, setContactsTotalPages] = useState(1)
  const [contactsLoading, setContactsLoading] = useState(false)

  const [groupsPage, setGroupsPage] = useState(1)
  const [groupsPerPage] = useState(10)
  const [groupSearch, setGroupSearch] = useState('')
  const [paginatedGroups, _setPaginatedGroups] = useState<WaContact[]>(_stateCache.paginatedGroups)
  const [totalFilteredGroups, setTotalFilteredGroups] = useState(0)
  const [groupsTotalPages, setGroupsTotalPages] = useState(1)
  const [groupsLoading, setGroupsLoading] = useState(false)

  const setPaginatedContacts = useCallback(
    (action: WaContact[] | ((prev: WaContact[]) => WaContact[])) => {
      _setPaginatedContacts((prev) => {
        const raw = typeof action === 'function' ? action(prev) : action
        const next = (raw || []).filter((c) => c && c.id && !c.id.endsWith('@lid'))
        _stateCache.paginatedContacts = next
        try {
          localStorage.setItem(LOCAL_STORAGE_CONTACTS_KEY, JSON.stringify(next.slice(0, 50)))
        } catch {}
        return next
      })
    },
    []
  )

  const setPaginatedGroups = useCallback(
    (action: WaContact[] | ((prev: WaContact[]) => WaContact[])) => {
      _setPaginatedGroups((prev) => {
        const next = typeof action === 'function' ? action(prev) : action
        _stateCache.paginatedGroups = next
        try {
          localStorage.setItem(LOCAL_STORAGE_GROUPS_KEY, JSON.stringify(next.slice(0, 50)))
        } catch {}
        return next
      })
    },
    []
  )

  const handleDeleteConversation = useCallback(
    async (convoJid: string) => {
      markRead(convoJid)
      rememberDeletedJid(convoJid)
      let ledgerItem: RecentConversationItem = {
        jid: convoJid,
        aliases: [convoJid],
        isGroup: convoJid.endsWith('@g.us'),
        lastMessageAt: 0
      }
      try {
        const prevHist = _stateCache.history
        if (Array.isArray(prevHist)) {
          const tcs = buildConversationSummaries(prevHist, paginatedContacts)
          const tc = tcs.find((c) => c.jid === convoJid || isSameChat(c.jid, convoJid))
          if (tc) {
            rememberDeletedNames([tc.contactLabel, tc.groupName])
            ledgerItem = conversationLedgerItem(tc, paginatedContacts)
          }
        }
      } catch (err) {
        console.error('[whatsapp] delete conversation lookup failed:', err)
      }
      // Durable extension-owned tombstone: independent from WhatsApp history
      // re-sync and resilient to @lid/@s.whatsapp.net drift. Written even when
      // the conversation is no longer in memory, so the restart can never
      // resurrect it from the local history cache.
      try {
        const ledger = markConversationDeleted(
          loadRecentConversations(getDeletedJidsList()),
          ledgerItem
        )
        persistRecentConversations(ledger)
        setRecentConversations(ledger)
      } catch (err) {
        console.error('[whatsapp] delete conversation ledger failed:', err)
      }
      const isConvoGroup = convoJid.endsWith('@g.us')
      try {
        await api.post('/extensions/whatsapp/command', {
          toolName: 'delete_message',
          args: { jid: convoJid }
        })
        setHistory((prev) => {
          const targetConvos = buildConversationSummaries(prev, paginatedContacts)
          const targetConvo = targetConvos.find((c) => c.jid === convoJid || isSameChat(c.jid, convoJid))
          if (targetConvo) {
            const index = buildContactsIndex(paginatedContacts)
            const targetGroupKey = getConversationGroupKey(targetConvo.lastMessage, index)
            return prev.filter((m) => {
              const isMsgGroup = Boolean(m.isGroup || m.jid?.endsWith('@g.us'))
              if (isConvoGroup || isMsgGroup) {
                if (isSameChat(m.jid, convoJid) || isSameChat(m.replyJid || '', convoJid)) {
                  return false
                }
                return true
              }
              const msgKey = getConversationGroupKey(m, index)
              if (msgKey === targetGroupKey) return false
              if (
                isSameChat(m.jid, convoJid) ||
                isSameChat(m.senderJid || '', convoJid) ||
                isSameChat(m.replyJid || '', convoJid)
              ) {
                return false
              }
              return true
            })
          }
          return prev.filter((m) => {
            const isMsgGroup = Boolean(m.isGroup || m.jid?.endsWith('@g.us'))
            if (isConvoGroup || isMsgGroup) {
              return !isSameChat(m.jid, convoJid) && !isSameChat(m.replyJid || '', convoJid)
            }
            return (
              !isSameChat(m.jid, convoJid) &&
              !isSameChat(m.senderJid || '', convoJid) &&
              !isSameChat(m.replyJid || '', convoJid)
            )
          })
        })
        if (!isConvoGroup) {
          setPaginatedContacts((prev) =>
            prev.filter((c) => !isSameChat(c.id, convoJid) && !(c.phone && isSameChat(c.phone, convoJid)))
          )
        }
      } catch (err) {
        console.error('[whatsapp] delete conversation failed:', err)
      }
    },
    [paginatedContacts, markRead, setHistory, setPaginatedContacts]
  )
  const [avatarsRefreshing, setAvatarsRefreshing] = useState(false)
  const [avatarByJid, setAvatarByJid] = useState<Record<string, string | null>>({})
  const [conversationsPage, setConversationsPage] = useState(1)
  const [conversationsPerPage] = useState(10)
  const [notificationsDisabled, setNotificationsDisabled] = useState(false)
  const [statusNotificationsDisabled, setStatusNotificationsDisabled] = useState(true)
  const [showNotificationDropdown, setShowNotificationDropdown] = useState(false)
  const notificationDropdownRef = useRef<HTMLDivElement>(null)
  const [showStatusDropdown, setShowStatusDropdown] = useState(false)
  const statusDropdownRef = useRef<HTMLDivElement>(null)
  const [showAutomations, setShowAutomations] = useState(false)
  const [pinnedJids, setPinnedJids] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem('momai_whatsapp_pinned_jids')
      return stored ? JSON.parse(stored) : []
    } catch {
      return []
    }
  })
  const [starredJids, setStarredJids] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem('momai_whatsapp_starred_jids')
      return stored ? JSON.parse(stored) : []
    } catch {
      return []
    }
  })
  const [selectedJids, setSelectedJids] = useState<string[]>([])

  const togglePinJid = useCallback((jid: string) => {
    setPinnedJids((prev) => {
      const next = prev.includes(jid) ? prev.filter((id) => id !== jid) : [jid, ...prev]
      try {
        localStorage.setItem('momai_whatsapp_pinned_jids', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])

  const toggleStarJid = useCallback((jid: string) => {
    setStarredJids((prev) => {
      const next = prev.includes(jid) ? prev.filter((id) => id !== jid) : [jid, ...prev]
      try {
        localStorage.setItem('momai_whatsapp_starred_jids', JSON.stringify(next))
      } catch {}
      return next
    })
  }, [])

  const toggleSelectJid = useCallback((jid: string) => {
    setSelectedJids((prev) =>
      prev.includes(jid) ? prev.filter((id) => id !== jid) : [...prev, jid]
    )
  }, [])

  const [toastMessage, setToastMessage] = useState<string | null>(null)
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const showToast = useCallback((msg: string) => {
    setToastMessage(msg)
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current)
    toastTimeoutRef.current = setTimeout(() => {
      setToastMessage(null)
    }, 2200)
  }, [])

  const [listMenu, setListMenu] = useState<{
    x: number
    y: number
    kind: 'conversation' | 'group' | 'contact'
    id: string
    label: string
    preview?: string
  } | null>(null)

  // Text shared from another extension (e.g. a Bible verse). Selecting any
  // contact or conversation consumes it once into the composer draft.
  const [pendingShareText, setPendingShareText] = useState<string | null>(
    () => readPendingShare()?.text ?? null
  )

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        notificationDropdownRef.current &&
        !notificationDropdownRef.current.contains(event.target as Node)
      ) {
        setShowNotificationDropdown(false)
      }
      if (
        statusDropdownRef.current &&
        !statusDropdownRef.current.contains(event.target as Node)
      ) {
        setShowStatusDropdown(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Incoming shares from other extensions arrive via sessionStorage (fresh
  // tab mount reads it above) or via a live event when already mounted.
  useEffect(() => {
    const handleShareIntent = (e: Event) => {
      const share = parseShareDetail((e as CustomEvent).detail)
      if (!share) return
      writePendingShare(share.text, share.source)
      setPendingShareText(share.text)
    }
    window.addEventListener(SHARE_EVENT, handleShareIntent)
    return () => window.removeEventListener(SHARE_EVENT, handleShareIntent)
  }, [])

  // Load notifications state
  useEffect(() => {
    api
      .post('/extensions/whatsapp/command', { toolName: 'get_settings' })
      .then((res) => {
        const data = res.data
        if (data?.settings?.notificationsDisabled !== undefined) {
          setNotificationsDisabled(data.settings.notificationsDisabled)
        }
        if (data?.settings?.statusNotificationsDisabled !== undefined) {
          setStatusNotificationsDisabled(data.settings.statusNotificationsDisabled)
        }
      })
      .catch(() => {})
  }, [])

  const toggleNotifications = async () => {
    const newState = !notificationsDisabled
    setNotificationsDisabled(newState)
    try {
      await api.post('/extensions/whatsapp/command', {
        toolName: 'update_settings',
        args: { notificationsDisabled: newState }
      })
    } catch {
      setNotificationsDisabled(!newState)
    }
  }

  const setStatusNotificationsPreference = async (disabled: boolean) => {
    const previous = statusNotificationsDisabled
    setStatusNotificationsDisabled(disabled)
    try {
      await api.post('/extensions/whatsapp/command', {
        toolName: 'update_settings',
        args: { statusNotificationsDisabled: disabled }
      })
    } catch {
      setStatusNotificationsDisabled(previous)
    }
  }

  const conversationSummaries = useMemo(
    () => buildConversationSummaries(history, paginatedContacts),
    [history, paginatedContacts]
  )

  // Feed the internal ledger with everything the extension knows. Tombstoned
  // conversations are ignored unless a newer message arrives (revival), so a
  // WhatsApp history re-sync can never resurrect a conversation the user
  // deleted. Runs after every history change (poll + realtime events).
  useEffect(() => {
    const current = loadRecentConversations(getDeletedJidsList())
    const next = applyRecentConversations(
      current,
      conversationSummaries.map((c) => conversationLedgerItem(c, paginatedContacts))
    )
    if (next === current) return
    persistRecentConversations(next)
    setRecentConversations(next)
  }, [conversationSummaries, paginatedContacts])

  const allConversations = useMemo(() => {
    const deletedJids = getDeletedJidsList()
    const deletedNames = getDeletedNamesMap()
    const raw = conversationSummaries
      .filter((c) => isConversationVisible(recentConversations, conversationLedgerItem(c, paginatedContacts)))
      .filter((c) => !deletedJids.some((d) => isSameChat(c.jid, d)))
      .filter((c) => {
        const t = Math.max(
          ...c.turns.map((t2) => Math.max(toMs(t2.incoming.timestamp), ...t2.replies.map((r) => toMs(r.timestamp))))
        )
        const names = [c.contactLabel, c.groupName].filter(Boolean) as string[]
        for (const n of names) {
          const delAt = deletedNames[normalizeDeletedName(n)]
          if (delAt && (!t || t <= Number(delAt))) return false
        }
        return true
      })
      .map((c) => ({
        ...c,
        profilePicUrl: avatarByJid[c.jid] ?? c.profilePicUrl ?? null
      }))
    return [...raw].sort((a, b) => {
      const aPinned = pinnedJids.includes(a.jid) ? 1 : 0
      const bPinned = pinnedJids.includes(b.jid) ? 1 : 0
      if (aPinned !== bPinned) return bPinned - aPinned
      return (
        normalizeTimestamp(b.lastMessage?.timestamp || 0) -
        normalizeTimestamp(a.lastMessage?.timestamp || 0)
      )
    })
  }, [conversationSummaries, recentConversations, paginatedContacts, avatarByJid, pinnedJids])

  interface PresenceRule { mode?: string; exceptions?: string[] }
  interface PresencePolicy { online?: PresenceRule; lastSeen?: PresenceRule }
  const [presencePolicy, setPresencePolicy] = useState<PresencePolicy | null>(null)
  const [presenceWhatsApp, setPresenceWhatsApp] = useState<Record<string, string> | null>(null)
  const [presenceExceptions, setPresenceExceptions] = useState<Record<'online' | 'lastSeen', string>>({
    online: '',
    lastSeen: ''
  })
  const [presenceSaving, setPresenceSaving] = useState(false)

  const applyPresencePolicy = useCallback((policy: PresencePolicy | null | undefined, whatsappPrivacy?: Record<string, string>) => {
    setPresencePolicy(policy || null)
    if (whatsappPrivacy && typeof whatsappPrivacy === 'object') {
      setPresenceWhatsApp(whatsappPrivacy)
    }
    setPresenceExceptions({
      online: Array.isArray(policy?.online?.exceptions) ? policy.online.exceptions.join(', ') : '',
      lastSeen: Array.isArray(policy?.lastSeen?.exceptions)
        ? policy.lastSeen.exceptions.join(', ')
        : ''
    })
  }, [])

  const presenceSourceLabel = useCallback(
    (value?: string): string => {
      if (!value) return '—'
      if (value === 'match_last_seen') return t('page.presence_mode_match_last_seen')
      if (value === 'contact_blacklist') return t('page.presence_mode_except')
      if ((PRESENCE_MODES as readonly string[]).includes(value)) {
        return t(`page.presence_mode_${value}`)
      }
      return value
    },
    [t]
  )

  const loadPresencePolicy = useCallback(async () => {
    try {
      const { data } = await api.post('/extensions/whatsapp/command', {
        toolName: 'get_presence_privacy',
        args: {}
      })
      if (data?.policy) applyPresencePolicy(data.policy, data.whatsappPrivacy)
    } catch {}
  }, [applyPresencePolicy])

  useEffect(() => {
    void loadPresencePolicy()
  }, [loadPresencePolicy])

  const savePresenceRule = useCallback(
    async (feature: 'online' | 'lastSeen', mode: string) => {
      if (!presencePolicy) return
      setPresenceSaving(true)
      try {
        const exceptions = (presenceExceptions[feature] || '')
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
        const { data } = await api.post('/extensions/whatsapp/command', {
          toolName: 'set_presence_privacy',
          args: {
            feature,
            rule: { mode, exceptions: mode === 'except' ? exceptions : [] }
          }
        })
        if (data?.ok && data.policy) {
          applyPresencePolicy(data.policy, data.whatsappPrivacy)
          showToast(t('page.presence_saved'))
        }
      } catch {
        showToast(t('page.presence_load_failed'))
      } finally {
        setPresenceSaving(false)
      }
    },
    [presencePolicy, presenceExceptions, applyPresencePolicy, showToast, t]
  )

  const conversationsTotalPages = Math.max(
    1,
    Math.ceil(allConversations.length / conversationsPerPage)
  )

  const conversations = useMemo(() => {
    const start = (conversationsPage - 1) * conversationsPerPage
    return allConversations.slice(start, start + conversationsPerPage)
  }, [allConversations, conversationsPage, conversationsPerPage])

  // Presença (online / visto por último) das conversas diretas visíveis. O
  // worker já aplica as regras de privacidade antes de devolver qualquer campo.
  const presenceJids = useMemo(
    () => conversations.filter((c) => !c.isGroup).map((c) => c.jid),
    [conversations]
  )
  const { presences } = usePresence(presenceJids)

  useEffect(() => {
    if (conversationsPage > conversationsTotalPages) {
      setConversationsPage(conversationsTotalPages)
    }
  }, [conversationsPage, conversationsTotalPages])

  const applyQrString = useCallback((qr: string) => {
    // QR scanners require black modules on a solid white background in every
    // app theme, so the colors are fixed here instead of using theme tokens.
    QRCode.toDataURL(qr, {
      width: 256,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' }
    })
      .then((url) => {
        setQrUrl(url)
        setQrError(null)
      })
      .catch((err) => {
        console.error('[whatsapp] QR render failed:', err instanceof Error ? err.message : err)
        setQrError('page.qr_failed')
      })
  }, [])

  const requestQr = useCallback(
    async (opts?: { force?: boolean }): Promise<boolean> => {
      if (qrRequestInFlight.current) return false
      qrRequestInFlight.current = true
      try {
        // Default `force` to false. The worker only wipes the auth dir when
        // `force: true` is explicitly passed (e.g. an explicit "Reset session"
        // button). Auto-pairing (beginPairing) must NOT wipe, otherwise we
        // delete the Baileys creds the worker just decrypted and the user
        // gets a QR on every page open. The worker now self-heals on
        // `loggedOut` (background-worker.js) so the QR appears when the
        // session is genuinely invalid.
        const outcome = await fetchQrOutcome(api.post, opts?.force ?? false)
        if (outcome.status === 'ready') {
          setQrError(null)
          applyQrString(outcome.qr)
          return true
        }
        if (outcome.status === 'error') {
          setQrError(outcome.messageKey)
          console.error('[whatsapp] QR request failed:', outcome.detail ?? outcome.messageKey)
        }
        return false
      } catch (err) {
        setQrError('page.reconnect_failed')
        console.error('[whatsapp] QR request failed:', err instanceof Error ? err.message : err)
        return false
      } finally {
        qrRequestInFlight.current = false
      }
    },
    [applyQrString]
  )

  const startDisconnectGraceTimer = useCallback(() => {
    if (disconnectGraceTimerRef.current) return
    disconnectGraceTimerRef.current = setTimeout(() => {
      disconnectGraceTimerRef.current = null
      setShowQrFallback(true)
      setConnectionStatus('disconnected')
      if (pendingQrRef.current) {
        applyQrString(pendingQrRef.current)
      } else {
        requestQr().catch(() => {})
      }
    }, 60_000)
  }, [applyQrString, requestQr])

  const beginPairing = useCallback(() => {
    clearDisconnectGraceTimer()
    pendingQrRef.current = null
    setShowQrFallback(true)
    setPairingActive(true)
    setHasCredentials(false)
    _stateCache.connected = false
    _stateCache.hasCredentials = false
    _stateCache.totalMessages = 0
    _stateCache.monitoredCount = 0
    _stateCache.syncedContacts = 0
    _stateCache.history = []
    _stateCache.paginatedContacts = []
    _stateCache.paginatedGroups = []
    _stateCache.statsLoaded = false
    try {
      localStorage.removeItem(LOCAL_STORAGE_SESSION_KEY)
      localStorage.removeItem(LOCAL_STORAGE_STATS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_HISTORY_KEY)
      localStorage.removeItem(LOCAL_STORAGE_CONTACTS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_GROUPS_KEY)
      localStorage.removeItem(LOCAL_STORAGE_DELETED_JIDS_KEY)
      clearRecentConversations()
    } catch {}
    setHistory([])
    setPaginatedContacts([])
    setPaginatedGroups([])
    setTotalMessages(0)
    setMonitoredCount(0)
    setSyncedContacts(0)
    setRecentConversations(emptyRecentConversations())
    setQrUrl(null)
    setQrError(null)
    qrRequestInFlight.current = false
    // No `force: true` — see comment in requestQr above.
    requestQr().catch(() => {})
  }, [
    clearDisconnectGraceTimer,
    requestQr,
    setHasCredentials,
    setHistory,
    setPaginatedContacts,
    setPaginatedGroups
  ])

  const loadAvatars = useCallback(async (jids: string[], opts?: { force?: boolean }) => {
    const unique = [...new Set(jids.filter((j) => typeof j === 'string' && j.includes('@')))]
    if (unique.length === 0) return
    const toFetch = opts?.force
      ? unique
      : unique.filter(
          (jid) =>
            !_stateCache.avatars ||
            !_stateCache.avatars[jid] ||
            isProfilePicUrlExpired(_stateCache.avatars[jid])
        )
    if (toFetch.length === 0) return

    for (let i = 0; i < toFetch.length; i += 25) {
      const batch = toFetch.slice(i, i + 25)
      try {
        const { data } = await api.post('/extensions/whatsapp/command', {
          toolName: 'get_avatars',
          args: { jids: batch, force: opts?.force === true }
        })
        if (data?.avatars) {
          if (!_stateCache.avatars) _stateCache.avatars = {}
          Object.assign(_stateCache.avatars, data.avatars)
          setAvatarByJid((prev) => ({ ...prev, ...data.avatars }))
        }
      } catch {}
      if (i + 25 < toFetch.length) {
        await new Promise((r) => setTimeout(r, 40))
      }
    }
  }, [])

  const loadStats = useCallback(async () => {
    try {
      const { data } = await api.post('/extensions/whatsapp/command', {
        toolName: 'get_stats',
        args: {}
      })
      if (!data) return
      if (data.ok === false) return
      const isConnected = Boolean(data.connected)
      const hasCreds = Boolean(data.hasCredentials)
      const recentlyConnected = Date.now() - connectedAtRef.current < 15000
      if (isConnected) {
        explicitDisconnectRef.current = false
        clearDisconnectGraceTimer()
        setConnected(true)
        setPairingActive(false)
        setConnectionStatus('connected')
        setShowQrFallback(false)
        setQrUrl(null)
        pendingQrRef.current = null
        setHasCredentials(true)
      } else if (explicitDisconnectRef.current) {
        const transition = resolveStatsTransition({
          explicitDisconnect: true,
          isConnected: false,
          serverHasCredentials: hasCreds,
          localHasCredentials: hasCredentials,
          recentlyConnected: false,
          previousStatus: 'reconnecting'
        })
        setConnected(false)
        setPairingActive(transition.pairingActive)
        setShowQrFallback(transition.showQrFallback)
        setHasCredentials(transition.hasCredentials)
        setConnectionStatus(transition.nextStatus)
      } else if (recentlyConnected) {
        // Keep active connection state: Baileys is still finishing handshake / writing creds
        setConnected(true)
        setPairingActive(false)
        setHasCredentials(true)
        setShowQrFallback(false)
      } else if (hasCreds) {
        setConnected(false)
        setPairingActive(false)
        setShowQrFallback(false)
        setHasCredentials(true)
        setConnectionStatus((prev) => (prev === 'connected' ? 'reconnecting' : prev))
        startDisconnectGraceTimer()
      } else {
        // Server has no valid session (remote logout / wiped credentials): the
        // local cache must not override it, so go to pairing instead of
        // re-arming the grace window.
        const transition = resolveStatsTransition({
          explicitDisconnect: false,
          isConnected: false,
          serverHasCredentials: false,
          localHasCredentials: hasCredentials,
          recentlyConnected: false,
          previousStatus: 'disconnected'
        })
        setConnected(false)
        setPairingActive(transition.pairingActive)
        setShowQrFallback(transition.showQrFallback)
        setHasCredentials(transition.hasCredentials)
        setConnectionStatus(transition.nextStatus)
      }
      if (explicitDisconnectRef.current && !isConnected) {
        if (data.qr) {
          pendingQrRef.current = data.qr
          applyQrString(data.qr)
        }
      } else {
      const msgs = data.totalMessages || 0
      const synced = data.syncedContacts || 0
      const monitored = data.monitoredCount || 0
      setTotalMessages(msgs)
      setSyncedContacts(synced)
      setMonitoredCount(monitored)
      // Update module-level cache and localStorage so tab switches & app restarts are instant
      _stateCache.totalMessages = msgs
      _stateCache.syncedContacts = synced
      _stateCache.monitoredCount = monitored
      _stateCache.statsLoaded = true
      try {
        localStorage.setItem(
          LOCAL_STORAGE_STATS_KEY,
          JSON.stringify({ totalMessages: msgs, monitoredCount: monitored, syncedContacts: synced })
        )
      } catch {}
      if (data.qr) {
        pendingQrRef.current = data.qr
        if (showQrFallback || pairingActive || !_stateCache.hasCredentials) {
          applyQrString(data.qr)
        }
      }
      }
    } catch {
    } finally {
      setStatsLoaded(true)
    }
  }, [
    clearDisconnectGraceTimer,
    startDisconnectGraceTimer,
    showQrFallback,
    pairingActive,
    applyQrString,
    hasCredentials,
    setConnected,
    setHasCredentials
  ])

  const loadHistory = useCallback(async () => {
    if (explicitDisconnectRef.current) return
    try {
      const { data } = await api.post('/extensions/whatsapp/command', {
        toolName: 'get_history',
        args: {}
      })
      if (data?.history && Array.isArray(data.history)) {
        const deletedJids = getDeletedJidsList()
        const deletedNames = getDeletedNamesMap()
        let ledger = loadRecentConversations(deletedJids)
        // Worker-persisted tombstones heal the ledger when the page storage is
        // empty (fresh profile, cleared cache) so deleted conversations never
        // come back through the local history cache.
        if (Array.isArray(data.deletedConversations) && data.deletedConversations.length > 0) {
          const seeded = seedDeletedConversations(ledger, data.deletedConversations)
          if (seeded !== ledger) {
            ledger = seeded
            persistRecentConversations(seeded)
            setRecentConversations(seeded)
          }
        }
        const serverHistory = (data.history as Message[]).filter((m) => {
          if (isDeletedByName(m, deletedNames)) return false
          if (isMessageHiddenByLedger(ledger, m)) return false
          const isGroupMsg = Boolean(m.isGroup || m.jid?.endsWith('@g.us'))
          if (isGroupMsg) {
            return !deletedJids.some(
              (d) => isSameChat(m.jid, d) || isSameChat(m.replyJid || '', d)
            )
          }
          return !deletedJids.some(
            (d) =>
              isSameChat(m.jid, d) ||
              isSameChat(m.senderJid || '', d) ||
              isSameChat(m.replyJid || '', d)
          )
        })
        setHistory((prev) => mergeHistoryWithServer(prev, serverHistory))
        const jids = [
          ...new Set(serverHistory.map((m: Message) => m.jid).filter(Boolean))
        ] as string[]
        loadAvatars(jids)
      }
    } catch {}
  }, [loadAvatars, setHistory])

  const loadPaginatedContacts = useCallback(
    async (page: number, search: string) => {
      setContactsLoading(true)
      try {
        const { data } = await api.post('/extensions/whatsapp/command', {
          toolName: 'get_wa_contacts',
          args: {
            page,
            perPage: contactsPerPage,
            search: search.trim()
          }
        })
        if (data?.contacts && Array.isArray(data.contacts)) {
          const isSearch = Boolean(search.trim())
          if (data.contacts.length > 0 || isSearch) {
            setPaginatedContacts(data.contacts)
            setTotalFilteredContacts(data.totalFiltered || 0)
            setContactsTotalPages(data.totalPages || 1)
            const ids = (data.contacts as WaContact[]).map((c) => c.id).filter(Boolean)
            if (ids.length > 0) void loadAvatars(ids)
          }
        }
        return data
      } catch {
        return null
      } finally {
        setContactsLoading(false)
      }
    },
    [contactsPerPage, loadAvatars, setPaginatedContacts]
  )

  const loadPaginatedGroups = useCallback(
    async (page: number, search: string) => {
      setGroupsLoading(true)
      try {
        const { data } = await api.post('/extensions/whatsapp/command', {
          toolName: 'get_wa_groups',
          args: {
            page,
            perPage: groupsPerPage,
            search: search.trim()
          }
        })
        if (data?.contacts && Array.isArray(data.contacts)) {
          const isSearch = Boolean(search.trim())
          if (data.contacts.length > 0 || isSearch) {
            setPaginatedGroups(data.contacts)
            setTotalFilteredGroups(data.totalFiltered || 0)
            setGroupsTotalPages(data.totalPages || 1)
            const ids = (data.contacts as WaContact[]).map((c) => c.id).filter(Boolean)
            if (ids.length > 0) void loadAvatars(ids)
          }
        }
        return data
      } catch {
        return null
      } finally {
        setGroupsLoading(false)
      }
    },
    [groupsPerPage, loadAvatars, setPaginatedGroups]
  )

  // Força o refetch de TODAS as fotos de perfil (grupos + contatos + conversas)
  // e atualiza a UI ao final. Único caminho para sincronizar avatares após a
  // primeira sincronização.
  const refreshAvatars = useCallback(async () => {
    if (avatarsRefreshing) return
    setAvatarsRefreshing(true)
    try {
      const jids = [
        ...new Set(
          [
            ...paginatedGroups.map((g) => g.id),
            ...paginatedContacts.map((c) => c.id),
            ...allConversations.map((c) => c.jid)
          ].filter((j): j is string => typeof j === 'string' && j.includes('@'))
        )
      ]
      await loadAvatars(jids, { force: true })
      // Recarrega as listas para refletir as novas fotos
      await Promise.all([
        loadPaginatedGroups(groupsPage, groupSearch),
        loadPaginatedContacts(contactsPage, contactSearch)
      ])
    } catch {
    } finally {
      setAvatarsRefreshing(false)
    }
  }, [
    avatarsRefreshing,
    paginatedGroups,
    paginatedContacts,
    allConversations,
    loadAvatars,
    loadPaginatedGroups,
    loadPaginatedContacts,
    groupsPage,
    groupSearch,
    contactsPage,
    contactSearch
  ])

  const tryFinishContactSync = useCallback(
    async (reportedCount?: number, isFinal?: boolean) => {
      if (reportedCount === 0 || isFinal) {
        setSyncing(false)
        return
      }
      const [data] = await Promise.all([
        loadPaginatedContacts(contactsPage, contactSearch),
        loadPaginatedGroups(groupsPage, groupSearch)
      ])
      const total = data?.totalFiltered ?? 0
      const pageCount = data?.contacts?.length ?? 0
      if (pageCount > 0 || total === 0) {
        // If not final, only stop if we're not also waiting for the 10s timer
        // For now, let's just rely on isFinal or reportedCount === 0
        if (isFinal) setSyncing(false)
      }
    },
    [
      loadPaginatedContacts,
      loadPaginatedGroups,
      contactsPage,
      contactSearch,
      groupsPage,
      groupSearch
    ]
  )

  const refresh = useCallback(async () => {
    await Promise.all([
      loadStats(),
      loadHistory(),
      loadPaginatedContacts(contactsPage, contactSearch),
      loadPaginatedGroups(groupsPage, groupSearch)
    ])
  }, [
    loadStats,
    loadHistory,
    loadPaginatedContacts,
    loadPaginatedGroups,
    contactsPage,
    contactSearch,
    groupsPage,
    groupSearch
  ])

  const handleSync = useCallback(async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const { data } = await api.post('/extensions/whatsapp/command', {
        toolName: 'sync_contacts',
        args: {}
      })
      if (data?.syncedContacts !== undefined) {
        setSyncedContacts(data.syncedContacts)
      }
      // Reload all UI data after sync completes
      await Promise.all([
        loadStats(),
        loadPaginatedContacts(contactsPage, contactSearch),
        loadPaginatedGroups(groupsPage, groupSearch)
      ])
    } catch {
    } finally {
      setSyncing(false)
    }
  }, [syncing, loadStats, loadPaginatedContacts, loadPaginatedGroups, contactsPage, contactSearch, groupsPage, groupSearch])

  const toggleMonitoring = async (contactId: string) => {
    try {
      const { data } = await api.post('/extensions/whatsapp/command', {
        toolName: 'toggle_monitoring',
        args: { contact: contactId }
      })
      if (data?.ok) {
        const updater = (prev: WaContact[]) =>
          prev.map((c) => (c.id === contactId ? { ...c, monitoring: data.monitoring } : c))
        setPaginatedContacts(updater)
        setPaginatedGroups(updater)
        setMonitoringOverrides((prev) => ({ ...prev, [contactId]: data.monitoring }))
        loadStats()
      }
    } catch {}
  }

  const resolveMonitoring = (jid: string): boolean => {
    if (!jid) return true
    const override = monitoringOverrides[jid]
    if (override !== undefined) return override
    const pool = jid.endsWith('@g.us') ? paginatedGroups : paginatedContacts
    const direct = pool.find((c) => c.id === jid)?.monitoring
    if (direct !== undefined) return direct
    const digits = jid.split('@')[0].replace(/\D/g, '')
    if (digits) {
      const hit = pool.find((c) => {
        const candidate = c.id.split('@')[0].replace(/\D/g, '')
        return candidate.length > 0 && (candidate.endsWith(digits) || digits.endsWith(candidate))
      })
      if (hit?.monitoring !== undefined) return hit.monitoring
    }
    return true
  }

  const saveContactName = async (targetJidOrPhone: string, customValue?: string) => {
    if (editingNameRef.current !== targetJidOrPhone) return
    editingNameRef.current = null
    editValueRef.current = ''
    setEditingName(null)

    const rawVal = customValue !== undefined ? customValue : editValueRef.current
    const trimmed = (rawVal || '').trim()
    if (!trimmed) return

    const cleanKey = targetJidOrPhone.split('@')[0].replace(/\D/g, '')
    const jid = targetJidOrPhone.includes('@') ? targetJidOrPhone : `${cleanKey}@s.whatsapp.net`

    // Optimistic UI update
    setHistory((prev) =>
      prev.map((m) => {
        const match =
          m.jid === targetJidOrPhone ||
          m.jid === jid ||
          m.senderJid === targetJidOrPhone ||
          m.senderJid === jid ||
          (cleanKey && (m.jid?.split('@')[0] === cleanKey || m.senderJid?.split('@')[0] === cleanKey))
        if (match) {
          return {
            ...m,
            from: trimmed,
            contactName: trimmed,
            groupName: m.isGroup ? trimmed : m.groupName
          }
        }
        return m
      })
    )
    setPaginatedContacts((prev) =>
      prev.map((c) =>
        c.id === targetJidOrPhone || c.id === jid || (cleanKey && (c.phone === cleanKey || c.id?.split('@')[0] === cleanKey))
          ? { ...c, displayName: trimmed, hasName: true }
          : c
      )
    )
    setPaginatedGroups((prev) =>
      prev.map((c) =>
        c.id === targetJidOrPhone || c.id === jid || (cleanKey && c.id?.split('@')[0] === cleanKey)
          ? { ...c, displayName: trimmed, hasName: true }
          : c
      )
    )

    try {
      await api.post('/extensions/whatsapp/command', {
        toolName: 'set_contact_name',
        args: { contact: targetJidOrPhone, name: trimmed }
      })
      await refresh()
    } catch {}
  }

  const disconnect = useCallback(async () => {
    explicitDisconnectRef.current = true
    clearDisconnectGraceTimer()
    pendingQrRef.current = null
    setShowQrFallback(true)
    setConnectionStatus('disconnected')
    setPairingActive(true)
    setHasCredentials(false)
    setConnected(false)
    setHistory([])
    setPaginatedContacts([])
    setPaginatedGroups([])
    setTotalMessages(0)
    setMonitoredCount(0)
    setSyncedContacts(0)
    setQrUrl(null)
    try {
      await api.post('/extensions/whatsapp/command', {
        toolName: 'disconnect',
        args: {}
      })
    } catch {}
    beginPairing()
  }, [beginPairing, clearDisconnectGraceTimer, setHistory, setConnected, setHasCredentials])

  const [generatingQr, setGeneratingQr] = useState(false)

  const reconnect = useCallback(async () => {
    setGeneratingQr(true)
    setQrError(null)
    clearDisconnectGraceTimer()
    setShowQrFallback(true)
    try {
      beginPairing()
      setConnected(false)
      const outcome = await fetchQrOutcome(api.post, true)
      if (outcome.status === 'ready') {
        pendingQrRef.current = outcome.qr
        applyQrString(outcome.qr)
      } else if (outcome.status === 'error') {
        setQrError(outcome.messageKey)
        console.error('[whatsapp] QR reconnect failed:', outcome.detail ?? outcome.messageKey)
      }
    } catch (err) {
      setQrError('page.reconnect_failed')
      console.error('[whatsapp] QR reconnect failed:', err instanceof Error ? err.message : err)
    } finally {
      setGeneratingQr(false)
    }
  }, [beginPairing, applyQrString, clearDisconnectGraceTimer, setConnected])

  const openConversationOverlay = useCallback((convo: ConversationSummary) => {
    const { jid, latestIncoming: contextMsg, turns } = convo
    if (!jid) return
    markRead(jid)
    void api
      .post('/extensions/whatsapp/command', {
        toolName: 'mark_conversation_read',
        args: { jid }
      })
      .catch(() => {})

    const isGroupChat = jid.endsWith('@g.us')
    const primaryContactJid =
      !isGroupChat && jid.endsWith('@s.whatsapp.net')
        ? jid
        : !isGroupChat && contextMsg.senderJid && !contextMsg.senderJid.endsWith('@g.us')
          ? contextMsg.senderJid
          : jid
    const { contactJid, isGroup, groupName } = resolveWhatsAppChannel({
      contactJid: primaryContactJid,
      isGroup: isGroupChat,
      groupName: isGroupChat ? contextMsg.groupName : undefined
    })
    const conversationHistory = turnsToHistoryLines(turns)

    // A pending cross-extension share is pasted into this composer once.
    const initialDraft = pendingShareText
    if (initialDraft) {
      clearPendingShare()
      setPendingShareText(null)
    }

    const contactAvatar =
      convo.profilePicUrl ||
      avatarByJid[jid] ||
      avatarByJid[contextMsg.senderJid || ''] ||
      avatarByJid[contactJid] ||
      null

    const overlayData = {
      skillId: 'momai-whatsapp',
      panel: 'dist/panel.js',
      panelType: 'whatsapp-panel',
      overlaySize: { width: 592, height: 472 },
      center: true,
      isHistoryOverlay: true,
      structuredResponse: {
        type: 'whatsapp-panel',
        data: {
          contact: convo.contactLabel,
          contactJid,
          jid,
          conversationJid: jid,
          replyJid: contextMsg.senderJid || jid,
          lid: contextMsg.senderJid?.endsWith('@lid') ? contextMsg.senderJid : convo.lid || undefined,
          altJids: [jid, contextMsg.senderJid, contactJid].filter(Boolean),
          message: contextMsg.text,
          initialDraft: initialDraft ?? undefined,
          isGroup,
          groupName,
          contactAvatar,
          quickReplies: [],
          conversationHistory,
          isHistoryOverlay: true,
          audio: contextMsg.audio,
          sticker: contextMsg.sticker,
          image: contextMsg.image,
          document: contextMsg.document,
          documentName: contextMsg.documentName,
          video: contextMsg.video,
          gif: contextMsg.gif,
          isGif: contextMsg.isGif
        }
      }
    }

    const openOverlay = (window as Window & { api?: { openOverlay?: (data: unknown) => void } }).api
      ?.openOverlay
    if (openOverlay) {
      openOverlay(overlayData)
    }
  }, [avatarByJid, markRead, pendingShareText])

  const openContactOrGroupOverlay = useCallback(
    (item: WaContact) => {
      const existingConvo = allConversations.find(
        (c) =>
          c.jid === item.id ||
          isSameChat(c.jid, item.id) ||
          (item.lid && (c.jid === item.lid || isSameChat(c.jid, item.lid))) ||
          (item.phone && isSameChat(c.jid, item.phone))
      )
      if (existingConvo) {
        return openConversationOverlay(existingConvo)
      }

      const isGroup = item.id.endsWith('@g.us')
      const contactJid = item.id
      const contactLabel =
        item.displayName || item.name || item.notify || (isGroup ? t('panel.groups') : item.phone ? `+${item.phone}` : item.id)
      const groupName = isGroup ? item.displayName || item.name || t('panel.groups') : undefined

      const contactAvatar = avatarByJid[item.id] ?? item.profilePicUrl ?? null

      // A pending cross-extension share is pasted into this composer once.
      const initialDraft = pendingShareText
      if (initialDraft) {
        clearPendingShare()
        setPendingShareText(null)
      }

      const overlayData = {
        skillId: 'momai-whatsapp',
        panel: 'dist/panel.js',
        panelType: 'whatsapp-panel',
        overlaySize: { width: 592, height: 472 },
        center: true,
        isHistoryOverlay: true,
        structuredResponse: {
          type: 'whatsapp-panel',
          data: {
            contact: contactLabel,
            contactJid,
            jid: item.id,
            conversationJid: item.id,
            lid: item.lid || undefined,
            altJids: [item.id, item.lid].filter(Boolean),
            message: '',
            initialDraft: initialDraft ?? undefined,
            isGroup,
            groupName,
            contactAvatar,
            quickReplies: [],
            conversationHistory: [],
            isHistoryOverlay: true
          }
        }
      }

      const openOverlay = (window as Window & { api?: { openOverlay?: (data: unknown) => void } }).api
        ?.openOverlay
      if (openOverlay) {
        openOverlay(overlayData)
      }
    },
    [allConversations, avatarByJid, openConversationOverlay, pendingShareText]
  )

  // Initial data load on mount
  useEffect(() => {
    refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Removemos o auto-começo de pairing automático para que o QR code seja gerado apenas manualmente via clique no botão.

  // Debounced search / pagination trigger
  useEffect(() => {
    const timer = setTimeout(() => {
      loadPaginatedContacts(contactsPage, contactSearch)
    }, 300)
    return () => clearTimeout(timer)
  }, [contactsPage, contactSearch, loadPaginatedContacts])

  useEffect(() => {
    const timer = setTimeout(() => {
      loadPaginatedGroups(groupsPage, groupSearch)
    }, 300)
    return () => clearTimeout(timer)
  }, [groupsPage, groupSearch, loadPaginatedGroups])

  // Reset page to 1 when search changes
  useEffect(() => {
    setContactsPage(1)
  }, [contactSearch])

  useEffect(() => {
    setGroupsPage(1)
  }, [groupSearch])

  // Poll faster while waiting for QR after disconnect
  useEffect(() => {
    if (connected) return
    const ms = pairingActive && !qrUrl ? 1500 : 5000
    const interval = setInterval(loadStats, ms)
    return () => clearInterval(interval)
  }, [connected, pairingActive, qrUrl, loadStats])

  // While connected, refresh recent messages periodically and when the view
  // regains focus, so a missed realtime event never leaves the list stale.
  useEffect(() => {
    if (!connected) return
    const interval = setInterval(() => {
      void loadHistory()
      void loadStats()
    }, CONNECTED_HISTORY_POLL_MS)
    const onFocus = () => {
      void loadHistory()
      void loadStats()
    }
    const onVisibility = () => {
      if (!document.hidden) {
        void loadHistory()
        void loadStats()
      }
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [connected, loadHistory, loadStats])

  // First contacts sync runs automatically on every (re)connect, mirroring the
  // manual sync button, so names and profile pictures appear without user action.
  const autoContactsSyncRef = useRef(false)
  useEffect(() => {
    if (!connected) {
      autoContactsSyncRef.current = false
      return
    }
    if (autoContactsSyncRef.current || syncingRef.current) return
    autoContactsSyncRef.current = true
    void handleSync()
  }, [connected, handleSync])

  // Safety: stop spinner if contacts_synced never arrives
  useEffect(() => {
    if (!syncing) return
    const timeout = setTimeout(() => setSyncing(false), 120_000)
    return () => clearTimeout(timeout)
  }, [syncing])

  // Cleanup do timer de carência ao desmontar
  useEffect(() => {
    return () => {
      clearDisconnectGraceTimer()
    }
  }, [clearDisconnectGraceTimer])

  // BroadcastChannel listener para sincronização instantânea com a janela de overlay
  useEffect(() => {
    try {
      const bc = new BroadcastChannel('momai-whatsapp-channel')
      bc.onmessage = (event) => {
        if (event.data?.type === 'message_sent' && event.data?.data) {
          const d = event.data.data
          const jid = d.jid || d.contactJid || d.contact || ''
          if (jid && typeof jid === 'string' && jid.includes('@')) {
            markRead(jid)
            forgetDeletedJid(jid)
            const isGroupMsg = Boolean(d.isGroup)
            const outgoingMsg: Message = {
              id: d.id || null,
              from: d.from || d.contact || 'Você',
              jid,
              senderJid: d.senderJid || jid,
              text: d.text || d.message || '',
              timestamp: toUnixSeconds(d.timestamp),
              direction: 'outgoing',
              isGroup: isGroupMsg,
              groupName: d.groupName || null,
              profilePicUrl: d.profilePicUrl || avatarByJid[jid] || null,
              quoted: d.quoted || undefined,
              sticker: d.sticker,
              image: d.image,
              audio: d.audio,
              document: d.document,
              documentName: d.documentName,
              video: d.video,
              gif: d.gif,
              isGif: d.isGif
            }
            ;outgoingMsg.replyJid = d.replyJid || jid
            setHistory((prev) => {
              const key = getHistoryMessageKey(outgoingMsg)
              if (prev.some((m) => getHistoryMessageKey(m) === key)) return prev
              return [outgoingMsg, ...prev].slice(0, 100)
            })
            if (jid) void loadAvatars([jid])
          }
        } else if (event.data?.type === 'messages_deleted' && event.data?.data) {
          const { timestamps, ids } = event.data.data
          const tsSet = new Set((timestamps || []).map((t: unknown) => Number(t)))
          const idSet = new Set((ids || []).filter(Boolean))
          setHistory((prev) =>
            prev.filter(
              (m) =>
                !tsSet.has(Number(m.timestamp)) &&
                !(m.id && idSet.has(m.id))
            )
          )
        }
      }
      return () => {
        bc.close()
      }
    } catch {}
  }, [avatarByJid, loadAvatars, markRead, setHistory])

  useExtensionEvents({
    onEvent: useCallback(
      (event: ExtensionEvent) => {
        if (event.eventType === 'badge_update' && event.data?.contactJid) {
          const badgeCount = event.data?.count
          if (badgeCount === 0 || badgeCount === '0' || badgeCount === false) return
          const badgeJid = String(event.data.contactJid)
          if (badgeJid.includes('@')) markUnread(badgeJid)
          return
        }
        if (event.eventType === 'conversation_read' && event.data?.contactJid) {
          const readJid = String(event.data.contactJid)
          if (readJid.includes('@')) markRead(readJid)
          return
        }
        if (event.eventType === 'qr_code' && event.data?.qr) {
          pendingQrRef.current = event.data.qr
          // Só exibe a tela de QR code se o usuário clicou explicitamente em Gerar QR / Reconectar,
          // ou se a carência de 60s expirou / não possui credenciais salvas.
          if (
            pairingActive ||
            showQrFallback ||
            (!_stateCache.hasCredentials && !_stateCache.connected && !disconnectGraceTimerRef.current)
          ) {
            applyQrString(event.data.qr)
            setPairingActive(false)
          }
          return
        } else if (event.eventType === 'connection_status') {
          const status = event.data?.status
          if (status === 'connected') {
            explicitDisconnectRef.current = false
            connectedAtRef.current = Date.now()
            clearDisconnectGraceTimer()
            setConnected(true)
            setConnectionStatus('connected')
            setShowQrFallback(false)
            setPairingActive(false)
            setQrUrl(null)
            pendingQrRef.current = null
            setHasCredentials(true)
            void loadStats()
            void loadHistory()
            void loadPaginatedContacts(contactsPage, contactSearch)
            void loadPaginatedGroups(groupsPage, groupSearch)
          } else if (status === 'reconnecting') {
            const forced = resolveSocketTransition({
              explicitDisconnect: explicitDisconnectRef.current,
              eventStatus: 'reconnecting'
            })
            if (forced) {
              setConnected(false)
              setConnectionStatus(forced.nextStatus)
              setShowQrFallback(forced.showQrFallback)
              setPairingActive(forced.pairingActive)
              return
            }
            setConnected(false)
            setConnectionStatus('reconnecting')
            if (_stateCache.hasCredentials) {
              startDisconnectGraceTimer()
            }
          } else if (status === 'disconnected') {
            const forced = resolveSocketTransition({
              explicitDisconnect: explicitDisconnectRef.current,
              eventStatus: 'disconnected'
            })
            if (forced) {
              setConnected(false)
              setConnectionStatus(forced.nextStatus)
              setShowQrFallback(forced.showQrFallback)
              setPairingActive(forced.pairingActive)
              return
            }
            setConnected(false)
            if (_stateCache.hasCredentials) {
              setConnectionStatus('reconnecting')
              startDisconnectGraceTimer()
            } else {
              setConnectionStatus('disconnected')
              setShowQrFallback(true)
            }
          }
          return
        } else if (event.eventType === 'contacts_synced') {
          if (explicitDisconnectRef.current) return
          setSyncedContacts(event.data?.count || 0)
          void loadStats()
          void loadPaginatedContacts(contactsPage, contactSearch)
          void loadPaginatedGroups(groupsPage, groupSearch)
          void tryFinishContactSync(event.data?.count as number | undefined, event.data?.isFinal)
          return
        } else if (event.eventType === 'contacts_updated') {
          if (explicitDisconnectRef.current) return
          void loadStats()
          if (syncingRef.current) void tryFinishContactSync()
          void loadPaginatedContacts(contactsPage, contactSearch)
          void loadPaginatedGroups(groupsPage, groupSearch)
          return
        } else if (
          event.eventType === 'message_sent' ||
          event.eventType === 'message_received' ||
          event.eventType === 'whatsapp_message' ||
          event.eventType === 'whatsapp_notification' ||
          event.eventType === 'history_loaded'
        ) {
          if (explicitDisconnectRef.current) return
          if (event.eventType === 'message_sent' && event.data) {
            const d = event.data
            const jid = d.jid || d.contactJid || d.contact || ''
            if (jid && typeof jid === 'string' && jid.includes('@')) {
              markRead(jid)
              forgetDeletedJid(jid)
              const isGroupMsg = Boolean(d.isGroup)
              const outgoingMsg: Message = {
                id: d.id || null,
                from: d.from || d.contact || 'Você',
                jid,
                senderJid: d.senderJid || jid,
                text: d.text || d.message || '',
                timestamp: toUnixSeconds(d.timestamp),
                direction: 'outgoing',
                isGroup: isGroupMsg,
                groupName: d.groupName || null,
                profilePicUrl: d.profilePicUrl || avatarByJid[jid] || null,
                quoted: d.quoted || undefined,
                sticker: d.sticker,
                image: d.image,
                audio: d.audio,
                document: d.document,
                documentName: d.documentName,
                video: d.video,
                gif: d.gif,
                isGif: d.isGif
              }
              ;outgoingMsg.replyJid = d.replyJid || jid
              setHistory((prev) => {
                const key = getHistoryMessageKey(outgoingMsg)
                if (prev.some((m) => getHistoryMessageKey(m) === key)) return prev
                return [outgoingMsg, ...prev].slice(0, 100)
              })
              if (jid) void loadAvatars([jid])

              try {
                const bc = new BroadcastChannel('momai-whatsapp-channel')
                bc.postMessage({
                  type: 'message_sent_sync',
                  data: {
                    ...d,
                    ...outgoingMsg,
                    contact: d.contact || d.contactName || outgoingMsg.from,
                    contactName: d.contactName || d.contact,
                    contactJid: jid,
                    jid
                  }
                })
                bc.close()
              } catch {}
            }
          }
          if (event.eventType === 'whatsapp_notification' && event.data) {
            const d = event.data
            const jid = d.contactJid || d.senderJid || d.contact || ''
            const text = d.message || d.text || ''
            if (jid && typeof jid === 'string' && jid.includes('@') && (text || d.audio || d.image || d.document || d.video || d.sticker || d.gif || d.isGif)) {
              markUnread(jid)
              const isGroupMsg = Boolean(d.isGroup)
              const incomingMsg: Message = {
                id: d.id || null,
                from: (isGroupMsg ? d.senderName || d.contact : d.contact || d.senderName) || '',
                jid,
                text,
                timestamp: toUnixSeconds(d.timestamp),
                direction: 'incoming',
                isGroup: isGroupMsg,
                groupName: d.groupName || null,
                senderJid: d.senderJid,
                profilePicUrl: d.contactAvatar || null,
                quoted: d.quoted || undefined,
                audio: d.audio,
                image: d.image,
                sticker: d.sticker,
                document: d.document,
                documentName: d.documentName,
                video: d.video,
                gif: d.gif,
                isGif: d.isGif
              }
              ;incomingMsg.replyJid = jid
              setHistory((prev) => {
                const key = getHistoryMessageKey(incomingMsg)
                if (prev.some((m) => getHistoryMessageKey(m) === key)) return prev
                return [incomingMsg, ...prev].slice(0, 100)
              })
              if (jid) void loadAvatars([jid])
            }
          }
          loadHistory()
          void loadStats()
          return
        } else if (event.eventType === 'authenticated') {
          const status = event.data?.status
          if (status === 'logged_out') {
            const forced = resolveSocketTransition({
              explicitDisconnect: explicitDisconnectRef.current,
              eventStatus: 'logged_out'
            })
            if (forced) {
              setConnected(false)
              setConnectionStatus(forced.nextStatus)
              setShowQrFallback(forced.showQrFallback)
              setPairingActive(forced.pairingActive)
              setSyncing(false)
              return
            }
            // Remote logout (phone unlinked / session invalidated server-side):
            // there is no valid session left to reconnect to, so go straight to
            // pairing instead of waiting on the reconnect grace window.
            beginPairing()
            setConnected(false)
            setConnectionStatus('disconnected')
            setSyncing(false)
          } else if (status === 'connected') {
            explicitDisconnectRef.current = false
            connectedAtRef.current = Date.now()
            clearDisconnectGraceTimer()
            setConnected(true)
            setConnectionStatus('connected')
            setShowQrFallback(false)
            setPairingActive(false)
            setQrUrl(null)
            pendingQrRef.current = null
            setHasCredentials(true)
            setSyncing(true)
            void loadStats()
            loadHistory()
            void loadPaginatedContacts(contactsPage, contactSearch)
            void loadPaginatedGroups(groupsPage, groupSearch)
          } else {
            const forced = resolveSocketTransition({
              explicitDisconnect: explicitDisconnectRef.current,
              eventStatus: 'other'
            })
            if (forced) {
              setConnected(false)
              setConnectionStatus(forced.nextStatus)
              setShowQrFallback(forced.showQrFallback)
              setPairingActive(forced.pairingActive)
              return
            }
            setConnected(false)
            if (hasCredentials || _stateCache.hasCredentials) {
              setConnectionStatus('reconnecting')
              startDisconnectGraceTimer()
            }
          }
          return
        }
      },
      [
        loadHistory,
        loadAvatars,
        setHistory,
        applyQrString,
        tryFinishContactSync,
        loadStats,
        beginPairing,
        clearDisconnectGraceTimer,
        startDisconnectGraceTimer,
        loadPaginatedContacts,
        loadPaginatedGroups,
        contactsPage,
        contactSearch,
        groupsPage,
        groupSearch,
        pairingActive,
        showQrFallback,
        hasCredentials,
        connected,
        setConnected,
        markUnread,
        markRead
      ]
    )
  })

  // Reconcilia o "nova" local com o worker (fonte da bolinha): se o worker
  // nao tem mais o contato como nao lido, limpa aqui tambem.
  const reconcileUnread = useCallback(async () => {
    try {
      const res = await api.post('/extensions/whatsapp/command', {
        toolName: 'get_unread',
        args: {}
      })
      const server = res?.data?.unread
      if (!Array.isArray(server)) return
      const serverList = server.map((v: unknown) => String(v))
      if (unreadJids.length > 0) {
        const stale = unreadJids.filter((jid) => !serverList.some((s) => isSameChat(s, jid)))
        stale.forEach((jid) => markRead(jid))
      }
    } catch {}
  }, [unreadJids, markRead])

  useEffect(() => {
    if (connected) void reconcileUnread()
  }, [connected, reconcileUnread])

  // Limpa badges "nova" de conversas cuja última mensagem foi enviada pelo próprio usuário
  useEffect(() => {
    if (unreadJids.length === 0 || allConversations.length === 0) return
    for (const convo of allConversations) {
      const lastMsg = convo.lastMessage || convo.latestIncoming
      const isLastOutgoing = lastMsg?.direction === 'outgoing' || lastMsg?.from === 'Você'
      if (isLastOutgoing && unreadJids.some((item) => isSameChat(item, convo.jid))) {
        markRead(convo.jid)
      }
    }
  }, [allConversations, unreadJids, markRead])

  // Exibe o dashboard se estiver conectado, ou com sessão salva durante o período de carência (sem forçar tela de QR code).
  const showDashboard = connected || (hasCredentials && !pairingActive && !showQrFallback)

  return (
    <div className="flex-1 h-full flex flex-col min-h-0">
      <style>{`
        .wa-conversation-item {
          position: relative;
          transition: background-color 0.15s ease-out;
        }
        .wa-conversation-item:hover,
        .wa-conversation-item:focus {
          background-color: rgba(0, 0, 0, 0.10);
          background-color: rgb(var(--text-primary) / 0.10) !important;
          outline: none;
        }
        .wa-conversation-item:active {
          background-color: rgba(0, 0, 0, 0.16);
          background-color: rgb(var(--text-primary) / 0.16) !important;
        }
        [data-theme='light'] .wa-conversation-item:hover,
        [data-theme='light'] .wa-conversation-item:focus,
        [data-theme='selenized-light'] .wa-conversation-item:hover,
        [data-theme='selenized-light'] .wa-conversation-item:focus {
          background-color: rgba(0, 0, 0, 0.06) !important;
        }
        [data-theme='light'] .wa-conversation-item:active,
        [data-theme='selenized-light'] .wa-conversation-item:active {
          background-color: rgba(0, 0, 0, 0.10) !important;
        }
        .wa-conversation-item::before {
          content: '';
          position: absolute;
          left: 0;
          top: 0;
          bottom: 0;
          width: 5px;
          background-color: #16a34a;
          opacity: 0;
          transition: opacity 0.15s ease-out;
          pointer-events: none;
          z-index: 10;
        }
        .wa-conversation-item:hover::before,
        .wa-conversation-item:focus::before {
          opacity: 1 !important;
        }
      `}</style>
      <div className="shrink-0 mt-3 px-6 pb-3 w-full">
        <div className="flex items-center gap-3">
          <WhatsAppIcon className="w-8 h-8 shrink-0" />
          <h1 className="text-xl font-semibold">{t('page.title')}</h1>
          <div className="ml-auto flex items-center gap-2">
            {showDashboard && (
              <div className="relative" ref={notificationDropdownRef}>
                <button
                  onClick={() => setShowNotificationDropdown(!showNotificationDropdown)}
                  className={`py-2 px-3 rounded-full border border-border bg-card hover:bg-input text-text transition-all flex items-center gap-2 group ${
                    showNotificationDropdown ? 'bg-input' : ''
                  }`}
                  title={notificationsDisabled ? t('page.notifications_disabled') : t('page.notifications_active')}
                >
                  {!notificationsDisabled ? (
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                    </svg>
                  ) : (
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="text-text-muted"
                    >
                      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                      <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
                      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
                      <path d="M18 8a6 6 0 0 0-9.33-5" />
                      <line x1="2" y1="2" x2="22" y2="22" />
                    </svg>
                  )}
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={`transition-transform duration-200 ${showNotificationDropdown ? 'rotate-180' : ''}`}
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>

                {showNotificationDropdown && (
                  <div className="absolute top-full mt-2 right-0 w-48 rounded-xl border border-border bg-card shadow-2xl z-[100] py-2 overflow-hidden animate-in fade-in zoom-in duration-200">
                    <button
                      onClick={() => {
                        if (notificationsDisabled) toggleNotifications()
                        setShowNotificationDropdown(false)
                      }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                        !notificationsDisabled
                          ? 'bg-input text-text'
                          : 'text-text-muted hover:bg-input hover:text-text'
                      }`}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
                        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
                      </svg>
                      {t('page.active')}
                    </button>
                    <button
                      onClick={() => {
                        if (!notificationsDisabled) toggleNotifications()
                        setShowNotificationDropdown(false)
                      }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                        notificationsDisabled
                          ? 'bg-input text-text'
                          : 'text-text-muted hover:bg-input hover:text-text'
                      }`}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <path d="M13.73 21a2 2 0 0 1-3.46 0" />
                        <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
                        <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
                        <path d="M18 8a6 6 0 0 0-9.33-5" />
                        <line x1="2" y1="2" x2="22" y2="22" />
                      </svg>
                      {t('page.deactivated')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {showDashboard && (
              <div className="relative" ref={statusDropdownRef}>
                <button
                  onClick={() => setShowStatusDropdown(!showStatusDropdown)}
                  className={`py-2 px-3 rounded-full border border-border bg-card hover:bg-input text-text transition-all flex items-center gap-2 group ${
                    showStatusDropdown ? 'bg-input' : ''
                  }`}
                  title={
                    statusNotificationsDisabled
                      ? t('page.status_notifications_disabled')
                      : t('page.status_notifications_active')
                  }
                  aria-pressed={!statusNotificationsDisabled}
                >
                  {!statusNotificationsDisabled ? (
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <circle cx="12" cy="12" r="4" />
                      <circle cx="12" cy="12" r="0.5" />
                    </svg>
                  ) : (
                    <svg
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="text-text-muted"
                    >
                      <circle cx="12" cy="12" r="9" />
                      <circle cx="12" cy="12" r="4" />
                      <line x1="2" y1="2" x2="22" y2="22" />
                    </svg>
                  )}
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className={`transition-transform duration-200 ${showStatusDropdown ? 'rotate-180' : ''}`}
                  >
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>

                {showStatusDropdown && (
                  <div className="absolute top-full mt-2 right-0 w-48 rounded-xl border border-border bg-card shadow-2xl z-[100] py-2 overflow-hidden animate-in fade-in zoom-in duration-200">
                    <button
                      onClick={() => {
                        void setStatusNotificationsPreference(false)
                        setShowStatusDropdown(false)
                      }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                        !statusNotificationsDisabled
                          ? 'bg-input text-text'
                          : 'text-text-muted hover:bg-input hover:text-text'
                      }`}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <circle cx="12" cy="12" r="4" />
                        <circle cx="12" cy="12" r="0.5" />
                      </svg>
                      {t('page.active')}
                    </button>
                    <button
                      onClick={() => {
                        void setStatusNotificationsPreference(true)
                        setShowStatusDropdown(false)
                      }}
                      className={`w-full flex items-center gap-3 px-4 py-2.5 text-sm transition-colors ${
                        statusNotificationsDisabled
                          ? 'bg-input text-text'
                          : 'text-text-muted hover:bg-input hover:text-text'
                      }`}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <circle cx="12" cy="12" r="4" />
                        <line x1="2" y1="2" x2="22" y2="22" />
                      </svg>
                      {t('page.deactivated')}
                    </button>
                  </div>
                )}
              </div>
            )}
            {showDashboard && (
              <button
                onClick={handleSync}
                disabled={syncing}
                className={`p-1.5 rounded-lg border transition-colors flex items-center justify-center ${
                  syncing
                    ? 'bg-accent/10 border-accent/30 text-accent cursor-wait'
                    : 'bg-input border-border/50 hover:bg-input/80 text-text-muted hover:text-text disabled:opacity-50'
                }`}
                title={syncing ? t('page.syncing') : t('page.sync')}
                aria-busy={syncing}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={syncing ? 'animate-spin' : ''}
                  aria-hidden
                >
                  <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                  <path d="M3 3v5h5" />
                  <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                  <path d="M16 16h5v5" />
                </svg>
              </button>
            )}
            {showDashboard && (
              <button
                onClick={disconnect}
                className="px-3 py-1.5 rounded-lg border border-red-500/20 bg-red-500/5 hover:bg-red-500/15 text-red-400 transition-colors flex items-center gap-2 group cursor-pointer"
                title={t('page.disconnect_confirm')}
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                <span className="text-xs font-medium">{t('page.disconnect')}</span>
              </button>
            )}
          </div>{' '}
        </div>
      </div>

      {!showDashboard && (
        <div className="flex-1 w-full flex flex-col items-center justify-center px-6 pb-8 text-center space-y-5 min-h-0">
          <div className="space-y-4 flex flex-col items-center">
            {qrUrl ? (
              <>
                <p className="text-sm text-text-muted max-w-sm">
                  {t('page.scan_qr')}
                </p>
                <div
                  className="mx-auto p-2 border border-black/10 shadow-2xl"
                  style={{ backgroundColor: '#ffffff', borderRadius: 12 }}
                >
                  <img
                    src={qrUrl}
                    alt="QR Code"
                    className="block mx-auto"
                    style={{ backgroundColor: '#ffffff', borderRadius: 0 }}
                    width={240}
                    height={240}
                  />
                </div>
              </>
            ) : (
              <div className="flex justify-center">
                <div className="w-48 h-48 rounded-xl bg-card border border-border flex items-center justify-center">
                  <WhatsAppIcon className="w-16 h-16 opacity-30" />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={reconnect}
              disabled={generatingQr}
              className="mt-2 py-2.5 px-6 text-sm font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-all duration-200 border border-emerald-500/30 hover:shadow-[0_0_15px_rgba(16,185,129,0.2)] cursor-pointer flex items-center gap-2 disabled:opacity-50"
            >
              <svg className={`w-4 h-4 ${generatingQr ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>{generatingQr ? 'Gerando...' : qrUrl ? 'Gerar Novo QR Code' : 'Gerar QR Code'}</span>
            </button>
            {qrError ? (
              <p className="text-xs text-error max-w-sm">{t(qrError)}</p>
            ) : null}
          </div>
        </div>
      )}

      {showDashboard && (
        <div className="flex-1 overflow-y-auto px-6 pb-6 space-y-6 min-h-0">
          <div className="grid grid-cols-3 gap-4">
            <div className="rounded-xl border border-border/40 bg-card p-4">
              <p className="text-2xl font-bold">{totalMessages}</p>
              <p className="text-xs text-text-muted">{t('page.stats_messages')}</p>
            </div>
            <div className="rounded-xl border border-border/40 bg-card p-4">
              <p className="text-2xl font-bold">{monitoredCount}</p>
              <p className="text-xs text-text-muted">{t('page.stats_monitored')}</p>
            </div>
            <div className="rounded-xl border border-border/40 bg-card p-4">
              <p className="text-2xl font-bold">
                {connected ? t('panel.connected') : connectionStatus === 'reconnecting' ? t('panel.reconnecting') : t('panel.disconnected')}
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <div
                  className={`w-1.5 h-1.5 rounded-full ${
                    connected
                      ? 'bg-green-400 animate-pulse'
                      : connectionStatus === 'reconnecting'
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-red-400'
                  }`}
                />
                <p className="text-xs text-text-muted">
                  {connected
                    ? t('panel.connected')
                    : connectionStatus === 'reconnecting'
                      ? t('panel.reconnecting_bg')
                      : t('panel.disconnected')}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-border/40 bg-card">
            <div className="px-4 py-3 border-b border-border/40 font-medium text-sm flex items-center justify-between">
              <span>{t('page.recent_title')}</span>
              <span className="text-xs text-text-muted">
                {t(allConversations.length === 1 ? 'page.recent_count_one' : 'page.recent_count_other', { count: allConversations.length })} ·{' '}
                {t('page.recent_hint')}
              </span>
            </div>
            {allConversations.length === 0 && (
              <div className="p-6 text-center text-sm text-text-muted">
                {t('page.no_messages')}
              </div>
            )}
            {conversations.map((convo) => {
              const lastMsg = convo.lastMessage || convo.latestIncoming
              const isLastOutgoing = lastMsg?.direction === 'outgoing' || lastMsg?.from === 'Você'
              const hasNew = !isLastOutgoing && unreadJids.some((item) => isSameChat(item, convo.jid))

              return (
                <ConversationListItem
                  key={convo.jid}
                  jid={convo.jid}
                  isGroup={convo.isGroup}
                  groupName={convo.groupName}
                  contactLabel={convo.contactLabel}
                  avatarName={
                    convo.isGroup ? convo.groupName || t('panel.unknown_group') : convo.contactLabel
                  }
                  avatarSrc={convo.profilePicUrl}
                  presence={presences[convo.jid]}
                  preview={lastMsg}
                  stickerSrc={lastMsg.sticker ? getStickerUrl(lastMsg.sticker) : null}
                  timeLabel={formatTime(lastMsg.timestamp, locale)}
                  hasNew={hasNew}
                  monitoring={resolveMonitoring(convo.jid)}
                  editing={editingName === convo.jid}
                  editValue={editValue}
                  isPinned={pinnedJids.includes(convo.jid)}
                  isFavorite={starredJids.includes(convo.jid)}
                  isSelected={selectedJids.includes(convo.jid)}
                  onEditValueChange={setEditValue}
                  onStartEdit={() => handleStartEdit(convo.jid, convo.contactLabel)}
                  onSaveEdit={(val) => saveContactName(convo.jid, val)}
                  onCancelEdit={handleCancelEdit}
                  onOpen={() => openConversationOverlay(convo)}
                  onOpenMenu={({ x, y }) =>
                    setListMenu({
                      x,
                      y,
                      kind: 'conversation',
                      id: convo.jid,
                      label:
                        convo.isGroup ? convo.groupName || convo.contactLabel : convo.contactLabel,
                      preview: lastMsg.text || ''
                    })
                  }
                  onDelete={() => handleDeleteConversation(convo.jid)}
                  onToggleMonitoring={() => toggleMonitoring(convo.jid)}
                />
              )
            })}

            {conversationsTotalPages > 1 && (
              <div className="flex items-center justify-between px-4 py-3 border-t border-border/40">
                <span className="text-xs text-text-muted">
                  {t('page.pagination_showing', {
                    from: (conversationsPage - 1) * conversationsPerPage + 1,
                    to: Math.min(conversationsPage * conversationsPerPage, allConversations.length),
                    total: allConversations.length
                  })}{' '}
                  {t('page.pagination_unit_conversations')}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConversationsPage((p) => Math.max(1, p - 1))}
                    disabled={conversationsPage === 1}
                    className="px-3 py-1.5 text-xs rounded-lg bg-input text-text hover:bg-input/80 border border-border/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    {t('page.pagination_previous')}
                  </button>
                  <span className="text-xs self-center px-2 text-text-muted">
                    {conversationsPage} / {conversationsTotalPages}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setConversationsPage((p) => Math.min(conversationsTotalPages, p + 1))
                    }
                    disabled={conversationsPage === conversationsTotalPages}
                    className="px-3 py-1.5 text-xs rounded-lg bg-input text-text hover:bg-input/80 border border-border/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    {t('page.pagination_next')}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-border/40 bg-card">
            <div className="px-4 py-3 border-b border-border/40 font-medium text-sm flex items-center justify-between flex-wrap gap-2">
              <span>{t('page.groups_tab')}</span>
                  <div className="flex items-center gap-2">
                    <div className="relative w-64">
                      <input
                        value={groupSearch}
                        onChange={(e) => setGroupSearch(e.target.value)}
                        placeholder={t('page.search_group')}
                        className="w-full bg-input rounded-lg pl-3 pr-8 py-1.5 text-xs border border-border/50 outline-none focus:border-accent/50 text-text placeholder:text-text-muted"
                      />
                      {groupsLoading && (
                        <div className="absolute right-2.5 top-1/2 -translate-y-1/2">
                          <div className="w-3.5 h-3.5 border-2 border-accent/40 border-t-accent rounded-full animate-spin" />
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={refreshAvatars}
                      disabled={avatarsRefreshing}
                      className={`p-1.5 rounded-lg border transition-colors flex items-center justify-center ${
                        avatarsRefreshing
                          ? 'bg-accent/10 border-accent/30 text-accent cursor-wait'
                          : 'bg-input border-border/50 hover:bg-input/80 text-text-muted hover:text-text disabled:opacity-50'
                      }`}
                      title={
                        avatarsRefreshing ? t('page.refreshing_avatars') : t('page.refresh_avatars')
                      }
                      aria-busy={avatarsRefreshing}
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className={avatarsRefreshing ? 'animate-spin' : ''}
                        aria-hidden
                      >
                        <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                        <path d="M3 3v5h5" />
                        <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                        <path d="M16 16h5v5" />
                      </svg>
                    </button>
                  </div>
                </div>

                {paginatedGroups.length === 0 ? (
                  <div className="p-6 text-center text-sm text-text-muted">
                    {groupsLoading ? t('page.loading_groups') : t('page.no_groups')}
                  </div>
                ) : (
                  <div className="divide-y divide-border/40">
                    {paginatedGroups.map((c) => (
                      <div
                        key={c.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          if (editingName !== c.id) openContactOrGroupOverlay(c)
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setListMenu({
                            x: e.clientX,
                            y: e.clientY,
                            kind: 'group',
                            id: c.id,
                            label: c.displayName
                          })
                        }}
                        onKeyDown={(e) => {
                          if (editingName === c.id) return
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            openContactOrGroupOverlay(c)
                          }
                        }}
                        className={`wa-conversation-item group relative px-4 py-3 flex items-center gap-3 border-b border-border/40 last:border-0 cursor-pointer focus:outline-none transition-colors ${
                          selectedJids.includes(c.id) ? 'bg-accent/15 ring-1 ring-accent/30' : ''
                        }`}
                        title={t('page.send_message')}
                      >
                        <div onClick={(e) => e.stopPropagation()}>
                          <ContactAvatar src={c.profilePicUrl} name={c.displayName} id={c.id} />
                        </div>
                        <div
                          className="flex-1 min-w-0"
                          onClick={(e) => {
                            if (editingName === c.id) e.stopPropagation()
                          }}
                        >
                          {editingName === c.id ? (
                            <RenameInput
                              value={editValue}
                              onChange={(val) => {
                                setEditValue(val)
                                editValueRef.current = val
                              }}
                              onSave={(val) => saveContactName(c.id, val)}
                              onCancel={handleCancelEdit}
                              className="w-full max-w-xs bg-input rounded px-2 py-0.5 text-sm border border-accent/50 outline-none text-text"
                            />
                          ) : (
                            <>
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-medium truncate">{c.displayName}</p>
                                {c.name && c.notify && c.name !== c.notify && (
                                  <span className="text-xs text-text-muted opacity-60">
                                    ({c.notify})
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-text-muted truncate">
                                {c.id.replace('@g.us', '')}
                              </p>
                            </>
                          )}
                        </div>

                        {pinnedJids.includes(c.id) && (
                          <span title={t('page.pin')} className="text-text-muted shrink-0">
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <line x1="12" y1="17" x2="12" y2="22" />
                              <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.89A2 2 0 0 1 15 10.77V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.77a2 2 0 0 1-1.11 1.79l-1.78.89A2 2 0 0 0 5 15.24V17z" />
                            </svg>
                          </span>
                        )}

                        {starredJids.includes(c.id) && (
                          <span title={t('page.favorite')} className="text-highlight shrink-0">
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                            </svg>
                          </span>
                        )}

                        <MonitoringDropdown
                          id={c.id}
                          monitoring={c.monitoring}
                          onToggle={toggleMonitoring}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {groupsTotalPages > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 border-t border-border/40">
                    <span className="text-xs text-text-muted">
                      {t('page.pagination_showing', {
                        from: (groupsPage - 1) * groupsPerPage + 1,
                        to: Math.min(groupsPage * groupsPerPage, totalFilteredGroups),
                        total: totalFilteredGroups
                      })}{' '}
                      {t('page.pagination_unit_groups')}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setGroupsPage((p) => Math.max(1, p - 1))}
                        disabled={groupsPage === 1}
                        className="px-3 py-1.5 text-xs rounded-lg bg-input text-text hover:bg-input/80 border border-border/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        {t('page.pagination_previous')}
                      </button>
                      <span className="text-xs self-center px-2 text-text-muted">
                        {groupsPage} / {groupsTotalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setGroupsPage((p) => Math.min(groupsTotalPages, p + 1))}
                        disabled={groupsPage === groupsTotalPages}
                        className="px-3 py-1.5 text-xs rounded-lg bg-input text-text hover:bg-input/80 border border-border/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        {t('page.pagination_next')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-border/40 bg-card">
                <div className="px-4 py-3 border-b border-border/40 font-medium text-sm flex items-center justify-between flex-wrap gap-2">
                  <span>{t('page.contacts_tab')}</span>
                  <div className="relative w-64">
                    <input
                      value={contactSearch}
                      onChange={(e) => setContactSearch(e.target.value)}
                      placeholder={t('page.search_contact')}
                      className="w-full bg-input rounded-lg pl-3 pr-8 py-1.5 text-xs border border-border/50 outline-none focus:border-accent/50 text-text placeholder:text-text-muted"
                    />
                    {contactsLoading && (
                      <div className="absolute right-2.5 top-1/2 -translate-y-1/2">
                        <div className="w-3.5 h-3.5 border-2 border-accent/40 border-t-accent rounded-full animate-spin" />
                      </div>
                    )}
                  </div>
                </div>

                {paginatedContacts.length === 0 ? (
                  <div className="p-6 text-center text-sm text-text-muted">
                    {contactsLoading ? t('page.loading_contacts') : t('page.no_contacts')}
                  </div>
                ) : (
                  <div className="divide-y divide-border/40">
                    {paginatedContacts.map((c) => (
                      <div
                        key={c.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => {
                          if (editingName !== c.id) openContactOrGroupOverlay(c)
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault()
                          e.stopPropagation()
                          setListMenu({
                            x: e.clientX,
                            y: e.clientY,
                            kind: 'contact',
                            id: c.id,
                            label: c.displayName
                          })
                        }}
                        onKeyDown={(e) => {
                          if (editingName === c.id) return
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            openContactOrGroupOverlay(c)
                          }
                        }}
                        className={`wa-conversation-item group relative px-4 py-3 flex items-center gap-3 border-b border-border/40 last:border-0 cursor-pointer focus:outline-none transition-colors ${
                          selectedJids.includes(c.id) ? 'bg-accent/15 ring-1 ring-accent/30' : ''
                        }`}
                        title={t('page.send_message')}
                      >
                        <div onClick={(e) => e.stopPropagation()}>
                          <ContactAvatar src={c.profilePicUrl} name={c.displayName} id={c.id} />
                        </div>
                        <div
                          className="flex-1 min-w-0"
                          onClick={(e) => {
                            if (editingName === c.id) e.stopPropagation()
                          }}
                        >
                          {editingName === c.id ? (
                            <RenameInput
                              value={editValue}
                              onChange={(val) => {
                                setEditValue(val)
                                editValueRef.current = val
                              }}
                              onSave={(val) => saveContactName(c.id, val)}
                              onCancel={handleCancelEdit}
                              className="w-full max-w-xs bg-input rounded px-2 py-0.5 text-sm border border-accent/50 outline-none text-text"
                            />
                          ) : (
                            <>
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-medium truncate">{c.displayName}</p>
                                {c.name && c.notify && c.name !== c.notify && (
                                  <span className="text-xs text-text-muted opacity-60">
                                    ({c.notify})
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-text-muted truncate">+{c.phone}</p>
                            </>
                          )}
                        </div>

                        {pinnedJids.includes(c.id) && (
                          <span title={t('page.pin')} className="text-text-muted shrink-0">
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                              <line x1="12" y1="17" x2="12" y2="22" />
                              <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.89A2 2 0 0 1 15 10.77V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.77a2 2 0 0 1-1.11 1.79l-1.78.89A2 2 0 0 0 5 15.24V17z" />
                            </svg>
                          </span>
                        )}

                        {starredJids.includes(c.id) && (
                          <span title={t('page.favorite')} className="text-highlight shrink-0">
                            <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                              <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                            </svg>
                          </span>
                        )}

                        <MonitoringDropdown
                          id={c.id}
                          monitoring={c.monitoring}
                          onToggle={toggleMonitoring}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Pagination Controls */}
                {contactsTotalPages > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 border-t border-border/40">
                    <span className="text-xs text-text-muted">
                      {t('page.pagination_showing', {
                        from: (contactsPage - 1) * contactsPerPage + 1,
                        to: Math.min(contactsPage * contactsPerPage, totalFilteredContacts),
                        total: totalFilteredContacts
                      })}{' '}
                      {t('page.pagination_unit_contacts')}
                    </span>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setContactsPage((p) => Math.max(1, p - 1))}
                        disabled={contactsPage === 1}
                        className="px-3 py-1.5 text-xs rounded-lg bg-input text-text hover:bg-input/80 border border-border/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        {t('page.pagination_previous')}
                      </button>
                      <span className="text-xs self-center px-2 text-text-muted">
                        {contactsPage} / {contactsTotalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => setContactsPage((p) => Math.min(contactsTotalPages, p + 1))}
                        disabled={contactsPage === contactsTotalPages}
                        className="px-3 py-1.5 text-xs rounded-lg bg-input text-text hover:bg-input/80 border border-border/40 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                      >
                        {t('page.pagination_next')}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-border/40 bg-card">
                <div className="px-4 py-3 border-b border-border/40 font-medium text-sm flex items-center justify-between flex-wrap gap-2">
                  <span>{t('page.presence_title')}</span>
                  <span className="text-xs text-text-muted">{t('page.presence_hint')}</span>
                </div>
                <div className="p-4 space-y-3">
                  {(['online', 'lastSeen'] as const).map((feature) => {
                    const rule = presencePolicy?.[feature]
                    return (
                      <div
                        key={feature}
                        className="grid gap-2 sm:grid-cols-[170px_220px_1fr] sm:items-center"
                      >
                        <span className="text-xs font-medium text-text">
                          {t(
                            feature === 'online'
                              ? 'page.presence_online'
                              : 'page.presence_last_seen'
                          )}
                        </span>
                        <select
                          value={rule?.mode || 'none'}
                          onChange={(e) => void savePresenceRule(feature, e.target.value)}
                          disabled={presenceSaving || !presencePolicy}
                          className="bg-input rounded-lg px-3 py-1.5 text-xs border border-border/50 outline-none focus:border-accent/50 text-text disabled:opacity-50"
                        >
                          {PRESENCE_MODES.map((mode) => (
                            <option key={mode} value={mode}>
                              {t(`page.presence_mode_${mode}`)}
                            </option>
                          ))}
                        </select>
                        {rule?.mode === 'except' ? (
                          <input
                            value={presenceExceptions[feature]}
                            onChange={(e) =>
                              setPresenceExceptions((prev) => ({
                                ...prev,
                                [feature]: e.target.value
                              }))
                            }
                            onBlur={() => void savePresenceRule(feature, 'except')}
                            placeholder={t('page.presence_exceptions')}
                            className="w-full bg-input rounded-lg px-3 py-1.5 text-xs border border-border/50 outline-none focus:border-accent/50 text-text placeholder:text-text-muted"
                          />
                        ) : (
                          <span />
                        )}
                      </div>
                    )
                  })}
                </div>
                {(presenceWhatsApp?.last || presenceWhatsApp?.online) && (
                  <p className="text-[11px] text-text-muted px-4 pb-3">
                    {t('page.presence_wa_source', {
                      lastSeen: presenceSourceLabel(presenceWhatsApp?.last),
                      online: presenceSourceLabel(presenceWhatsApp?.online)
                    })}
                  </p>
                )}
              </div>
        </div>
      )}
      {listMenu && (
        <ContextMenu
          x={listMenu.x}
          y={listMenu.y}
          onClose={() => setListMenu(null)}
          items={[
            {
              id: 'reply',
              label: t('page.reply'),
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="9 14 4 9 9 4" />
                  <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
                </svg>
              ),
              onClick: () => {
                if (listMenu.kind === 'conversation') {
                  const convo = allConversations.find((c) => c.jid === listMenu.id)
                  if (convo) openConversationOverlay(convo)
                } else {
                  const target =
                    paginatedGroups.find((c) => c.id === listMenu.id) ||
                    paginatedContacts.find((c) => c.id === listMenu.id)
                  if (target) openContactOrGroupOverlay(target)
                }
              }
            },
            {
              id: 'copy',
              label: t('page.copy'),
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              ),
              onClick: async () => {
                const selection = window.getSelection()?.toString()?.trim()
                const textToCopy =
                  selection ||
                  (listMenu.kind === 'conversation' && listMenu.preview
                    ? listMenu.preview
                    : listMenu.label)
                if (textToCopy) {
                  await copyTextToClipboard(textToCopy)
                  showToast('Copiado para a área de transferência')
                }
              }
            },
            {
              id: 'share',
              label: t('page.share'),
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
                  <polyline points="16 6 12 2 8 6" />
                  <line x1="12" y1="2" x2="12" y2="15" />
                </svg>
              ),
              onClick: () => {
                const selection = window.getSelection()?.toString()?.trim()
                const textToShare =
                  selection ||
                  (listMenu.kind === 'conversation' && listMenu.preview
                    ? listMenu.preview
                    : listMenu.label)
                if (textToShare) {
                  const share = sdk.share
                  if (share?.open) {
                    void share.open({ text: textToShare })
                  } else if (typeof window !== 'undefined') {
                    window.dispatchEvent(
                      new CustomEvent('momai:share-open', {
                        detail: { payload: { text: textToShare } }
                      })
                    )
                  }
                }
              }
            },
            {
              id: 'forward',
              label: t('page.forward'),
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="15 14 20 9 15 4" />
                  <path d="M4 20v-7a4 4 0 0 1 4-4h12" />
                </svg>
              ),
              onClick: async () => {
                const textToForward =
                  listMenu.kind === 'conversation' && listMenu.preview
                    ? listMenu.preview
                    : listMenu.label
                if (textToForward) {
                  writePendingShare(textToForward, 'whatsapp')
                  setPendingShareText(textToForward)
                  await copyTextToClipboard(textToForward)
                  showToast('Pronto para encaminhar')
                }
              }
            },
            {
              id: 'pin',
              label: pinnedJids.includes(listMenu.id) ? t('page.unpin') : t('page.pin'),
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="17" x2="12" y2="22" />
                  <path d="M5 17h14v-1.76a2 2 0 0 0-1.11-1.79l-1.78-.89A2 2 0 0 1 15 10.77V6h1a1 1 0 0 0 0-2H8a1 1 0 0 0 0 2h1v4.77a2 2 0 0 1-1.11 1.79l-1.78.89A2 2 0 0 0 5 15.24V17z" />
                </svg>
              ),
              onClick: () => {
                togglePinJid(listMenu.id)
                showToast(pinnedJids.includes(listMenu.id) ? 'Desafixado' : 'Fixado no topo')
              }
            },
            {
              id: 'favorite',
              label: starredJids.includes(listMenu.id) ? t('page.unfavorite') : t('page.favorite'),
              icon: (
                <svg
                  className="w-4 h-4"
                  viewBox="0 0 24 24"
                  fill={starredJids.includes(listMenu.id) ? 'currentColor' : 'none'}
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
                </svg>
              ),
              onClick: () => {
                toggleStarJid(listMenu.id)
                showToast(
                  starredJids.includes(listMenu.id)
                    ? 'Removido dos favoritos'
                    : 'Adicionado aos favoritos'
                )
              }
            },
            {
              id: 'select',
              label: t('page.select'),
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="3" width="18" height="18" rx="3" />
                  <path d="m8.5 12.5 2.5 2.5 5-5" />
                </svg>
              ),
              onClick: () => toggleSelectJid(listMenu.id)
            },
            {
              id: 'rename',
              label: t('page.rename'),
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z" />
                </svg>
              ),
              onClick: () => handleStartEdit(listMenu.id, listMenu.label)
            },
            {
              id: resolveMonitoring(listMenu.id) ? 'ignore' : 'monitor',
              label: resolveMonitoring(listMenu.id) ? t('page.ignore') : t('page.monitor'),
              icon: resolveMonitoring(listMenu.id) ? (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24" />
                  <line x1="1" y1="1" x2="23" y2="23" />
                </svg>
              ) : (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              ),
              onClick: () => {
                toggleMonitoring(listMenu.id)
                showToast(
                  resolveMonitoring(listMenu.id)
                    ? 'Ignorando notificações'
                    : 'Monitorando conversa'
                )
              }
            },
            {
              id: 'delete',
              label: t('page.delete'),
              danger: true,
              icon: (
                <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3 6 5 6 21 6" />
                  <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                </svg>
              ),
              onClick: () => {
                handleDeleteConversation(listMenu.id)
                showToast('Conversa apagada')
              }
            }
          ]}
        />
      )}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 px-4 py-2 rounded-xl bg-card border border-border shadow-xl text-xs font-medium text-text flex items-center gap-2 animate-in fade-in slide-in-from-bottom-2 duration-150 select-none">
          <svg className="w-4 h-4 text-accent" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  )
}

sdk.registry.registerRenderer('whatsapp-page', WhatsAppView)
// Chat card for the `show_connection_qr` tool (see ConnectionQrCard); the
// type travels with the worker's structured response.
sdk.registry.registerRenderer(CONNECTION_QR_CARD_TYPE, ConnectionQrCard)
