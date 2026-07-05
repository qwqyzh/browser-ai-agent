import React from 'react';
import type { HistoryEntry } from '../hooks/useWebSocket';

interface Props {
  history: HistoryEntry[];
  visible: boolean;
  onClose: () => void;
  onLoad: (entry: HistoryEntry) => void;
  onDelete: (entryId: string) => void;
}

const HistoryPanel: React.FC<Props> = ({ history, visible, onClose, onLoad, onDelete }) => {
  if (!visible) return null;

  return (
    <div className="absolute inset-0 z-20 bg-white flex flex-col">
      <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 bg-gray-50">
        <h2 className="text-sm font-semibold text-gray-800">📋 对话历史 ({history.length})</h2>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-lg leading-none px-1">✕</button>
      </div>

      <div className="flex-1 overflow-y-auto">
        {history.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-gray-400">
            <span className="text-3xl mb-2">📭</span>
            <p className="text-xs">暂无历史记录</p>
            <p className="text-xs mt-1 text-gray-300">完成对话后将自动保存在本地</p>
          </div>
        ) : (
          [...history]
            .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt))
            .map((entry) => (
            <div
              key={entry.id}
              className="flex items-start px-4 py-3 hover:bg-blue-50 transition-colors border-b border-gray-50 group"
            >
              <button
                onClick={() => onLoad(entry)}
                className="flex-1 text-left min-w-0"
              >
                <p className="text-sm text-gray-800 font-medium truncate">{entry.task}</p>
                <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{entry.summary}</p>
                <div className="flex items-center gap-3 mt-1.5 text-xs text-gray-400">
                  <span>{entry.stepsCount} 步</span>
                  <span>{entry.messages.length} 条消息</span>
                  <span>{new Date(entry.updatedAt || entry.createdAt).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                </div>
              </button>
              <button
                onClick={(e) => { e.stopPropagation(); onDelete(entry.id); }}
                className="flex-shrink-0 ml-2 mt-1 px-1.5 py-0.5 text-xs text-gray-300 hover:text-red-500 hover:bg-red-50 rounded opacity-0 group-hover:opacity-100 transition-all"
                title="删除"
              >
                🗑
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default HistoryPanel;
