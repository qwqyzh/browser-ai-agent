import React, { useState, useRef, useEffect } from 'react';

interface Props {
  onSend: (task: string) => void;
  onCancel: () => void;
  onClear: () => void;
  isRunning: boolean;
  disabled: boolean;
  pendingQuestion?: { question: string; context: string; actionId: string } | null;
  onAnswer?: (answer: string) => void;
  onFile?: (file: { name: string; content: string }) => void;
}

const EXAMPLE_TASKS = [
  '打开百度首页，搜索"今天天气"',
  '打开GitHub，搜索React，找到stars最多的项目',
  '打开知乎，搜索"人工智能发展趋势"',
];

const TaskInput: React.FC<Props> = ({ onSend, onCancel, onClear, isRunning, disabled, pendingQuestion, onAnswer, onFile }) => {
  const [input, setInput] = useState('');
  const [answerInput, setAnswerInput] = useState('');
  const [showExamples, setShowExamples] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const answerRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !onFile) return;
    try {
      const text = await file.text();
      onFile({ name: file.name, content: text });
    } catch {
      onFile({ name: file.name, content: `[二进制文件: ${file.name}]` });
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Focus answer input when question appears
  useEffect(() => {
    if (pendingQuestion && answerRef.current) {
      answerRef.current.focus();
    }
  }, [pendingQuestion]);

  useEffect(() => {
    if (!isRunning && inputRef.current) {
      inputRef.current.focus();
    }
  }, [isRunning]);

  const handleSubmit = () => {
    const task = input.trim();
    if (!task || isRunning || disabled) return;
    onSend(task);
    setInput('');
    setShowExamples(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleExampleClick = (task: string) => {
    setInput(task);
    setShowExamples(false);
  };

  const handleAnswer = () => {
    if (!answerInput.trim() || !onAnswer) return;
    onAnswer(answerInput.trim());
    setAnswerInput('');
  };

  // ---- Pending Question Dialog ----
  if (pendingQuestion) {
    return (
      <div className="space-y-2">
        <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 animate-fade-in">
          <p className="text-sm font-medium text-amber-900 mb-1">🤔 Agent 需要你的输入</p>
          <p className="text-sm text-amber-800 mb-2">{pendingQuestion.question}</p>
        </div>
        <div className="flex gap-2">
          <input
            ref={answerRef}
            type="text"
            value={answerInput}
            onChange={(e) => setAnswerInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAnswer()}
            placeholder="输入你的回答..."
            className="flex-1 rounded-lg border border-amber-300 px-3 py-2 text-sm
                       focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
          />
          <button
            onClick={handleAnswer}
            disabled={!answerInput.trim()}
            className="px-4 py-2 bg-amber-600 text-white rounded-lg text-sm font-medium
                       hover:bg-amber-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors"
          >
            回复
          </button>
          <button
            onClick={() => {
              if (onAnswer) onAnswer('跳过');
            }}
            className="px-3 py-2 text-xs text-gray-500 hover:text-gray-700"
          >
            跳过
          </button>
        </div>
      </div>
    );
  }

  // ---- Normal Task Input ----
  return (
    <div className="space-y-2">
      {/* Examples button */}
      {!isRunning && (
        <button
          onClick={() => setShowExamples(!showExamples)}
          className="text-xs text-blue-600 hover:text-blue-800 underline"
        >
          {showExamples ? '收起示例' : '📋 查看示例任务'}
        </button>
      )}

      {/* Example tasks */}
      {showExamples && (
        <div className="space-y-1 animate-fade-in">
          {EXAMPLE_TASKS.map((task, i) => (
            <button
              key={i}
              onClick={() => handleExampleClick(task)}
              className="block w-full text-left text-xs text-gray-600 bg-gray-50 hover:bg-gray-100 rounded px-3 py-2 border border-gray-200 transition-colors"
            >
              💡 {task}
            </button>
          ))}
        </div>
      )}

      {/* File upload (hidden input) */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".txt,.csv,.json,.md,.pdf,.docx,.html,.xml"
        onChange={handleFile}
        className="hidden"
      />

      {/* Input area */}
      <div className="flex gap-2">
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={isRunning || disabled}
          className="self-end mb-1 px-2 py-2 text-gray-400 hover:text-gray-600 hover:bg-gray-100 rounded-lg transition-colors disabled:opacity-30"
          title="上传文件"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21.44 11.05l-9.19 9.19a6 6 0 01-8.49-8.49l9.19-9.19a4 4 0 015.66 5.66l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48"/></svg>
        </button>
        <textarea
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            disabled
              ? '等待后端连接...'
              : isRunning
              ? '任务执行中...'
              : '输入你想让我做的事情，例如：打开百度搜索...'
          }
          disabled={isRunning || disabled}
          rows={2}
          className="flex-1 resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm
                     placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500
                     focus:border-transparent disabled:bg-gray-100 disabled:text-gray-400"
        />

        <div className="flex flex-col gap-1">
          {isRunning ? (
            <button
              onClick={onCancel}
              className="px-4 py-2 bg-red-500 text-white rounded-lg text-sm font-medium
                         hover:bg-red-600 transition-colors whitespace-nowrap"
            >
              ⏹ 停止
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={!input.trim() || disabled}
              className="px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium
                         hover:bg-blue-700 disabled:bg-gray-300 disabled:cursor-not-allowed
                         transition-colors whitespace-nowrap"
            >
              ▶ 执行
            </button>
          )}
          <button
            onClick={onClear}
            className="px-4 py-1 text-xs text-gray-500 hover:text-gray-700 transition-colors"
          >
            清空
          </button>
        </div>
      </div>

      {/* Status hint */}
      {disabled && (
        <p className="text-xs text-amber-600 flex items-center gap-1">
          ⚠️ 请先启动后端服务 (cd backend && uvicorn main:app --port 8000)
        </p>
      )}
    </div>
  );
};

export default TaskInput;
