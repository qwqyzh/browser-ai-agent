"""WebSocket handler — manages real-time communication with browser extension."""
from __future__ import annotations

import asyncio
import json
import logging
import traceback

from fastapi import WebSocket, WebSocketDisconnect

from agent.loop import AgentLoop
from memory.session import session_manager, Session
from models.schemas import AgentMessage, MessageType, PageSnapshot

logger = logging.getLogger(__name__)


class ConnectionManager:
    """Manages WebSocket connections and message routing."""

    def __init__(self):
        self._connections: dict[str, WebSocket] = {}
        self._agent_loops: dict[str, AgentLoop] = {}
        self._tasks: dict[str, asyncio.Task] = {}
        self._lock = asyncio.Lock()

    async def register(self, session_id: str, websocket: WebSocket) -> None:
        async with self._lock:
            self._connections[session_id] = websocket

    async def unregister(self, session_id: str) -> None:
        async with self._lock:
            self._connections.pop(session_id, None)
            loop = self._agent_loops.pop(session_id, None)
            if loop:
                loop.cancel()
            task = self._tasks.pop(session_id, None)
            if task and not task.done():
                task.cancel()
        logger.info(f"Session unregistered: {session_id}")

    async def send_message(self, session_id: str, message: AgentMessage) -> bool:
        websocket = self._connections.get(session_id)
        if websocket is None:
            return False
        try:
            await websocket.send_json(message.model_dump())
            return True
        except Exception:
            await self.unregister(session_id)
            return False

    def get_agent_loop(self, session_id: str) -> AgentLoop | None:
        return self._agent_loops.get(session_id)

    def set_agent_loop(self, session_id: str, loop: AgentLoop) -> None:
        self._agent_loops[session_id] = loop

    def set_task(self, session_id: str, task: asyncio.Task) -> None:
        self._tasks[session_id] = task


# Global singleton
conn_manager = ConnectionManager()


async def handle_websocket(websocket: WebSocket) -> None:
    """Main WebSocket handler for each client connection."""
    # STEP 1: Accept the connection FIRST
    await websocket.accept()
    logger.info("WebSocket accepted, waiting for initial message...")

    session: Session | None = None
    session_id: str = ""

    try:
        # STEP 2: Read the initial message
        raw = await websocket.receive_text()
        init_msg = json.loads(raw)
        logger.info(f"Initial message: {init_msg.get('type', 'unknown')}")

        # STEP 3: Create session based on message type
        if init_msg.get("type") == "connect":
            sid = init_msg.get("session_id", "")
            session = session_manager.create_session(sid if sid else None)
        else:
            session = session_manager.create_session()

        session_id = session.session_id
        await conn_manager.register(session_id, websocket)
        logger.info(f"Session created: {session_id}")

        # STEP 4: Send connection confirmation
        await conn_manager.send_message(session_id, AgentMessage(
            type=MessageType.STATUS_UPDATE,
            content={"status": "connected", "session_id": session_id},
        ))

        # STEP 5: If initial message was a user_task, start processing
        if init_msg.get("type") == "user_task":
            task_content = init_msg.get("content", "") or init_msg.get("task", "")
            history = init_msg.get("history")
            if task_content:
                logger.info(f"Initial task: {task_content[:80]}")
                await start_agent_task(session, task_content, history)

        # STEP 6: Main message loop
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            msg_type = msg.get("type", "")
            logger.debug(f"WS message: {msg_type}")

            if msg_type == MessageType.USER_TASK.value:
                task_content = msg.get("content", "") or msg.get("task", "")
                history = msg.get("history")
                if task_content:
                    await start_agent_task(session, task_content, history)

            elif msg_type == MessageType.ACTION_RESULT.value:
                result_data = msg.get("content", {})
                loop = conn_manager.get_agent_loop(session_id)
                if loop:
                    loop.feed_action_result(result_data)
                else:
                    logger.warning(f"No agent loop for session {session_id}")
                    # Still try to restart if agent loop died
                    # Send error back
                    await conn_manager.send_message(session_id, AgentMessage(
                        type=MessageType.STATUS_UPDATE,
                        content="Agent loop not active, please resend task",
                    ))

            elif msg_type == MessageType.PAGE_SNAPSHOT.value:
                snapshot_data = msg.get("content", {})
                if snapshot_data:
                    try:
                        snapshot = PageSnapshot(**snapshot_data)
                        session.current_url = snapshot.url
                        session.page_title = snapshot.title
                    except Exception as e:
                        logger.warning(f"Invalid snapshot: {e}")

            elif msg_type == "restore_session":
                messages_data = msg.get("content", {}).get("messages", [])
                if messages_data:
                    # Restore conversation context from history
                    session.messages = [
                        {"role": "system", "content": "You are a Browser AI Agent. Current date: June 2026."},
                    ]
                    for m in messages_data:
                        role = m.get("role", "")
                        if role in ("user", "assistant", "system", "tool"):
                            session.messages.append({
                                "role": role,
                                "content": m.get("content", ""),
                            })
                    logger.info(f"Session {session_id} restored with {len(messages_data)} messages")
                await conn_manager.send_message(session_id, AgentMessage(
                    type=MessageType.STATUS_UPDATE,
                    content="已恢复之前的对话上下文",
                ))

            elif msg_type == MessageType.CANCEL_TASK.value:
                loop = conn_manager.get_agent_loop(session_id)
                if loop:
                    loop.cancel()
                await conn_manager.send_message(session_id, AgentMessage(
                    type=MessageType.STATUS_UPDATE,
                    content="任务已取消",
                ))

            elif msg_type == "new_conversation":
                existing_task = conn_manager._tasks.pop(session_id, None)
                if existing_task and not existing_task.done():
                    existing_task.cancel()
                loop = conn_manager._agent_loops.pop(session_id, None)
                if loop:
                    loop.cancel()
                session.reset_for_new_task()
                await conn_manager.send_message(session_id, AgentMessage(
                    type=MessageType.STATUS_UPDATE,
                    content={"status": "connected", "message": "已开始新对话", "session_id": session_id},
                ))

            elif msg_type == "ping":
                # Keep-alive ping — respond with pong
                try:
                    await websocket.send_json({"type": "pong"})
                except Exception:
                    break

            else:
                logger.warning(f"Unknown message type: {msg_type}")

    except WebSocketDisconnect:
        logger.info(f"WebSocket disconnected: {session_id}")
    except Exception as e:
        logger.error(f"WebSocket error for {session_id}: {e}")
        logger.error(traceback.format_exc())
        try:
            await websocket.send_json({
                "type": "task_error",
                "content": f"服务端错误: {str(e)}",
            })
        except Exception:
            pass
    finally:
        if session_id:
            await conn_manager.unregister(session_id)


async def start_agent_task(session: Session, task: str, history: list | None = None) -> None:
    """Start the agent loop as a background task for a session."""
    session_id = session.session_id

    # If history provided (continuing a past conversation), restore it first
    if history:
        session.messages = []
        for m in history:
            role = m.get("role", "")
            if role in ("user", "assistant", "system", "tool"):
                content = m.get("content", "")
                if isinstance(content, list):
                    # Vision format — keep as-is
                    pass
                session.messages.append({
                    "role": role,
                    "content": content,
                })
        logger.info(f"Session {session_id} restored with {len(history)} messages")

    # Cancel any existing task/loop
    existing_task = conn_manager._tasks.pop(session_id, None)
    if existing_task and not existing_task.done():
        existing_task.cancel()
    existing_loop = conn_manager._agent_loops.pop(session_id, None)
    if existing_loop:
        existing_loop.cancel()

    # Create new agent loop
    agent_loop = AgentLoop(session)
    conn_manager.set_agent_loop(session_id, agent_loop)

    async def run_and_forward():
        try:
            async for msg in agent_loop.run_task(task):
                sent = await conn_manager.send_message(session_id, msg)
                if not sent:
                    logger.warning(f"Failed to send message to {session_id}, stopping")
                    break
                if msg.type in (MessageType.TASK_COMPLETE, MessageType.TASK_ERROR):
                    break
        except asyncio.CancelledError:
            logger.info(f"Agent task cancelled: {session_id}")
        except Exception as e:
            logger.error(f"Agent task error for {session_id}: {e}")
            logger.error(traceback.format_exc())
            await conn_manager.send_message(session_id, AgentMessage(
                type=MessageType.TASK_ERROR,
                content=f"Agent 执行异常: {str(e)}",
            ))
        finally:
            conn_manager._agent_loops.pop(session_id, None)
            conn_manager._tasks.pop(session_id, None)

    bg_task = asyncio.create_task(run_and_forward())
    conn_manager.set_task(session_id, bg_task)
