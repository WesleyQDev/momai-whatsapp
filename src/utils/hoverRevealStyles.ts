/**
 * Extension-owned hover/focus styles for reveal controls and subtle row
 * highlights. The host Tailwind build only scans renderer sources, so named
 * group variants that exist only inside extension files never reach the host
 * stylesheet. These plain classes keep hover behavior deterministic in every
 * surface (chat history, notification overlay, media, lists).
 */
export const HOVER_REVEAL_CSS = `
.wa-hover-action {
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}
.wa-hover-fade {
  opacity: 0.8;
  transition: opacity 0.15s ease;
}
.wa-hover-group:hover .wa-hover-action,
.wa-hover-group:focus-within .wa-hover-action {
  opacity: 1;
  pointer-events: auto;
}
.wa-hover-thumb-group:hover .wa-hover-fade,
.wa-hover-thumb-group:focus-within .wa-hover-fade {
  opacity: 1;
}
.wa-hover-group:hover .wa-hover-emphasis,
.wa-hover-group:focus-within .wa-hover-emphasis {
  color: rgb(var(--accent));
}
.wa-hover-group:hover .wa-hover-emphasis-bg,
.wa-hover-group:focus-within .wa-hover-emphasis-bg {
  background-color: rgb(var(--accent) / 0.25);
}
`

const STYLE_ID = 'momai-whatsapp-hover-reveal'

export function ensureHoverRevealStyles(): void {
  if (typeof document === 'undefined' || !document.head) return
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = HOVER_REVEAL_CSS
  document.head.appendChild(style)
}
