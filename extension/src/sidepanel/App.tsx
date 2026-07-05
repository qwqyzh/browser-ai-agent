import React from 'react';
import { useWebSocket } from './hooks/useWebSocket';
import StatusBadge from './components/StatusBadge';
import TaskInput from './components/TaskInput';
import MessageList from './components/MessageList';
import HistoryPanel from './components/HistoryPanel';

const App: React.FC = () => {
  const {
    status, messages, steps, isRunning, pendingQuestion,
    history, showHistory, toggleHistory, loadConversation, deleteHistoryEntry, newConversation,
    sendTask, sendAnswer, cancelTask, clearMessages,
    uploadedFiles, addUploadedFile, removeUploadedFile,
  } = useWebSocket();

  return (
    <div className="flex flex-col h-screen bg-gray-50 relative">
      {/* Header */}
      <header className="flex-shrink-0 bg-white border-b border-gray-200 px-4 py-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-lg font-bold text-gray-900 flex items-center gap-2">
              <span className="text-xl">🤖</span>
              Browser AI Agent
            </h1>
            <p className="text-xs text-gray-500 mt-0.5">AI 驱动的浏览器智能助手</p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={newConversation}
              className="px-2 py-1 text-xs text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
              title="开启新对话"
            >
              ＋
            </button>
            <button
              onClick={toggleHistory}
              className={`px-2 py-1 text-xs rounded-md transition-colors ${
                showHistory ? 'bg-blue-100 text-blue-700' : 'text-gray-500 hover:text-gray-700 hover:bg-gray-100'
              }`}
              title="对话历史"
            >
              📋
            </button>
            <StatusBadge status={status} />
          </div>
        </div>
      </header>

      {/* History Panel Overlay */}
      <HistoryPanel
        history={history}
        visible={showHistory}
        onClose={toggleHistory}
        onLoad={loadConversation}
        onDelete={deleteHistoryEntry}
      />

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-h-0">
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <MessageList messages={messages} />
        </div>
      </div>

      {/* Uploaded Files */}
      {uploadedFiles.length > 0 && (
        <div className="flex-shrink-0 px-4 py-2 border-t border-gray-100 bg-gray-50">
          {uploadedFiles.map((f, i) => (
            <div key={i} className="inline-flex items-center gap-1 mr-2 mb-1 px-2 py-1 bg-blue-50 border border-blue-200 rounded text-xs">
              <span className="text-blue-700 truncate max-w-[120px]">{f.name}</span>
              <button onClick={() => removeUploadedFile(i)} className="text-gray-400 hover:text-red-500 ml-1">×</button>
            </div>
          ))}
        </div>
      )}

      {/* Input Area */}
      <div className="flex-shrink-0 border-t border-gray-200 bg-white p-4">
        <TaskInput
          onSend={sendTask}
          onFile={addUploadedFile}
          onCancel={cancelTask}
          onClear={clearMessages}
          isRunning={isRunning}
          disabled={status.status !== 'connected'}
          pendingQuestion={pendingQuestion}
          onAnswer={sendAnswer}
        />
      </div>
    </div>
  );
};

export default App;
