import React from 'react'
import sdk from 'momai:sdk'
import type { ContextMenuOption, ContextMenuProps } from 'momai:sdk'

export type { ContextMenuOption, ContextMenuProps }

export default function ContextMenu(props: ContextMenuProps): React.ReactElement | null {
  const Comp =
    (sdk as any)?.ContextMenu ||
    (typeof window !== 'undefined' && (window as any).MomAISDK?.ContextMenu)

  if (typeof Comp === 'function') {
    return React.createElement(Comp, props)
  }
  return null
}
