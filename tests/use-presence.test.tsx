// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const apiMocks = vi.hoisted(() => ({
  post: vi.fn()
}))

vi.mock('../src/services/api', () => ({
  COMMAND_PATH: '/extensions/momai-whatsapp/command',
  EXTENSION_ID: 'momai-whatsapp',
  api: {
    post: (...args: unknown[]) => apiMocks.post(...args)
  }
}))

import { useGroupPresence, usePresence } from '../src/hooks/usePresence'

const JID_A = '5511999999999@s.whatsapp.net'
const JID_B = '5511888888888@s.whatsapp.net'
const GROUP_A = '120363000000000001@g.us'
const GROUP_B = '120363000000000002@g.us'

let container: HTMLDivElement
let root: Root

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

function DirectProbe({ jids }: { jids: string[] }) {
  const { presences } = usePresence(jids)
  return <pre>{JSON.stringify(presences)}</pre>
}

function GroupProbe({ jid }: { jid: string | null }) {
  const { group, participants } = useGroupPresence(jid)
  return <pre>{JSON.stringify({ group, participants })}</pre>
}

beforeEach(() => {
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  apiMocks.post.mockReset()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

describe('usePresence race guards (UI-11)', () => {
  it('clears the previous target and ignores stale in-flight responses', async () => {
    const resolvers: Array<(value: unknown) => void> = []
    apiMocks.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve)
        })
    )

    await act(async () => {
      root.render(<DirectProbe jids={[JID_A]} />)
    })
    await flush()
    expect(resolvers).toHaveLength(1)

    await act(async () => {
      root.render(<DirectProbe jids={[JID_B]} />)
    })
    await flush()
    expect(resolvers.length).toBeGreaterThanOrEqual(2)

    // Resposta atrasada do alvo antigo não pode sobrescrever o novo alvo.
    await act(async () => {
      resolvers[0]({ data: { presences: { [JID_A]: { online: true } } } })
    })
    await flush()
    expect(container.textContent).not.toContain(JID_A)

    await act(async () => {
      resolvers[resolvers.length - 1]({
        data: { presences: { [JID_B]: { online: false, lastSeen: 123 } } }
      })
    })
    await flush()
    expect(container.textContent).toContain(JID_B)
    expect(container.textContent).not.toContain(JID_A)
  })
})

describe('useGroupPresence race guards (UI-11)', () => {
  it('clears group/participants on target change and ignores stale responses', async () => {
    const resolvers: Array<(value: unknown) => void> = []
    apiMocks.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve)
        })
    )

    await act(async () => {
      root.render(<GroupProbe jid={GROUP_A} />)
    })
    await flush()
    expect(resolvers).toHaveLength(1)

    await act(async () => {
      root.render(<GroupProbe jid={GROUP_B} />)
    })
    await flush()
    expect(resolvers.length).toBeGreaterThanOrEqual(2)

    await act(async () => {
      resolvers[0]({
        data: {
          ok: true,
          total: 99,
          online: 99,
          participants: { stale: { online: true } }
        }
      })
    })
    await flush()
    expect(container.textContent).not.toContain('99')
    expect(container.textContent).not.toContain('stale')

    await act(async () => {
      resolvers[resolvers.length - 1]({
        data: {
          ok: true,
          total: 5,
          online: 2,
          participants: { p1: { online: true } }
        }
      })
    })
    await flush()
    expect(container.textContent).toContain('"total":5')
    expect(container.textContent).toContain('"online":2')
    expect(container.textContent).toContain('p1')

    await act(async () => {
      root.render(<GroupProbe jid={null} />)
    })
    await flush()
    expect(container.textContent).toBe(JSON.stringify({ group: null, participants: {} }))
  })
})
