/**
 * Wider, easier-to-grab scrollbars for extension scroll containers. The host
 * global `::-webkit-scrollbar` is only 4px wide, which makes the thumb in the
 * chat panel and pickers hard to grab. The class selector overrides it inside
 * extension surfaces without affecting the rest of the app.
 */
export const CUSTOM_SCROLLBAR_CSS = `
.custom-scrollbar::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}
.custom-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
.custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgba(255, 255, 255, 0.34);
  background-clip: content-box;
  border: 2px solid transparent;
  border-radius: 9999px;
  min-height: 36px;
}
.custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background-color: rgba(255, 255, 255, 0.58);
}
.custom-scrollbar::-webkit-scrollbar-corner {
  background: transparent;
}
[data-theme='light'] .custom-scrollbar::-webkit-scrollbar-thumb,
[data-theme='selenized-light'] .custom-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgba(0, 0, 0, 0.28);
}
[data-theme='light'] .custom-scrollbar::-webkit-scrollbar-thumb:hover,
[data-theme='selenized-light'] .custom-scrollbar::-webkit-scrollbar-thumb:hover {
  background-color: rgba(0, 0, 0, 0.48);
}
`

const STYLE_ID = 'momai-whatsapp-scrollbars'

export function ensureCustomScrollbarStyles(): void {
  if (typeof document === 'undefined' || !document.head) return
  if (document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = CUSTOM_SCROLLBAR_CSS
  document.head.appendChild(style)
}
