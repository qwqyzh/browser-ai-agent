/** Hook for communicating with the backend via the background service worker. */
import { useState, useEffect, useCallback, useRef } from 'react';
import type { WSMessage, WSMessageType } from '../../shared/messages';
import type { ConnectionStatus, Step, ChatMessage } from '../types';

// ---- Persistent History Types ----
export interface HistoryEntry {
  id: string;
  task: string;
  summary: string;
  stepsCount: number;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt?: number;
}

const STORAGE_KEY = 'browser_ai_agent_history';
const MAX_HISTORY = 50;

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** Extract a short title from the first user message. */
function extractTitle(firstUserMessage: string): string {
  // Remove common prefixes
  let text = firstUserMessage
    .replace(/^(帮我|请|麻烦|帮忙|帮我搜索|搜索|查找|打开|访问|浏览)\s*/g, '')
    .trim();
  // Truncate to ~20 chars
  if (text.length > 20) {
    text = text.slice(0, 20) + '...';
  }
  return text || firstUserMessage.slice(0, 20);
}

async function loadHistory(): Promise<HistoryEntry[]> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return result[STORAGE_KEY] || [];
  } catch {
    return [];
  }
}

async function saveHistory(history: HistoryEntry[]): Promise<void> {
  try {
    const trimmed = history.slice(-MAX_HISTORY);
    await chrome.storage.local.set({ [STORAGE_KEY]: trimmed });
  } catch { /* ignore */ }
}

// ---- Hook ----
interface UseWebSocketReturn {
  status: ConnectionStatus;
  messages: ChatMessage[];
  steps: Step[];
  isRunning: boolean;
  pendingQuestion: { question: string; context: string; actionId: string } | null;
  history: HistoryEntry[];
  showHistory: boolean;
  toggleHistory: () => void;
  loadConversation: (entry: HistoryEntry) => void;
  deleteHistoryEntry: (entryId: string) => void;
  newConversation: () => void;
  sendTask: (task: string) => void;
  sendAnswer: (answer: string) => void;
  cancelTask: () => void;
  clearMessages: () => void;
  uploadedFiles: { name: string; content: string }[];
  addUploadedFile: (f: { name: string; content: string }) => void;
  removeUploadedFile: (index: number) => void;
}

export function useWebSocket(): UseWebSocketReturn {
  const [status, setStatus] = useState<ConnectionStatus>({
    status: 'connecting', message: '⏳ 正在连接后端...',
  });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<{
    question: string; context: string; actionId: string;
  } | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState<{ name: string; content: string }[]>([]);
  const addUploadedFile = useCallback((f: { name: string; content: string }) => {
    setUploadedFiles(prev => [...prev, f]);
  }, []);
  const removeUploadedFile = useCallback((index: number) => {
    setUploadedFiles(prev => prev.filter((_, i) => i !== index));
  }, []);
  const portRef = useRef<chrome.runtime.Port | null>(null);
  const stepsRef = useRef<Step[]>([]);
  const currentTaskRef = useRef<string>('');
  const firstUserMsgRef = useRef<string>('');
  const messagesForHistoryRef = useRef<ChatMessage[]>([]);
  const currentHistoryIdRef = useRef<string>('');
  const loadedHistoryRef = useRef<ChatMessage[] | null>(null);  // History loaded from past conversation

  // Load history from local storage on mount
  useEffect(() => {
    loadHistory().then(setHistory);
  }, []);

  // Sync current entry to storage
  const syncCurrentEntry = (partial: Partial<HistoryEntry>) => {
    const entryId = currentHistoryIdRef.current;
    if (!entryId) return;

    const messagesToSave = messagesForHistoryRef.current.slice(-200);
    const updatedAt = Date.now();

    setHistory(prev => {
      let found = false;
      const updated = prev.map(e =>
        e.id === entryId
          ? (() => {
              found = true;
              return { ...e, ...partial, messages: messagesToSave, updatedAt };
            })()
          : e
      );

      if (!found) {
        const firstUser = messagesToSave.find(m => m.role === 'user')?.content
          || currentTaskRef.current
          || firstUserMsgRef.current
          || '新对话';
        updated.push({
          id: entryId,
          task: extractTitle(firstUser),
          summary: '',
          stepsCount: stepsRef.current.length,
          messages: messagesToSave,
          createdAt: updatedAt,
          updatedAt,
          ...partial,
        });
      }

      const trimmed = updated.slice(-MAX_HISTORY);
      saveHistory(trimmed);
      return trimmed;
    });
  };

  // Helper to add a message (also tracks for history)
  const addMessage = (role: ChatMessage['role'], content: string) => {
    const msg: ChatMessage = {
      id: generateId(),
      role,
      content,
      timestamp: Date.now(),
    };
    messagesForHistoryRef.current = [...messagesForHistoryRef.current, msg];
    setMessages(prev => [...prev, msg]);
    // Update history entry with latest messages
    syncCurrentEntry({});
  };

  const addStep = (step: Step) => {
    stepsRef.current = [...stepsRef.current.filter(s => s.index !== step.index), step];
    setSteps([...stepsRef.current]);
  };

  // Connect to background worker
  useEffect(() => {
    console.log('[SidePanel] Connecting to background...');
    let port: chrome.runtime.Port;

    function doConnect() {
      try {
        port = chrome.runtime.connect({ name: 'sidepanel' });
        portRef.current = port;

        port.onMessage.addListener((msg: WSMessage) => {
          handleMessage(msg);
        });

        port.onDisconnect.addListener(() => {
          portRef.current = null;
          setStatus({ status: 'disconnected', message: '后台断开，重连中...' });
          setTimeout(doConnect, 2000);
        });
      } catch (e) {
        console.error('[SidePanel] Connect failed:', e);
        setTimeout(doConnect, 3000);
      }
    }

    doConnect();
    return () => {
      // Persist the current conversation on close, including resumed history entries.
      const entryId = currentHistoryIdRef.current;
      const messagesToSave = messagesForHistoryRef.current.slice(-200);
      if (entryId && messagesToSave.length > 0) {
        chrome.storage.local.get(STORAGE_KEY).then(result => {
          const existing: HistoryEntry[] = result[STORAGE_KEY] || [];
          let found = false;
          const updatedAt = Date.now();
          const updated = existing.map(e =>
            e.id === entryId
              ? (() => {
                  found = true;
                  return {
                    ...e,
                    summary: e.summary || '对话中断',
                    stepsCount: stepsRef.current.length || e.stepsCount,
                    messages: messagesToSave,
                    updatedAt,
                  };
                })()
              : e
          );
          if (!found) {
            const firstUser = messagesToSave.find(m => m.role === 'user')?.content
              || currentTaskRef.current
              || firstUserMsgRef.current
              || '新对话';
            updated.push({
              id: entryId,
              task: extractTitle(firstUser),
              summary: '对话中断',
              stepsCount: stepsRef.current.length,
              messages: messagesToSave,
              createdAt: updatedAt,
              updatedAt,
            });
          }
          chrome.storage.local.set({ [STORAGE_KEY]: updated.slice(-MAX_HISTORY) });
        });
      }
      try { port?.disconnect(); } catch (e) { /* */ }
    };
  }, []);

  function handleMessage(msg: WSMessage) {
    const msgType = msg.type as WSMessageType;

    switch (msgType) {
      case 'status_update': {
        const content = msg.content;
        if (typeof content === 'object' && content?.status) {
          const statusMap: Record<string, ConnectionStatus> = {
            connected: { status: 'connected', message: content.message || '🟢 已连接' },
            disconnected: { status: 'disconnected', message: content.message || '🔴 已断开' },
            connecting: { status: 'connecting', message: content.message || '⏳ 连接中...' },
            error: { status: 'error', message: content.message || '❌ 错误' },
          };
          setStatus(statusMap[content.status] || statusMap.error);
        } else if (typeof content === 'string' && content.includes('取消')) {
          setIsRunning(false);
        }
        break;
      }

      case 'agent_action': {
        const action = msg.content;
        const desc = (action?.description || '执行操作').slice(0, 60);
        addMessage('action', desc);
        if (msg.step_index !== undefined) {
          addStep({ index: msg.step_index, type: 'action', description: desc, status: 'running', timestamp: Date.now() });
        }
        break;
      }

      case 'task_complete': {
        setIsRunning(false);
        const content = msg.content;
        const summary = (typeof content === 'object' && content?.summary) ? content.summary : '任务完成';
        addMessage('agent', summary);
        // Finalize history entry with summary
        syncCurrentEntry({ summary: summary.slice(0, 100), stepsCount: stepsRef.current.length });
        break;
      }

      case 'task_error': {
        setIsRunning(false);
        const errorMsg = typeof msg.content === 'string' ? msg.content : '任务执行失败';
        addMessage('system', errorMsg);
        break;
      }

      case 'confirmation_request': {
        const q = msg.content;
        if (q && typeof q === 'object' && q.question) {
          setPendingQuestion({ question: q.question, context: q.context || '', actionId: q.action_id || '' });
          addMessage('system', `🤔 ${q.question}`);
        }
        break;
      }
    }
  }

  const sendTask = useCallback((task: string) => {
    if (!task.trim()) return;
    console.log('[SidePanel] Task:', task.slice(0, 80));

    setIsRunning(true);
    stepsRef.current = [];
    setSteps([]);
    currentTaskRef.current = task;
    if (!firstUserMsgRef.current) firstUserMsgRef.current = task;

    // First message: save this conversation to history immediately
    if (!currentHistoryIdRef.current) {
      const entryId = generateId();
      const now = Date.now();
      currentHistoryIdRef.current = entryId;
      const entry: HistoryEntry = {
        id: entryId, task: extractTitle(task),
        summary: '', stepsCount: 0, messages: [], createdAt: now, updatedAt: now,
      };
      setHistory(prev => {
        const updated = [...prev, entry].slice(-MAX_HISTORY);
        saveHistory(updated);
        return updated;
      });
    }
    addMessage('user', task);

    // Attach uploaded files to the task
    let taskWithFile = task;
    if (uploadedFiles.length > 0) {
      const fileTexts = uploadedFiles.map(f =>
        `[文件: ${f.name}]\n${f.content.slice(0, 3000)}`
      ).join('\n---\n');
      taskWithFile = `${fileTexts}\n\n用户任务: ${task}`;
      setUploadedFiles([]);
    }

    // If continuing a loaded conversation, send history with the task
    if (loadedHistoryRef.current) {
      portRef.current?.postMessage({
        type: 'user_task', content: taskWithFile, task: taskWithFile,
        history: loadedHistoryRef.current.slice(-100),
      });
      loadedHistoryRef.current = null;
    } else {
      portRef.current?.postMessage({ type: 'user_task', content: taskWithFile, task: taskWithFile });
    }
  }, [uploadedFiles]);

  const sendAnswer = useCallback((answer: string) => {
    if (!pendingQuestion || !portRef.current) return;
    portRef.current.postMessage({
      type: 'user_response',
      content: { action_id: pendingQuestion.actionId, answer },
    });
    addMessage('user', answer);
    setPendingQuestion(null);
  }, [pendingQuestion]);

  const cancelTask = useCallback(() => {
    portRef.current?.postMessage({ type: 'cancel_task' });
    setIsRunning(false);
  }, []);

  const clearMessages = useCallback(() => {
    setMessages([]);
    stepsRef.current = [];
    setSteps([]);
    messagesForHistoryRef.current = [];
    currentTaskRef.current = '';
    firstUserMsgRef.current = '';
    currentHistoryIdRef.current = '';
    loadedHistoryRef.current = null;
  }, []);

  const toggleHistory = useCallback(() => {
    setShowHistory(prev => !prev);
    // Reload from storage when opening
    if (!showHistory) loadHistory().then(setHistory);
  }, [showHistory]);

  const loadConversation = useCallback((entry: HistoryEntry) => {
    setMessages(entry.messages);
    messagesForHistoryRef.current = [...entry.messages];
    loadedHistoryRef.current = entry.messages;  // Save for next sendTask
    currentHistoryIdRef.current = entry.id;
    currentTaskRef.current = entry.task;
    const firstUser = entry.messages.find(m => m.role === 'user');
    firstUserMsgRef.current = firstUser?.content || entry.task;
    stepsRef.current = [];
    setSteps([]);
    setIsRunning(false);
    setPendingQuestion(null);
    setShowHistory(false);
  }, []);

  const deleteHistoryEntry = useCallback(async (entryId: string) => {
    const updated = history.filter(e => e.id !== entryId);
    setHistory(updated);
    await saveHistory(updated);
    if (currentHistoryIdRef.current === entryId) {
      setMessages([]);
      stepsRef.current = [];
      setSteps([]);
      messagesForHistoryRef.current = [];
      currentTaskRef.current = '';
      firstUserMsgRef.current = '';
      currentHistoryIdRef.current = '';
      loadedHistoryRef.current = null;
      setPendingQuestion(null);
    }
  }, [history]);

  const newConversation = useCallback(() => {
    // Cancel running task and notify background
    portRef.current?.postMessage({ type: 'cancel_task' });
    portRef.current?.postMessage({ type: 'new_conversation' });
    // Reset frontend state
    setMessages([]);
    stepsRef.current = [];
    setSteps([]);
    messagesForHistoryRef.current = [];
    currentTaskRef.current = '';
    firstUserMsgRef.current = '';
    currentHistoryIdRef.current = '';
    loadedHistoryRef.current = null;
    setUploadedFiles([]);
    setIsRunning(false);
    setPendingQuestion(null);
    setShowHistory(false);
  }, [isRunning]);

  return {
    status, messages, steps, isRunning, pendingQuestion,
    history, showHistory, toggleHistory, loadConversation, deleteHistoryEntry, newConversation,
    sendTask, sendAnswer, cancelTask, clearMessages,
    uploadedFiles, addUploadedFile, removeUploadedFile,
  };
}
