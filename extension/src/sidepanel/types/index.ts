/** Frontend-specific types for the side panel. */

export interface Step {
  index: number;
  type: 'thinking' | 'action' | 'complete' | 'error';
  description: string;
  status: 'pending' | 'running' | 'completed' | 'error';
  detail?: any;
  timestamp: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent' | 'system' | 'action' | 'thought';
  content: string;
  timestamp: number;
  steps?: Step[];
}

export interface ConnectionStatus {
  status: 'connecting' | 'connected' | 'disconnected' | 'error';
  message: string;
}

export interface TaskState {
  isRunning: boolean;
  currentTask: string;
  steps: Step[];
  totalSteps: number;
}
