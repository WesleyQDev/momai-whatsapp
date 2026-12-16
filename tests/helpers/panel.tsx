import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { vi } from 'vitest'

export const API_BASE = 'http://127.0.0.1:8050'

export const sdkMocks = {
  apiPost: vi.fn(),
  apiGet: vi.fn(),
  llmComplete: vi.fn()
}

function PanelContextMenu(props: {
  items?: Array<{
    id?: string
    label?: string
    icon?: React.ReactNode
    onClick?: () => void
    disabled?: boolean
    divider?: boolean
  }>
  onClose?: () => void
}): React.ReactElement {
  const items = Array.isArray(props.items) ? props.items : []
  return React.createElement(
    'div',
    { role: 'menu' },
    items.map((item, index) => {
      if (item.divider) {
        return React.createElement('div', { key: `divider-${index}`, role: 'separator' })
      }
      return React.createElement(
        'button',
        {
          key: item.id || index,
          type: 'button',
          role: 'menuitem',
          disabled: item.disabled,
          onClick: () => {
            item.onClick?.()
            props.onClose?.()
          }
        },
        item.icon ?? null,
        React.createElement('span', null, item.label || '')
      )
    })
  )
}

export const panelSdkMock = {
  API_URL: API_BASE,
  ContextMenu: PanelContextMenu,
  api: {
    post: (...args: unknown[]) => sdkMocks.apiPost(...args),
    get: (...args: unknown[]) => sdkMocks.apiGet(...args),
    delete: vi.fn()
  },
  llm: { complete: (...args: unknown[]) => sdkMocks.llmComplete(...args) },
  i18n: { getLocale: () => 'pt-BR' },
  media: {
    url: (_extensionId: string, file: string) => `/extensions/momai-whatsapp/${file}`
  },
  registry: { registerRenderer: vi.fn() },
  ui: {},
  badge: { clear: vi.fn() }
}

export function resetSdkMocks(): void {
  sdkMocks.apiPost.mockReset().mockResolvedValue({ data: {} })
  sdkMocks.apiGet.mockReset().mockResolvedValue({ data: {} })
  sdkMocks.llmComplete.mockReset().mockResolvedValue({ text: '{"suggestions":[]}' })
}

export async function flush(cycles = 6): Promise<void> {
  for (let i = 0; i < cycles; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

export interface PanelHarness {
  container: HTMLDivElement
  root: Root
  mount(node: React.ReactNode): Promise<void>
  unmount(): Promise<void>
}

export function createPanelHarness(): PanelHarness {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  return {
    container,
    root,
    async mount(node: React.ReactNode) {
      await act(async () => {
        root.render(node)
      })
    },
    async unmount() {
      await act(async () => root.unmount())
      container.remove()
    }
  }
}

export function installPanelWindowApi(apiBase = API_BASE): void {
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      getApiBaseUrl: () => apiBase,
      getSessionToken: () => 'test-session-token'
    }
  })
}

export function jsonResponse(payload: unknown = { ok: true }): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}
