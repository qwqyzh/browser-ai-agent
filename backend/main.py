"""Browser AI Agent — FastAPI Backend Server.

Provides WebSocket endpoint for real-time communication with the browser extension,
REST endpoints for health checks, and a web-based debug dashboard.
"""
from __future__ import annotations

import json
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse

from config import config
from ws.handler import handle_websocket, conn_manager
from memory.session import session_manager

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan — startup and shutdown."""
    logger.info(f"Starting Browser AI Agent backend on {config.HOST}:{config.PORT}")
    logger.info(f"LLM Model: {config.LLM_MODEL}")
    logger.info(f"LLM Base URL: {config.DEEPSEEK_BASE_URL}")
    yield
    session_manager.cleanup_expired()
    logger.info("Browser AI Agent backend shutting down")


app = FastAPI(
    title="Browser AI Agent",
    description="Backend service for browser AI agent extension",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ====================== Web Dashboard ======================

DASHBOARD_HTML = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Browser AI Agent - Dashboard</title>
<style>
  :root {
    --bg: #f8fafc; --card: #ffffff; --text: #1e293b; --text2: #64748b;
    --border: #e2e8f0; --blue: #3b82f6; --green: #22c55e; --red: #ef4444;
    --amber: #f59e0b; --purple: #8b5cf6; --radius: 12px;
  }
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; }
  .container { max-width: 900px; margin: 0 auto; padding: 24px; }
  h1 { font-size: 28px; display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
  .subtitle { color: var(--text2); margin-bottom: 24px; font-size: 14px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: var(--radius); padding: 20px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.04); }
  .card-title { font-size: 15px; font-weight: 600; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 12px; }
  .stat { padding: 14px; border-radius: 8px; background: #f1f5f9; }
  .stat-label { font-size: 12px; color: var(--text2); margin-bottom: 4px; }
  .stat-value { font-size: 20px; font-weight: 700; }
  .status-dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; }
  .status-dot.online { background: var(--green); box-shadow: 0 0 6px var(--green); }
  .status-dot.offline { background: var(--red); }
  .flex-row { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 600; }
  .badge-green { background: #dcfce7; color: #166534; }
  .badge-amber { background: #fef3c7; color: #92400e; }
  .badge-red { background: #fee2e2; color: #991b1b; }
  #console { background: #1e293b; color: #e2e8f0; border-radius: 8px; padding: 14px; font-family: 'JetBrains Mono', 'Fira Code', 'Consolas', monospace; font-size: 12px; height: 220px; overflow-y: auto; white-space: pre-wrap; line-height: 1.6; }
  .log-info { color: #93c5fd; } .log-success { color: #86efac; } .log-error { color: #fca5a5; } .log-warn { color: #fde68a; }
  #ws-input { flex:1; padding: 10px 14px; border: 1px solid var(--border); border-radius: 8px; font-size: 13px; font-family: inherit; outline: none; }
  #ws-input:focus { border-color: var(--blue); box-shadow: 0 0 0 3px rgba(59,130,246,0.1); }
  button { padding: 10px 20px; border: none; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.15s; }
  .btn-blue { background: var(--blue); color: white; }
  .btn-blue:hover { background: #2563eb; }
  .btn-red { background: var(--red); color: white; }
  .btn-outline { background: white; border: 1px solid var(--border); color: var(--text); }
  .btn-outline:hover { background: #f1f5f9; }
  button:disabled { opacity: 0.5; cursor: not-allowed; }
  .steps { margin-top: 16px; }
  .step { display: flex; align-items: flex-start; gap: 10px; padding: 8px 0; border-bottom: 1px solid var(--border); font-size: 13px; }
  .step:last-child { border-bottom: none; }
  .step-icon { font-size: 16px; flex-shrink: 0; margin-top: 1px; }
  .step-text { flex: 1; }
  .section-note { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 14px 16px; font-size: 13px; color: #1e40af; margin-top: 12px; line-height: 1.7; }
  .section-note code { background: #dbeafe; padding: 1px 6px; border-radius: 4px; font-size: 12px; }
</style>
</head>
<body>
<div class="container">
  <h1>🤖 Browser AI Agent</h1>
  <p class="subtitle">AI 驱动的浏览器智能助手 — 后端管理面板</p>

  <!-- Status Cards -->
  <div class="grid">
    <div class="stat">
      <div class="stat-label">服务器状态</div>
      <div class="stat-value" style="color:var(--green); font-size:16px;"><span class="status-dot online"></span> 运行中</div>
    </div>
    <div class="stat">
      <div class="stat-label">LLM 模型</div>
      <div class="stat-value" style="font-size:14px;" id="stat-model">__MODEL__</div>
    </div>
    <div class="stat">
      <div class="stat-label">活跃会话</div>
      <div class="stat-value" id="stat-sessions">0</div>
    </div>
    <div class="stat">
      <div class="stat-label">最大步数/任务</div>
      <div class="stat-value" style="font-size:14px;" id="stat-maxsteps">__MAX_STEPS__</div>
    </div>
  </div>

  <!-- Connection Instructions -->
  <div class="card">
    <div class="card-title">📋 使用方法</div>
    <div class="section-note">
      <strong>⚠️ 此页面是后端管理面板，真正的 AI 交互界面在 Chrome 扩展中。</strong><br><br>
      <strong>Step 1:</strong> 确保后端已启动（当前页面）<br>
      <strong>Step 2:</strong> 打开 Chrome，进入 <code>chrome://extensions</code><br>
      <strong>Step 3:</strong> 开启「开发者模式」→「加载已解压的扩展程序」<br>
      <strong>Step 4:</strong> 选择 <code>extension/dist</code> 目录<br>
      <strong>Step 5:</strong> 点击工具栏扩展图标，打开侧边栏<br>
      <strong>Step 6:</strong> 在侧边栏中输入自然语言任务 🚀<br><br>
      <strong>扩展连接状态：</strong><span id="ext-status" class="badge badge-amber">等待连接</span>
    </div>
  </div>

  <!-- WebSocket Test Console -->
  <div class="card">
    <div class="card-title">🔌 WebSocket 测试控制台 <span id="ws-badge" class="badge badge-red">未连接</span></div>
    <div id="console"><span class="log-info">等待 WebSocket 连接... 你可以在此测试与后端的通信。</span>
<span class="log-warn">试试输入一个简单的任务 JSON 来验证连接。</span></div>
    <div class="flex-row" style="margin-top:12px;">
      <input id="ws-input" type="text" placeholder='输入消息，例如：{"type":"user_task","content":"打开百度搜索天气"}' />
      <button class="btn-blue" id="btn-send" onclick="sendWS()" disabled>发送</button>
      <button class="btn-red" id="btn-close-ws" onclick="closeWS()" disabled>断开</button>
      <button class="btn-outline" id="btn-connect-ws" onclick="connectWS()">连接 WS</button>
    </div>
    <div class="flex-row" style="margin-top:8px;">
      <button class="btn-outline" onclick="sendQuickTask('打开百度首页')" style="font-size:11px;">💡 快速测试: 打开百度</button>
      <button class="btn-outline" onclick="sendQuickTask('打开GitHub，搜索React')" style="font-size:11px;">💡 快速测试: GitHub搜索</button>
    </div>
    <div id="task-steps" class="steps"></div>
  </div>

  <!-- API Info -->
  <div class="card">
    <div class="card-title">📡 API 端点</div>
    <div style="font-size:13px; line-height:2;">
      <div><code style="background:#f1f5f9;padding:2px 8px;border-radius:4px;">GET /</code> — 本页面（管理面板）</div>
      <div><code style="background:#f1f5f9;padding:2px 8px;border-radius:4px;">GET /health</code> — 健康检查（JSON）</div>
      <div><code style="background:#f1f5f9;padding:2px 8px;border-radius:4px;">WS /ws</code> — WebSocket 端点（扩展通信）</div>
    </div>
  </div>
</div>

<script>
const WS_URL = 'ws://' + location.host + '/ws';
let ws = null;
let sessionId = '';

function log(msg, cls) {
  const c = document.getElementById('console');
  const line = document.createElement('div');
  line.className = cls || 'log-info';
  line.textContent = new Date().toLocaleTimeString() + '  ' + msg;
  c.appendChild(line);
  c.scrollTop = c.scrollHeight;
}

function updateWSStatus(connected) {
  const badge = document.getElementById('ws-badge');
  const extBadge = document.getElementById('ext-status');
  const btnSend = document.getElementById('btn-send');
  const btnClose = document.getElementById('btn-close-ws');
  const btnConnect = document.getElementById('btn-connect-ws');
  if (connected) {
    badge.className = 'badge badge-green'; badge.textContent = '已连接';
    extBadge.className = 'badge badge-green'; extBadge.textContent = '🟢 扩展在线';
    btnSend.disabled = false; btnClose.disabled = false; btnConnect.disabled = true;
  } else {
    badge.className = 'badge badge-red'; badge.textContent = '未连接';
    extBadge.className = 'badge badge-amber'; extBadge.textContent = '等待连接';
    btnSend.disabled = true; btnClose.disabled = true; btnConnect.disabled = false;
  }
}

function connectWS() {
  if (ws) ws.close();
  log('正在连接 WebSocket...', 'log-warn');
  ws = new WebSocket(WS_URL);
  ws.onopen = () => {
    log('WebSocket 已连接 ✓', 'log-success');
    ws.send(JSON.stringify({ type: 'connect', session_id: sessionId }));
    updateWSStatus(true);
  };
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      handleMessage(msg);
    } catch(err) {
      log('收到: ' + e.data, 'log-info');
    }
  };
  ws.onclose = () => { log('WebSocket 已断开', 'log-error'); updateWSStatus(false); };
  ws.onerror = () => { log('WebSocket 连接错误 — 后端是否在运行？', 'log-error'); };
}

function closeWS() {
  if (ws) ws.close();
  ws = null;
  updateWSStatus(false);
}

function sendWS() {
  const input = document.getElementById('ws-input');
  const text = input.value.trim();
  if (!text || !ws) return;
  try {
    const msg = JSON.parse(text);
    ws.send(JSON.stringify(msg));
    log('发送: ' + text.slice(0, 120), 'log-info');
    input.value = '';
  } catch(e) {
    // Send as plain task
    ws.send(JSON.stringify({ type: 'user_task', content: text }));
    log('发送任务: ' + text.slice(0, 120), 'log-info');
    input.value = '';
  }
}

function sendQuickTask(task) {
  if (!ws || ws.readyState !== WebSocket.OPEN) { log('请先连接 WebSocket', 'log-error'); return; }
  ws.send(JSON.stringify({ type: 'user_task', content: task }));
  log('发送快速任务: ' + task, 'log-info');
  document.getElementById('ws-input').value = task;
  clearSteps();
}

function handleMessage(msg) {
  const type = msg.type;
  const content = msg.content;

  if (type === 'status_update') {
    if (typeof content === 'object' && content.session_id) {
      sessionId = content.session_id;
      log('会话ID: ' + sessionId, 'log-info');
    }
    if (typeof content === 'string') {
      log(content, 'log-info');
    }
    if (typeof content === 'object' && content.status === 'connected') {
      log('🟢 扩展已连接', 'log-success');
      document.getElementById('ext-status').className = 'badge badge-green';
      document.getElementById('ext-status').textContent = '🟢 扩展在线';
    }
  } else if (type === 'agent_thought') {
    log('💭 ' + (typeof content === 'string' ? content.slice(0, 150) : JSON.stringify(content).slice(0, 150)), 'log-info');
  } else if (type === 'agent_action') {
    const desc = content?.description || JSON.stringify(content).slice(0, 100);
    log('⚡ 执行: ' + desc, 'log-warn');
    addStep('⚡', desc, 'running');
  } else if (type === 'task_complete') {
    const summary = typeof content === 'object' ? (content.summary || '完成') : String(content);
    log('✅ 任务完成: ' + summary.slice(0, 200), 'log-success');
  } else if (type === 'task_error') {
    log('❌ 错误: ' + (typeof content === 'string' ? content : JSON.stringify(content)), 'log-error');
  } else {
    log('📩 ' + type + ': ' + JSON.stringify(content).slice(0, 150), 'log-info');
  }
}

function addStep(icon, text, status) {
  const container = document.getElementById('task-steps');
  const div = document.createElement('div');
  div.className = 'step';
  div.innerHTML = '<span class="step-icon">' + icon + '</span><span class="step-text">' + text + '</span>';
  container.appendChild(div);
}

function clearSteps() {
  document.getElementById('task-steps').innerHTML = '';
}

// Auto-connect on page load
window.onload = () => { connectWS(); };

// Enter key to send
document.getElementById('ws-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') sendWS();
});

// Periodic health poll
setInterval(async () => {
  try {
    const resp = await fetch('/health');
    const data = await resp.json();
    document.getElementById('stat-sessions').textContent = data.active_sessions || 0;
  } catch(e) {}
}, 5000);
</script>
</body>
</html>"""


@app.get("/", response_class=HTMLResponse)
async def root():
    """Dashboard page with WebSocket test console."""
    html = DASHBOARD_HTML
    html = html.replace("__MODEL__", config.LLM_MODEL)
    html = html.replace("__MAX_STEPS__", str(config.MAX_ACTIONS_PER_TASK))
    return html


@app.get("/health")
async def health():
    """Detailed health check."""
    active_sessions = len(conn_manager._connections)
    return {
        "status": "healthy",
        "active_sessions": active_sessions,
        "llm_model": config.LLM_MODEL,
        "max_actions_per_task": config.MAX_ACTIONS_PER_TASK,
    }


@app.get("/api/status")
async def api_status():
    """JSON status endpoint for programmatic access."""
    return {
        "service": "Browser AI Agent",
        "version": "1.0.0",
        "status": "running",
        "llm_model": config.LLM_MODEL,
        "llm_base_url": config.DEEPSEEK_BASE_URL,
        "active_sessions": len(conn_manager._connections),
        "max_actions_per_task": config.MAX_ACTIONS_PER_TASK,
    }


@app.get("/history/{session_id}")
async def get_history(session_id: str):
    """Get task history for a session."""
    session = session_manager.get_session(session_id)
    if not session:
        return {"error": "Session not found", "history": []}
    return {"session_id": session_id, "history": session.get_history()}


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    """WebSocket endpoint for browser extension communication."""
    await handle_websocket(websocket)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=config.HOST,
        port=config.PORT,
        reload=True,
        log_level="info",
    )
