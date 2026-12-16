// Minimal stand-in for the host SDK bridge used by extension UI tests.
import React from 'react'

function ContextMenu(props: {
  items?: Array<{
    id?: string
    label?: string
    icon?: any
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

const sdk = {
  i18n: { getLocale: () => 'pt-BR' },
  media: { url: (extensionId: string, file: string) => `/extensions/${extensionId}/${file}` },
  ContextMenu
}

export { ContextMenu }
export default sdk
