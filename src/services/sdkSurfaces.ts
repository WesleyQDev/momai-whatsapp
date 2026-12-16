import sdk from 'momai:sdk'

// The overlay may expose only the minimal SDK shim (api/events/overlay) instead
// of the full SDK on `window.MomAISDK`. Resolve both surfaces at call time.
export function resolveSdkSurfaces(): { llm: any; api: any } {
  const globalSdk =
    typeof window !== 'undefined' ? (window as unknown as { MomAISDK?: any }).MomAISDK : null
  const source = globalSdk || (sdk as any) || {}
  return { llm: source?.llm ?? null, api: source?.api ?? null }
}
