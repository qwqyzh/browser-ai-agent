/** Content script entry point — handles messages from the background service worker. */

import type { ExtensionMessage } from '../shared/messages';
import { executeAction } from './executor';
import { getPageSnapshot } from './perception';
import { clearHighlight, highlightByIndex } from './highlighter';
import { enableAdFilter, filterAds } from './adFilter';

const CONTENT_SCRIPT_FLAG = '__browserAiAgentContentScriptLoaded';

if (!(window as any)[CONTENT_SCRIPT_FLAG]) {
  (window as any)[CONTENT_SCRIPT_FLAG] = true;
  console.log('[Browser AI Agent] Content script loaded on:', window.location.href);

  enableAdFilter();

  /**
   * Listen for messages from the background service worker.
   */
  chrome.runtime.onMessage.addListener(
    (message: ExtensionMessage, _sender, sendResponse) => {
      handleMessage(message)
        .then((result) => sendResponse(result))
        .catch((error) => sendResponse({ success: false, error: String(error) }));
      return true; // Keep the message channel open for async response
    }
  );
}

async function handleMessage(message: ExtensionMessage): Promise<any> {
  const { type, payload } = message;

  switch (type) {
    case 'EXECUTE_ACTION': {
      const { action_id, action_type, params } = payload;
      filterAds();
      const result = await executeAction(action_id, action_type, params);

      // Pulse the element after action for visual feedback
      if (action_type === 'click' && result.success) {
        const targetType = params.target_type;
        const target = params.target;
        if (targetType === 'index') {
          const idx = parseInt(target, 10);
          if (!isNaN(idx)) {
            highlightByIndex(idx, {
              color: 'rgba(34, 197, 94, 0.5)',
              label: '✓ Clicked',
              duration: 1500,
            });
          }
        }
      }

      return result;
    }

    case 'GET_PAGE_SNAPSHOT': {
      filterAds();
      const snapshot = getPageSnapshot();
      return snapshot;
    }

    case 'HIGHLIGHT_ELEMENT': {
      const { target, target_type, color, label } = payload || {};
      if (target_type === 'index') {
        const idx = parseInt(target, 10);
        if (!isNaN(idx)) {
          const found = highlightByIndex(idx, { color, label, duration: 3000 });
          return { success: found };
        }
      }
      return { success: false, error: 'Element not found' };
    }

    case 'CLEAR_HIGHLIGHT': {
      clearHighlight();
      return { success: true };
    }

    default:
      return { success: false, error: `Unknown message type: ${type}` };
  }
}
