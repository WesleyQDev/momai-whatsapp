// Local ambient type declarations for the host bridges used by the extension.
// They mirror only the surfaces this extension consumes, so the typecheck stays
// hermetic (no host checkout required) while still catching typos and contract
// drift in `sdk.*`, events and preload APIs.

interface MomAiApiResponse<T = any> {
  data?: T
  ok?: boolean
  error?: string
}

interface MomAiApi {
  get(path: string): Promise<MomAiApiResponse>
  post(path: string, body?: unknown): Promise<MomAiApiResponse>
  delete(path: string): Promise<MomAiApiResponse>
}

interface MomAiMedia {
  url(extensionId: string, file: string): string
  proxyUrl?(remoteUrl: string): string
}

interface MomAiI18n {
  getLocale(): string
}

interface MomAiRegistry {
  registerRenderer(id: string, component: unknown): void
}

interface MomAiLlm {
  complete(opts: {
    system?: string
    user?: string
    temperature?: number
    maxTokens?: number
    timeoutMs?: number
  }): Promise<{ text: string; json?: unknown }>
  completeJson?<T = unknown>(opts: {
    system?: string
    user?: string
    temperature?: number
    maxTokens?: number
    timeoutMs?: number
  }): Promise<{ data: T }>
  has?(method: string): boolean
}

interface MomAiClipboardResult {
  ok?: boolean
  type?: 'image' | 'text' | string
  dataUrl?: string
  text?: string
  error?: string
}

interface MomAiClipboard {
  read(): Promise<MomAiClipboardResult | null>
}

interface MomAiSharePayload {
  title?: string
  text?: string
  url?: string
  files?: Array<{ name: string; path?: string; dataUrl?: string; mimeType?: string }>
}

interface MomAiShare {
  open(payload: MomAiSharePayload): Promise<unknown> | unknown
}

interface MomAiUi {
  dragWindow?: (element: HTMLElement, options?: unknown) => () => void
  overlayRoot?(): HTMLElement | null
}

interface MomAiBadge {
  clear?(extensionId: string): void
}

interface MomAiHistoryStore {
  load(): unknown[]
  save(item: string | unknown, metadata?: Record<string, unknown>): void
  remove(text: string): void
  clear(): void
  getRecentTexts(): string[]
}

interface MomAiHistoryStoreConstructor {
  new (namespace: string, maxEntries?: number, ranking?: unknown): MomAiHistoryStore
}

type MomAiAutocompleteRanking = string | ((a: unknown, b: unknown) => number)

interface MomAiAutocompleteOptions {
  namespace: string
  maxEntries?: number
  minChars?: number
  recordOnEnter?: boolean
  fetchSuggestions?: (query: string) => Promise<unknown[]> | unknown[]
  ranking?: MomAiAutocompleteRanking
}

interface MomAiAutocompleteInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  autocompleteOptions: MomAiAutocompleteOptions
  containerClassName?: string
  ghostClassName?: string
  enableHistoryNav?: boolean
  recordOnEnter?: boolean
  onSuggestionAccept?: (acceptedText: string) => void
}

interface MomAiAutocompleteTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  autocompleteOptions: MomAiAutocompleteOptions
  containerClassName?: string
  ghostClassName?: string
  onSuggestionAccept?: (acceptedText: string) => void
}

interface MomAiContextMenuOption {
  id?: string
  label?: string
  shortcut?: string
  icon?: React.ReactNode
  onClick?: () => void
  danger?: boolean
  disabled?: boolean
  divider?: boolean
  children?: MomAiContextMenuOption[]
}

interface MomAiContextMenuProps {
  x: number
  y: number
  items: MomAiContextMenuOption[]
  onClose: () => void
  className?: string
  minWidth?: number
}

type MomAiContextMenuComponent = (props: MomAiContextMenuProps) => React.ReactNode

interface MomAiSdk {
  api: MomAiApi
  media: MomAiMedia
  i18n: MomAiI18n
  registry: MomAiRegistry
  llm?: MomAiLlm
  clipboard?: MomAiClipboard
  share?: MomAiShare
  ui?: MomAiUi
  badge?: MomAiBadge
  API_URL?: string
  ContextMenu?: MomAiContextMenuComponent
  AutocompleteInput?: React.ForwardRefExoticComponent<
    MomAiAutocompleteInputProps & React.RefAttributes<HTMLInputElement>
  >
  ScopedHistoryStore?: MomAiHistoryStoreConstructor
}

interface MomAiExtensionEventData {
  status?: string | number
  qr?: string
  expiresIn?: number
  jid?: string
  online?: boolean
  lastSeen?: number | null
  contactJid?: string
  contact?: string
  contactName?: string
  from?: string
  senderJid?: string
  senderName?: string
  recipientJid?: string
  replyJid?: string
  lid?: string
  altJids?: string[]
  isGroup?: boolean
  groupName?: string
  contactAvatar?: string
  profilePicUrl?: string | null
  id?: string | null
  stanzaId?: string
  messageId?: string
  targetId?: string
  emoji?: string
  fromMe?: boolean
  message?: string
  text?: string
  image?: string
  sticker?: string
  document?: string
  documentName?: string
  audio?: string
  video?: string
  gif?: string
  isGif?: boolean
  timestamp?: number
  quoted?: unknown
  key?: { id?: string }
  update?: { status?: number | string }
  count?: number | string | boolean
  isFinal?: boolean
  type?: string
  data?: MomAiExtensionEventData
  timestamps?: unknown[]
  ids?: unknown[]
  [key: string]: unknown
}

interface MomAiExtensionEvent {
  eventType?: string
  type?: string
  data?: MomAiExtensionEventData
  [key: string]: unknown
}

interface MomAiHostApi {
  getSessionToken?: () => string
  getApiBaseUrl?: () => string
  readClipboard?: () => Promise<MomAiClipboardResult | null> | MomAiClipboardResult | null
  setOverlaySize?: (size: {
    width: number
    height: number
    center?: boolean
    isHistoryOverlay?: boolean
  }) => void
  openOverlay?: (data: Record<string, unknown>) => void
  moveOverlay?: (data: { x: number; y: number }) => void
}

interface MomAiPreloadApi {
  getApiBaseUrl?: () => string
  readClipboard?: () => Promise<MomAiClipboardResult | null> | MomAiClipboardResult | null
  setOverlaySize?: (size: {
    width: number
    height: number
    center?: boolean
    isHistoryOverlay?: boolean
  }) => void
  moveOverlay?: (data: { x: number; y: number }) => void
  isWeb?: () => boolean
}

declare module 'momai:sdk' {
  export interface SdkStorageGetOpts {
    version?: string
  }
  export interface SdkStorageSetOpts {
    version?: string
    ttlMs?: number
  }
  export interface SdkStorage {
    get<T = any>(key: string, opts?: SdkStorageGetOpts): Promise<T | null> | T | null
    set(key: string, value: any, opts?: SdkStorageSetOpts): Promise<void> | void
    delete(key: string, opts?: SdkStorageGetOpts): Promise<void> | void
    listKeys?(opts?: { prefix?: string; limit?: number }): Promise<string[]> | string[]
  }
  export interface SdkLike {
    storage?: SdkStorage
    [key: string]: any
  }
  const sdk: SdkLike
  export default sdk
  export type ContextMenuOption = MomAiContextMenuOption
  export type ContextMenuProps = MomAiContextMenuProps
  export const ContextMenu: MomAiContextMenuComponent
  export function useExtensionVisibility(explicitIsActive?: boolean, extensionId?: string): boolean
  export function useWarmup(onWarmup: () => Promise<void> | void, deps?: unknown[]): void
  export function useCachedState<T>(
    key: string,
    initialValue: T | (() => T)
  ): [T, (value: T | ((prev: T) => T)) => void]
  export function useShare(): {
    open: (payload: MomAiSharePayload) => Promise<unknown>
    close: () => void
    providers: unknown[]
  }
  export function useAutocomplete(options: {
    namespace: string
    maxEntries?: number
    minChars?: number
    fetchSuggestions?: (query: string) => Promise<unknown[]> | unknown[]
    ranking?: MomAiAutocompleteRanking
  }): {
    suggestions: unknown[]
    loading: boolean
    clear: () => void
  }
  export type AutocompleteInputProps = MomAiAutocompleteInputProps
  export const AutocompleteInput: React.ForwardRefExoticComponent<
    AutocompleteInputProps & React.RefAttributes<HTMLInputElement>
  >
  export type AutocompleteTextareaProps = MomAiAutocompleteTextareaProps
  export const AutocompleteTextarea: React.ForwardRefExoticComponent<
    AutocompleteTextareaProps & React.RefAttributes<HTMLTextAreaElement>
  >
  export class ScopedHistoryStore implements MomAiHistoryStore {
    constructor(namespace: string, maxEntries?: number, ranking?: unknown)
    load(): unknown[]
    save(item: string | unknown, metadata?: Record<string, unknown>): void
    remove(text: string): void
    clear(): void
    getRecentTexts(): string[]
  }
}

declare module 'momai:events' {
  export type ExtensionEvent = MomAiExtensionEvent
  export type ExtensionEventData = MomAiExtensionEventData
  export function useExtensionEvents(options: {
    eventType?: string
    onEvent?: (event: MomAiExtensionEvent) => void
  }): {
    events: MomAiExtensionEvent[]
    latestEvent: MomAiExtensionEvent | null
    clearEvents: () => void
  }
}

declare module 'momai:image-viewer' {
  export interface ImageViewerProps {
    src: string
    alt?: string
    onClose: () => void
  }
  const ImageViewer: (props: ImageViewerProps) => React.ReactNode
  export default ImageViewer
}

interface Window {
  api?: MomAiHostApi
  momaiAPI?: MomAiPreloadApi
  __MOMAI_LOCALE__?: string
  MomAISDK?: MomAiSdk
}
