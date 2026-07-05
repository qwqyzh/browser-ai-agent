import React from 'react';
import type { ConnectionStatus } from '../types';

interface Props {
  status: ConnectionStatus;
}

const statusConfig = {
  connecting: { color: 'bg-yellow-100 text-yellow-800', dot: 'bg-yellow-400', label: '连接中' },
  connected: { color: 'bg-green-100 text-green-800', dot: 'bg-green-500', label: '已连接' },
  disconnected: { color: 'bg-red-100 text-red-800', dot: 'bg-red-500', label: '已断开' },
  error: { color: 'bg-red-100 text-red-800', dot: 'bg-red-600', label: '错误' },
};

const StatusBadge: React.FC<Props> = ({ status }) => {
  const config = statusConfig[status.status] || statusConfig.disconnected;

  return (
    <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${config.color}`}>
      <span className={`w-2 h-2 rounded-full ${config.dot} ${status.status === 'connecting' ? 'animate-pulse-dot' : ''}`} />
      {config.label}
    </div>
  );
};

export default StatusBadge;
