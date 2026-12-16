import React, { type ReactNode } from 'react'

// Single source for the URL pattern: the split regex and the per-part test
// below derive from the same expression so they can never drift apart.
const URL_SOURCE = String.raw`https?:\/\/[^\s<]+[^<.,:;"')\]\s]|www\.[^\s<]+[^<.,:;"')\]\s]`
const URL_PATTERN = new RegExp(URL_SOURCE, 'i')
const URL_SPLIT_PATTERN = new RegExp(`(${URL_SOURCE})`, 'gi')

/**
 * Splits plain text and renders detected URLs as clickable links.
 * Outgoing bubbles reuse the bubble text color with underline (readable on
 * both the light and dark outgoing greens); incoming bubbles use theme accent.
 * Clicks prevent bubbling and open in the default system browser via Electron setWindowOpenHandler.
 */
export function renderTextWithLinks(text?: string | null, isOutgoing = false): ReactNode {
  if (!text) return null
  const parts = text.split(URL_SPLIT_PATTERN)
  if (parts.length <= 1) return text

  return parts.map((part, index) => {
    if (URL_PATTERN.test(part)) {
      const href =
        part.startsWith('http://') || part.startsWith('https://')
          ? part
          : `https://${part}`

      return (
        <a
          key={index}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => {
            // Single open mechanism: prevent the anchor's own navigation and
            // open explicitly, so the host's `_blank` handling can't open the
            // same destination a second time.
            e.preventDefault()
            e.stopPropagation()
            try {
              window.open(href, '_blank')
            } catch {}
          }}
          className={`underline hover:opacity-80 transition-opacity cursor-pointer font-medium select-text break-all ${
            isOutgoing ? 'text-text underline' : 'text-accent underline'
          }`}
          title={href}
        >
          {part}
        </a>
      )
    }
    return part
  })
}
