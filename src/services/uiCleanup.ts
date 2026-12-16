import { clearUiStorageKeys, removeUiKeysByPrefix } from '../utils/uiStorage'
import { SESSION_CLEANUP_KEYS } from '../utils/uiStorageKeys'
import { resetWidgetApiCache } from '../widgets/services/widgetApi'
import { clearPendingShare } from './share-intent'

/**
 * Single account-scoped UI cleanup routine. Wipes every persisted UI cache,
 * session flag, list, tombstone, pending share and per-contact panel pin/star
 * entry in one place. Called on explicit disconnect, remote logged_out and
 * manual reconnect/pairing reset.
 */
export function clearUiSessionPersistence(): void {
  clearUiStorageKeys([...SESSION_CLEANUP_KEYS])
  removeUiKeysByPrefix({ sdkPrefix: 'ui_pinned_msgs_', legacyPrefix: 'momai_wa_pinned_msgs_' })
  removeUiKeysByPrefix({ sdkPrefix: 'ui_starred_msgs_', legacyPrefix: 'momai_wa_starred_msgs_' })
  clearPendingShare()
  resetWidgetApiCache()
}
