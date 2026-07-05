/** Background Service Worker — message routing and WebSocket connection management. */

import type { WSMessage } from '../shared/messages';

// ---- Configuration ----
const WS_URL = 'ws://localhost:8000/ws';
const PING_INTERVAL = 10000;    // Ping every 10s
const RECONNECT_BASE_DELAY = 500;
const MAX_RECONNECT_ATTEMPTS = 50;

// ---- State ----
let ws: WebSocket | null = null;
let sessionId: string = '';
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let pingTimer: ReturnType<typeof setInterval> | null = null;
let reconnectAttempts = 0;
let wsConnected = false;

// ---- Agent Tab Tracking ----
let agentTabId: number | null = null;

// ---- Side Panel Connection ----
let sidePanelPort: chrome.runtime.Port | null = null;

console.log('[BG] 🚀 Background service worker starting...');

// ====================== SIDE PANEL SETUP ======================

// Explicitly enable side panel to open on action click
if (chrome.sidePanel) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    .then(() => console.log('[BG] ✅ Side panel behavior set: open on click'))
    .catch((err) => console.warn('[BG] ⚠️ setPanelBehavior failed:', err));
} else {
  console.warn('[BG] ⚠️ chrome.sidePanel API not available — Chrome 114+ required');
}

// ====================== ACTION EXECUTION =======================

/**
 * Execute an agent action. Routes to the right execution path:
 * - navigate: use chrome.tabs API directly (no content script needed)
 * - page actions: send to content script with retry
 */
async function executeAgentAction(action: any): Promise<any> {
  const { action_id, action_type, params } = action;

  // --- NAVIGATE: Use tabs API directly ---
  if (action_type === 'navigate') {
    return executeNavigate(action_id, params);
  }

  // --- SCREENSHOT: Use tabs API directly ---
  if (action_type === 'take_screenshot') {
    return executeScreenshot(action_id);
  }

  if (action_type === 'ocr_page') {
    return executeOcrPage(action_id);
  }

  if (action_type === 'get_tabs') {
    return executeGetTabs(action_id);
  }

  if (action_type === 'switch_tab') {
    return executeSwitchTab(action_id, params);
  }

  if (action_type === 'close_tab') {
    return executeCloseTab(action_id, params);
  }

  if (action_type === 'reload_page') {
    return executeReloadPage(action_id);
  }

  // --- All other actions: need content script ---
  return executeOnContentScript(action_id, action_type, params);
}

async function executeScreenshot(actionId: string): Promise<any> {
  if (agentTabId && !(await validateAgentTab())) {
    return { action_id: actionId, success: false, error: '标签页已关闭。请先使用 navigate 打开新页面。' };
  }
  if (!agentTabId) {
    return { action_id: actionId, success: false, error: '没有可用的标签页。请先使用 navigate。' };
  }
  const tabId = agentTabId;
  try {
    // Make sure the agent tab is active so captureVisibleTab works
    await chrome.tabs.update(tabId, { active: true });
    await new Promise(r => setTimeout(r, 300));
    const dataUrl = await chrome.tabs.captureVisibleTab({ format: 'jpeg', quality: 50 });
    return {
      action_id: actionId, success: true,
      result: { screenshot: dataUrl, format: 'jpeg' },
    };
  } catch (error: any) {
    return { action_id: actionId, success: false, error: `Screenshot failed: ${error.message}` };
  }
}

async function executeOcrPage(actionId: string): Promise<any> {
  const screenshot = await executeScreenshot(actionId);
  const textResult = await executeOnContentScript(`${actionId}_text`, 'extract_text', {
    target: 'body',
    target_type: 'body',
    max_length: 3000,
  });

  return {
    action_id: actionId,
    success: screenshot.success || textResult.success,
    result: {
      screenshot: screenshot.success ? screenshot.result?.screenshot : '',
      format: screenshot.result?.format || 'jpeg',
      extracted_text: textResult.success ? textResult.result?.text || '' : '',
      screenshot_error: screenshot.success ? '' : screenshot.error || 'screenshot unavailable',
      text_error: textResult.success ? '' : textResult.error || 'text extraction unavailable',
      note: 'OCR page bundle: screenshot for vision-capable models plus DOM text fallback.',
    },
    error: screenshot.success || textResult.success ? undefined : 'OCR page failed: screenshot and text extraction unavailable',
  };
}

async function executeGetTabs(actionId: string): Promise<any> {
  try {
    const tabs = await chrome.tabs.query({});
    return {
      action_id: actionId,
      success: true,
      result: {
        active_tab_id: agentTabId,
        tabs: tabs.map(tab => ({
          id: tab.id,
          active: tab.active,
          title: tab.title || '',
          url: tab.url || '',
          window_id: tab.windowId,
          status: tab.status,
        })),
      },
    };
  } catch (error: any) {
    return { action_id: actionId, success: false, error: `Get tabs failed: ${error.message}` };
  }
}

async function executeSwitchTab(actionId: string, params: any): Promise<any> {
  const tabId = Number(params.tab_id || params.id);
  if (!tabId) {
    return { action_id: actionId, success: false, error: 'tab_id is required' };
  }
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab.windowId !== undefined) {
      await chrome.windows.update(tab.windowId, { focused: true });
    }
    agentTabId = tabId;
    await chrome.storage.session.set({ agentTabId });
    return {
      action_id: actionId,
      success: true,
      result: { tab_id: tabId, title: tab.title || '', url: tab.url || '' },
    };
  } catch (error: any) {
    return { action_id: actionId, success: false, error: `Switch tab failed: ${error.message}` };
  }
}

async function executeCloseTab(actionId: string, params: any): Promise<any> {
  const tabId = Number(params.tab_id || params.id || agentTabId);
  if (!tabId) {
    return { action_id: actionId, success: false, error: 'tab_id is required' };
  }
  try {
    await chrome.tabs.remove(tabId);
    if (agentTabId === tabId) {
      agentTabId = null;
      await chrome.storage.session.remove('agentTabId');
    }
    return { action_id: actionId, success: true, result: { closed_tab_id: tabId } };
  } catch (error: any) {
    return { action_id: actionId, success: false, error: `Close tab failed: ${error.message}` };
  }
}

async function executeReloadPage(actionId: string): Promise<any> {
  if (agentTabId && !(await validateAgentTab())) {
    return { action_id: actionId, success: false, error: '标签页已关闭。请先使用 navigate 打开新页面。' };
  }
  if (!agentTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    agentTabId = tab?.id ?? null;
  }
  if (!agentTabId) return { action_id: actionId, success: false, error: '没有可用的标签页。' };

  try {
    await chrome.tabs.reload(agentTabId, { bypassCache: true });
    await waitForTabComplete(agentTabId, 10000);
    return { action_id: actionId, success: true, result: { tab_id: agentTabId, reloaded: true } };
  } catch (error: any) {
    return { action_id: actionId, success: false, error: `Reload failed: ${error.message}` };
  }
}

/** Check if the agent tab still exists. If not, reset agentTabId. */
async function validateAgentTab(): Promise<boolean> {
  if (!agentTabId) return false;
  try {
    await chrome.tabs.get(agentTabId);
    return true;
  } catch {
    console.log('[BG] Agent tab gone, resetting');
    agentTabId = null;
    return false;
  }
}

async function executeNavigate(actionId: string, params: any): Promise<any> {
  const url = params.url || '';
  if (!url) {
    return { action_id: actionId, success: false, error: 'URL is required' };
  }

  let fullUrl = url;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    fullUrl = 'https://' + url;
  }

  console.log('[BG] 🧭 Opening in new tab:', fullUrl);

  try {
    // Validate existing tab before reusing — if gone, create new
    if (agentTabId && (await validateAgentTab())) {
      await chrome.tabs.update(agentTabId, { url: fullUrl, active: true });
      await new Promise(r => setTimeout(r, 1000));
      return {
        action_id: actionId, success: true,
        result: { url: fullUrl, tab_id: agentTabId, message: `导航到 ${fullUrl}` },
      };
    }

    // First navigate: open new tab (Chrome uses current window by default)
    const newTab = await chrome.tabs.create({ url: fullUrl, active: false });
    agentTabId = newTab.id ?? null;
    await new Promise(r => setTimeout(r, 1500));
    if (newTab.id) await chrome.tabs.update(newTab.id, { active: true });
    return {
      action_id: actionId, success: true,
      result: { url: fullUrl, tab_id: newTab.id, message: `在新标签页打开 ${fullUrl}` },
    };
  } catch (error: any) {
    console.error('[BG] ❌ Navigate failed:', error.message);
    return { action_id: actionId, success: false, error: `Navigation failed: ${error.message}` };
  }
}

async function executeOnContentScript(actionId: string, actionType: string, params: any): Promise<any> {
  // Validate existing tab, fallback if gone
  if (agentTabId && !(await validateAgentTab())) {
    return { action_id: actionId, success: false, error: '标签页已关闭。请先使用 navigate 打开新页面。' };
  }
  // If no agent tab, try active tab
  if (!agentTabId) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id && !tab.url?.startsWith('chrome://')) {
      agentTabId = tab.id;
    } else {
      return { action_id: actionId, success: false, error: '没有可用的标签页。请先使用 navigate。' };
    }
  }
  const tabId = agentTabId;

  for (let retry = 0; retry < 5; retry++) {
    try {
      const result = await chrome.tabs.sendMessage(tabId, {
        type: 'EXECUTE_ACTION',
        payload: { action_id: actionId, action_type: actionType, params },
      });
      console.log('[BG] ✅ Content script result:', result?.success);
      return result;
    } catch (error: any) {
      const msg = error.message || String(error);
      console.warn(`[BG] Content script attempt ${retry + 1}/5 failed:`, msg);
      if (retry < 4) {
        await ensureContentScript(tabId);
        const delay = 1000 + retry * 1000;
        await new Promise(r => setTimeout(r, delay));
      } else {
        return {
          action_id: actionId, success: false,
          error: `Failed to reach page: ${msg}`,
        };
      }
    }
  }
  return { action_id: actionId, success: false, error: 'Max retries exceeded' };
}

async function ensureContentScript(tabId: number): Promise<void> {
  try {
    const manifest = chrome.runtime.getManifest();
    const scriptFiles = manifest.content_scripts?.[0]?.js || [];
    if (scriptFiles.length === 0) return;

    await chrome.scripting.executeScript({
      target: { tabId },
      files: scriptFiles,
    });
  } catch (bundleError) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          (globalThis as any).__browserAiAgentFallbackInjected = true;
        },
      });
    } catch (error) {
      console.warn('[BG] scripting fallback failed:', bundleError, error);
    }
  }
}

function waitForTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);

    function done() {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    }

    function listener(updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) {
      if (updatedTabId === tabId && changeInfo.status === 'complete') done();
    }

    chrome.tabs.onUpdated.addListener(listener);
  });
}

// ====================== WEBSOCKET =======================

function connectWebSocket(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  console.log('[BG] 🔌 Connecting to WebSocket:', WS_URL);

  try {
    ws = new WebSocket(WS_URL);
  } catch (error) {
    console.error('[BG] ❌ Failed to create WebSocket:', error);
    notifySidePanel({ type: 'status_update', content: { status: 'error', message: 'WebSocket 创建失败' } });
    scheduleReconnect();
    return;
  }

  ws.onopen = () => {
    console.log('[BG] ✅ WebSocket connected!');
    reconnectAttempts = 0;
    wsConnected = true;

    // Start ping to keep connection alive
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'ping' }));
      }
    }, PING_INTERVAL);

    sendWSMessage({ type: 'connect', session_id: sessionId });
    notifySidePanel({ type: 'status_update', content: { status: 'connected', message: '🟢 后端已连接' } });
  };

  ws.onmessage = async (event) => {
    try {
      const msg: WSMessage = JSON.parse(event.data);
      console.log('[BG] 📩 WS:', msg.type);

      if (msg.type === 'status_update' && msg.content?.session_id) {
        sessionId = msg.content.session_id;
        chrome.storage.local.set({ sessionId });
        notifySidePanel(msg);
        return;
      }

      // --- AGENT ACTION: Execute ---
      if (msg.type === 'agent_action' && msg.content) {
        const action = msg.content;
        console.log('[BG] ⚡ Action:', action.action_type, JSON.stringify(action.params).slice(0, 100));
        notifySidePanel(msg);

        const result = await executeAgentAction(action);
        sendWSMessage({ type: 'action_result', content: result });
        return;
      }

      notifySidePanel(msg);
    } catch (error) {
      console.error('[BG] ❌ WS parse error:', error);
    }
  };

  ws.onclose = (event) => {
    console.log('[BG] 🔌 WS closed:', event.code);
    ws = null;
    wsConnected = false;
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    notifySidePanel({ type: 'status_update', content: { status: 'disconnected', message: `断开，重连中...` } });
    scheduleReconnect();
  };

  ws.onerror = () => {
    console.error('[BG] ❌ WS error — 后端是否启动?');
    wsConnected = false;
  };
}

function scheduleReconnect(): void {
  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    console.error('[BG] ❌ Max reconnects reached');
    notifySidePanel({ type: 'status_update', content: { status: 'error', message: '❌ 无法连接后端。请确认已运行: uvicorn main:app --port 8000' } });
    return;
  }
  const delay = Math.min(RECONNECT_BASE_DELAY * Math.pow(1.5, reconnectAttempts), 30000);
  reconnectAttempts++;
  console.log(`[BG] ⏳ Reconnect ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} in ${delay}ms`);
  notifySidePanel({ type: 'status_update', content: { status: 'connecting', message: `⏳ 重连 ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}` } });
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(connectWebSocket, delay);
}

function sendWSMessage(msg: WSMessage): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    console.warn('[BG] ⚠️ WS not open, cannot send:', msg.type);
    return false;
  }
  try { ws.send(JSON.stringify(msg)); return true; }
  catch (e) { console.error('[BG] ❌ WS send error:', e); return false; }
}

// ====================== SIDE PANEL <-> BG COMMUNICATION ======================

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'sidepanel') {
    console.log('[BG] 📱 Side panel connected via port');
    sidePanelPort = port;

    // Immediately sync current status
    const initMsg = wsConnected
      ? { type: 'status_update' as const, content: { status: 'connected', message: '🟢 后端已连接' } }
      : { type: 'status_update' as const, content: { status: 'connecting', message: '⏳ 连接后端中...' } };
    try { port.postMessage(initMsg); } catch (e) { /* ignore */ }

    if (sessionId) {
      try { port.postMessage({ type: 'status_update', content: { session_id: sessionId } }); } catch (e) { /* ignore */ }
    }

    chrome.storage.local.get('sessionId', (data) => {
      if (data.sessionId) sessionId = data.sessionId;
      connectWebSocket();
    });

    port.onMessage.addListener((msg: WSMessage) => {
      console.log('[BG] 📱 Side panel msg:', msg.type);
      if (msg.type === 'user_task') {
        const sent = sendWSMessage(msg);
        if (!sent) {
          try {
            port.postMessage({ type: 'status_update', content: { status: 'error', message: '❌ 无法发送任务：后端未连接' } });
          } catch (e) { /* ignore */ }
        }
      } else if (msg.type === 'user_response') {
        // User answered an agent question — forward as action_result
        console.log('[BG] 📤 User response, forwarding to backend');
        sendWSMessage({
          type: 'action_result',
          content: {
            action_id: msg.content?.action_id || '',
            success: true,
            result: { answer: msg.content?.answer || '' },
          },
        });
      } else if (msg.type === 'restore_session') {
        // Forward conversation history to backend
        console.log('[BG] Restoring session with messages:', msg.content?.messages?.length);
        sendWSMessage(msg);
      } else if (msg.type === 'new_conversation') {
        // Reset agent tab so next navigate opens a fresh one
        agentTabId = null;
        chrome.storage.session.remove('agentTabId');
        sendWSMessage(msg);
        console.log('[BG] 🆕 New conversation — agent tab reset');
      } else if (msg.type === 'cancel_task') {
        sendWSMessage(msg);
      }
    });

    port.onDisconnect.addListener(() => {
      console.log('[BG] 📱 Side panel disconnected');
      sidePanelPort = null;
    });
  }
});

function notifySidePanel(msg: WSMessage): void {
  if (sidePanelPort) {
    try { sidePanelPort.postMessage(msg); }
    catch (e) { sidePanelPort = null; }
  }
}

// ====================== LIFECYCLE ======================

connectWebSocket();

chrome.runtime.onInstalled.addListener(() => {
  console.log('[BG] 🎉 Extension installed');
  if (chrome.sidePanel) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
  chrome.contextMenus.create({
    id: 'open-side-panel',
    title: '🤖 Open Browser AI Agent',
    contexts: ['page', 'action'],
  });
  // Create keep-alive alarm (fires every 10s)
  chrome.alarms.create('keepalive', { periodInMinutes: 1 / 6 }); // 10 seconds
  console.log('[BG] 📋 Context menu + alarm created');
});

// Keep-alive via chrome.alarms (more reliable than setInterval in MV3)
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'keepalive') {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      connectWebSocket();
    }
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'open-side-panel' && tab?.windowId !== undefined) {
    if (chrome.sidePanel) {
      chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
        chrome.tabs.create({ url: 'http://localhost:8000' });
      });
    } else {
      chrome.tabs.create({ url: 'http://localhost:8000' });
    }
  }
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.windowId !== undefined && chrome.sidePanel) {
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {
      chrome.tabs.create({ url: 'http://localhost:8000' });
    });
  }
});

console.log('[BG] ✅ Background worker ready');
