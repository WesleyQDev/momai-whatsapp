// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMock = vi.hoisted(() => ({ post: vi.fn() }))

vi.mock('../src/services/api', () => ({
  api: { post: (...args: unknown[]) => apiMock.post(...args) },
  COMMAND_PATH: '/extensions/momai-whatsapp/command',
  EXTENSION_ID: 'momai-whatsapp'
}))

import WhatsAppShareCard, {
  buildShareMessageArgs,
  hasShareableFiles
} from '../src/share'

let container: HTMLDivElement
let root: Root

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  apiMock.post.mockReset()
  apiMock.post.mockImplementation(async (_path: string, body: any) => {
    if (body?.toolName === 'list_contacts') {
      return {
        ok: true,
        data: {
          contacts: [{ id: '5511999999999@s.whatsapp.net', name: 'Ana', phone: '5511999999999' }],
          groups: []
        }
      }
    }
    if (body?.toolName === 'get_history') return { ok: true, data: { history: [] } }
    if (body?.toolName === 'send_message') return { ok: true, data: { ok: true, id: 'sent-1' } }
    return { ok: true, data: {} }
  })
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('share payload mapping', () => {
  it('maps every shared file to images/documents instead of only the first one', () => {
    const args = buildShareMessageArgs('Ana', 'legenda', [
      { name: 'foto.png', dataUrl: 'data:image/png;base64,AAAA', mimeType: 'image/png' },
      { name: 'outra.jpg', path: '/tmp/outra.jpg' },
      { name: 'contrato.pdf', dataUrl: 'data:application/pdf;base64,BBBB', mimeType: 'application/pdf' },
      { name: 'planilha.xlsx', dataUrl: 'data:application/octet-stream;base64,CCCC' }
    ])

    expect(args).toEqual({
      contact: 'Ana',
      message: 'legenda',
      images: ['data:image/png;base64,AAAA', '/tmp/outra.jpg'],
      documents: [
        {
          dataUrl: 'data:application/pdf;base64,BBBB',
          fileName: 'contrato.pdf',
          mimetype: 'application/pdf'
        },
        {
          dataUrl: 'data:application/octet-stream;base64,CCCC',
          fileName: 'planilha.xlsx',
          mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        }
      ]
    })
    expect(args).not.toHaveProperty('image')
  })

  it('reports whether any file has a usable source', () => {
    expect(hasShareableFiles([{ name: 'x.png' }])).toBe(false)
    expect(hasShareableFiles([{ name: 'x.png', dataUrl: 'data:image/png;base64,AAAA' }])).toBe(true)
  })

  it('sends all attachments through the canonical command when sharing from the UI', async () => {
    const onSuccess = vi.fn()
    await act(async () => {
      root.render(
        <WhatsAppShareCard
          payload={{
            text: 'legenda',
            files: [
              { name: 'foto.png', dataUrl: 'data:image/png;base64,AAAA', mimeType: 'image/png' },
              { name: 'contrato.pdf', dataUrl: 'data:application/pdf;base64,BBBB', mimeType: 'application/pdf' }
            ]
          }}
          onClose={vi.fn()}
          onBack={vi.fn()}
          onSuccess={onSuccess}
        />
      )
    })
    await flush()

    const contactButton = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Ana')
    )
    expect(contactButton).toBeDefined()
    await act(async () => {
      contactButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    const sendButton = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Enviar no WhatsApp')
    )
    expect(sendButton).toBeDefined()
    await act(async () => {
      sendButton!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await flush()

    const sendCall = apiMock.post.mock.calls.find(([, body]) => body?.toolName === 'send_message')
    expect(sendCall).toBeDefined()
    expect(sendCall?.[0]).toBe('/extensions/momai-whatsapp/command')
    expect(sendCall?.[1].args).toEqual({
      contact: '5511999999999@s.whatsapp.net',
      message: 'legenda',
      images: ['data:image/png;base64,AAAA'],
      documents: [
        {
          dataUrl: 'data:application/pdf;base64,BBBB',
          fileName: 'contrato.pdf',
          mimetype: 'application/pdf'
        }
      ]
    })
  })
})
