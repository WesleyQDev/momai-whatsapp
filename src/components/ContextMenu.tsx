import React from 'react'
import sdk from 'momai:sdk'
import type { ContextMenuOption, ContextMenuProps } from 'momai:sdk'

export type { ContextMenuOption, ContextMenuProps }

/**
 * Minimal local fallback used when the host SDK does not expose its
 * ContextMenu component. Keeps menus operable (keyboard buttons with icons and
 * labels) without importing anything from outside the extension bundle.
 */
function LocalContextMenu(props: ContextMenuProps): React.ReactElement {
  const items = Array.isArray(props.items) ? props.items : []
  return (
    <div
      role="menu"
      className="fixed z-50 min-w-[160px] rounded-xl border border-border/60 bg-card/95 p-1 shadow-xl backdrop-blur-md"
      style={{ left: props.x, top: props.y }}
    >
      {items.map((item, index) => {
        if (item.divider) {
          return <div key={`divider-${index}`} role="separator" className="my-1 h-px bg-border/50" />
        }
        return (
          <button
            key={item.id || index}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
              item.danger ? 'text-error hover:bg-error/10' : 'text-text hover:bg-input/70'
            }`}
            onClick={() => {
              item.onClick?.()
              props.onClose?.()
            }}
          >
            {item.icon ? <span className="shrink-0">{item.icon}</span> : null}
            <span className="truncate">{item.label || ''}</span>
          </button>
        )
      })}
    </div>
  )
}

export default function ContextMenu(props: ContextMenuProps): React.ReactElement | null {
  const host = (sdk as { ContextMenu?: React.ComponentType<ContextMenuProps> })?.ContextMenu
  const Comp =
    (typeof host === 'function' ? host : undefined) ||
    (typeof window !== 'undefined'
      ? (window as unknown as { MomAISDK?: { ContextMenu?: React.ComponentType<ContextMenuProps> } })
          .MomAISDK?.ContextMenu
      : undefined)
  if (typeof Comp === 'function') {
    return React.createElement(Comp, props)
  }
  return React.createElement(LocalContextMenu, props)
}
