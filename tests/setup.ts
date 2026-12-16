import { afterEach, beforeEach, vi } from 'vitest'
import { resetSdkMocks } from './helpers/panel'
import { __resetExtensionEvents } from './stubs/momai-events'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

vi.mock('momai:sdk', async () => {
  const { panelSdkMock } = await import('./helpers/panel')
  return { default: panelSdkMock }
})

beforeEach(() => {
  resetSdkMocks()
  __resetExtensionEvents()
})

afterEach(() => {
  vi.unstubAllGlobals()
})
