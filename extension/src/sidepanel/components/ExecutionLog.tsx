import React from 'react';
import type { Step } from '../types';

interface Props {
  steps: Step[];
  isRunning: boolean;
}

const typeIcons: Record<string, string> = {
  thinking: '🤔',
  action: '⚡',
  complete: '✅',
  error: '❌',
};

const statusClasses: Record<string, string> = {
  pending: 'step-pending',
  running: 'step-running',
  completed: 'step-completed',
  error: 'step-error',
};

const ExecutionLog: React.FC<Props> = ({ steps, isRunning }) => {
  return (
    <div className="px-3 py-2">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold text-gray-700 uppercase tracking-wide">
          📋 执行日志
        </h3>
        {isRunning && (
          <span className="text-xs text-blue-600 flex items-center gap-1">
            <span className="animate-spin">⏳</span>
            执行中...
          </span>
        )}
      </div>
      <div className="space-y-1">
        {steps.map((step) => (
          <div
            key={step.index}
            className={`flex items-start gap-2 px-2 py-1.5 rounded text-xs ${statusClasses[step.status] || ''}`}
          >
            <span className="flex-shrink-0 mt-0.5">
              {typeIcons[step.type] || '•'}
            </span>
            <div className="flex-1 min-w-0">
              <span className="text-gray-800 break-words">{step.description}</span>
              {step.detail?.result && (
                <span className="block text-gray-500 mt-0.5 truncate">
                  结果: {typeof step.detail.result === 'string'
                    ? step.detail.result.slice(0, 100)
                    : JSON.stringify(step.detail.result).slice(0, 100)}
                </span>
              )}
              {step.detail?.error && (
                <span className="block text-red-500 mt-0.5 truncate">
                  错误: {step.detail.error}
                </span>
              )}
            </div>
            <span className={`flex-shrink-0 w-2 h-2 rounded-full mt-1 ${
              step.status === 'running' ? 'bg-blue-500 animate-pulse-dot' :
              step.status === 'completed' ? 'bg-green-500' :
              step.status === 'error' ? 'bg-red-500' : 'bg-gray-300'
            }`} />
          </div>
        ))}
      </div>
    </div>
  );
};

export default ExecutionLog;
