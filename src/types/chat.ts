export type QuotedLine = {
  id?: string
  text?: string
  from?: string
  senderJid?: string
  timestamp?: number
  image?: string
  video?: string
  audio?: string
  document?: string
  documentName?: string
  sticker?: string
  gif?: string
  isGif?: boolean
}

export type HistoryLine = {
  id?: string
  stanzaId?: string
  direction: 'incoming' | 'outgoing'
  text: string
  timestamp: number
  status?: number | string
  from?: string
  senderJid?: string
  viewOnce?: boolean
  ephemeral?: boolean
  audio?: string
  sticker?: string
  image?: string
  document?: string
  documentName?: string
  video?: string
  gif?: string
  isGif?: boolean
  reactions?: { text: string; fromMe?: boolean }[]
  quoted?: QuotedLine
}
