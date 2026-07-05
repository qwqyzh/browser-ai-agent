import React, { useEffect, useRef } from 'react';
import type { ChatMessage } from '../types';

interface Props {
  messages: ChatMessage[];
}

const roleStyles: Record<string, { container: string; icon: string; text: string }> = {
  user: {
    container: 'bg-blue-600 text-white self-end ml-8',
    icon: '',
    text: 'text-white',
  },
  agent: {
    container: 'bg-white border border-gray-200 self-start mr-4 shadow-sm',
    icon: '',
    text: 'text-gray-800',
  },
  action: {
    container: 'bg-transparent self-center mx-4',
    icon: '',
    text: 'text-gray-400 text-xs',
  },
  system: {
    container: 'bg-red-50 border border-red-200 self-center mx-8',
    icon: '',
    text: 'text-red-600 text-xs',
  },
};

const MessageList: React.FC<Props> = ({ messages }) => {
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  if (messages.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-gray-400 space-y-3">
        <div className="text-5xl">🤖</div>
        <p className="text-sm font-medium">Browser AI Agent 已就绪</p>
        <p className="text-xs">输入自然语言任务，我将为你操控浏览器 🚀</p>
        <div className="text-xs text-gray-300 mt-4 space-y-1">
          <p>试试这些：</p>
          <p>• 打开百度搜索今天的天气</p>
          <p>• 打开GitHub看trending项目</p>
          <p>• 访问知乎搜索AI话题</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {messages.map((msg) => {
        const style = roleStyles[msg.role] || roleStyles.system;
        return (
          <div
            key={msg.id}
            className={`max-w-[85%] rounded-lg px-3 py-2 text-sm animate-fade-in ${style.container}`}
          >
            <span className={style.text}>{msg.content}</span>
          </div>
        );
      })}
      <div ref={bottomRef} />
    </div>
  );
};

export default MessageList;
