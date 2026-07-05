"""Session memory manager — token-aware context management."""
from __future__ import annotations

import time
from collections import defaultdict
from typing import Any

from config import config


def estimate_tokens(text: str) -> int:
    """Rough token count: Chinese ~1.5 chars/token, English ~4 chars/token."""
    if not text:
        return 0
    chinese_chars = sum(1 for c in text if '一' <= c <= '鿿')
    other_chars = len(text) - chinese_chars
    return int(chinese_chars / 1.5 + other_chars / 4)


def estimate_message_tokens(msg: dict[str, Any]) -> int:
    """Estimate token count for a single message."""
    tokens = 4  # role overhead
    content = msg.get("content")
    if content:
        if isinstance(content, list):
            # Vision format: list of content parts
            for part in content:
                if isinstance(part, dict) and part.get("type") == "text":
                    tokens += estimate_tokens(str(part.get("text", "")))
                elif isinstance(part, dict) and part.get("type") == "image_url":
                    tokens += 500  # Rough estimate for image token cost
        else:
            tokens += estimate_tokens(str(content))
    if msg.get("tool_calls"):
        for tc in msg["tool_calls"]:
            tokens += estimate_tokens(str(tc.get("function", {}).get("arguments", "")))
            tokens += estimate_tokens(str(tc.get("function", {}).get("name", "")))
            tokens += 10  # structure overhead
    if msg.get("tool_call_id"):
        tokens += estimate_tokens(str(msg["tool_call_id"]))
    if msg.get("name"):
        tokens += estimate_tokens(str(msg["name"]))
    return tokens


# Token budget — leave room for LLM response
MAX_CONTEXT_TOKENS = 8000
SYSTEM_PROMPT_RESERVE = 1500  # System prompt uses ~1500 tokens
CONVERSATION_BUDGET = MAX_CONTEXT_TOKENS - SYSTEM_PROMPT_RESERVE
KEEP_RECENT = 6  # Always keep last N messages for coherence


class Session:
    """Holds conversation state with token-aware context management."""

    def __init__(self, session_id: str):
        self.session_id = session_id
        self.created_at = time.time()
        self.last_active = time.time()
        self.messages: list[dict[str, Any]] = []
        self.current_task: str | None = None
        self.current_url: str = ""
        self.page_title: str = ""
        self.action_count: int = 0
        self.steps: list[dict[str, Any]] = []
        self.task_history: list[dict[str, Any]] = []
        self._summary: str = ""  # Running summary of older context

    def add_message(self, role: str, content: str | None = None,
                    tool_calls: list[dict] | None = None,
                    tool_call_id: str | None = None,
                    name: str | None = None,
                    reasoning_content: str | None = None) -> None:
        """Add a message, compressing large tool results automatically."""
        msg: dict[str, Any] = {"role": role}

        # Check for screenshot in tool result → convert to vision format
        if role == "tool" and content:
            import json as _json
            try:
                data = _json.loads(content)
                pending_vision_message = None
                if isinstance(data, dict) and data.get("screenshot") and config.is_vision_model:
                    # Vision format: put screenshot in content, text in tool message
                    screenshot_url = data["screenshot"]
                    msg["content"] = _json.dumps({
                        "screenshot_captured": True,
                        "extracted_text": data.get("extracted_text", ""),
                        "note": "screenshot available in next user message",
                    }, ensure_ascii=False)
                    pending_vision_message = {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": "这是当前页面的截图，请基于截图中的内容继续执行任务。"},
                            {"type": "image_url", "image_url": {"url": screenshot_url}},
                        ],
                    }
                else:
                    if isinstance(data, dict) and data.get("screenshot") and not config.is_vision_model:
                        data = dict(data)
                        data.pop("screenshot", None)
                        data["screenshot_captured"] = True
                        data["note"] = "当前模型不是视觉模型，已保留页面文本/OCR兜底信息，未传入图片。"
                        content = _json.dumps(data, ensure_ascii=False)
                    msg["content"] = content
                if pending_vision_message:
                    msg["_pending_vision_message"] = pending_vision_message
            except (_json.JSONDecodeError, TypeError):
                msg["content"] = content
        elif content is not None:
            # Compress large tool results
            if role == "tool" and estimate_tokens(content) > 1000:
                content = self._compress_tool_result(content)
            msg["content"] = content

        if reasoning_content:
            msg["reasoning_content"] = reasoning_content
        if tool_calls:
            msg["tool_calls"] = tool_calls
        if tool_call_id:
            msg["tool_call_id"] = tool_call_id
        if name:
            msg["name"] = name

        pending_vision_message = msg.pop("_pending_vision_message", None)
        self.messages.append(msg)
        if pending_vision_message:
            self.messages.append(pending_vision_message)
        self._manage_context()
        self.last_active = time.time()

    def _compress_tool_result(self, content: str) -> str:
        """Compress large tool results to essential information."""
        import json as _json
        try:
            data = _json.loads(content)
            if isinstance(data, dict):
                # Compress page snapshots
                if "url" in data and "title" in data and "elements" in data:
                    elements = data.get("elements", [])
                    forms = data.get("forms", [])
                    # Keep only interactive+visible elements, truncate text
                    kept = []
                    for el in elements[:80]:
                        if el.get("is_interactive") and el.get("is_visible"):
                            kept.append({
                                "i": el.get("index"),
                                "t": el.get("tag"),
                                "tx": (el.get("text") or "")[:80],
                                "ph": (el.get("placeholder") or "")[:60],
                                "hr": (el.get("href") or "")[:80],
                                "ar": (el.get("aria_label") or "")[:60],
                                "ty": (el.get("type_") or "")[:20],
                                "lb": (el.get("label") or "")[:60],
                            })
                    kept_forms = []
                    for form in forms[:3]:
                        fields = []
                        for field in form.get("fields", [])[:40]:
                            fields.append({
                                "i": field.get("index"),
                                "label": (field.get("label") or "")[:80],
                                "group": (field.get("group_label") or "")[:60],
                                "section": (field.get("section") or "")[:60],
                                "tag": field.get("tag"),
                                "type": field.get("type") or field.get("type_"),
                                "value": (field.get("value") or "")[:80],
                                "required": field.get("required"),
                                "options": (field.get("options") or [])[:12],
                            })
                        kept_forms.append({
                            "title": form.get("title", ""),
                            "fields": fields,
                        })
                    body = (data.get("body_text_preview") or "")[:1500]
                    return _json.dumps({
                        "url": data["url"],
                        "title": data.get("title", ""),
                        "body_text": body,
                        "elements": kept[:30],
                        "forms": kept_forms,
                        "page_type": data.get("page_type", "normal"),
                        "popups": data.get("popups", []),
                        "_compressed": True,
                    }, ensure_ascii=False)
                if "forms" in data and isinstance(data.get("forms"), list):
                    kept_forms = []
                    for form in data.get("forms", [])[:5]:
                        fields = []
                        for field in form.get("fields", [])[:60]:
                            fields.append({
                                "i": field.get("index"),
                                "label": (field.get("label") or "")[:80],
                                "group": (field.get("group_label") or "")[:60],
                                "section": (field.get("section") or "")[:60],
                                "tag": field.get("tag"),
                                "type": field.get("type") or field.get("type_"),
                                "value": (field.get("value") or "")[:80],
                                "required": field.get("required"),
                                "options": (field.get("options") or [])[:12],
                            })
                        kept_forms.append({
                            "index": form.get("index"),
                            "title": form.get("title", ""),
                            "fields": fields,
                        })
                    return _json.dumps({"forms": kept_forms, "_compressed": True}, ensure_ascii=False)
                # Keep more extract_text content
                if "text" in data and len(data.get("text", "")) > 3000:
                    data["text"] = data["text"][:3000] + "..."
                    return _json.dumps(data, ensure_ascii=False)
        except (_json.JSONDecodeError, TypeError):
            pass
        # Plain text: truncate
        if len(content) > 800:
            return content[:800] + "..."
        return content

    def _manage_context(self) -> None:
        """Token-aware context management: trim old messages, keep recent ones."""
        total = sum(estimate_message_tokens(m) for m in self.messages)

        if total <= CONVERSATION_BUDGET:
            return

        # Separate system prompt (first message) from conversation
        system_prompt = self.messages[0] if self.messages and self.messages[0]["role"] == "system" else None
        conversation = self.messages[1:] if system_prompt else list(self.messages)

        # Strategy: remove oldest user↔assistant↔tool blocks, keep most recent
        # But NEVER break tool pairs
        to_remove = []
        i = 0
        tokens_to_free = total - CONVERSATION_BUDGET + 500  # Free a bit extra
        freed = 0

        while i < len(conversation) and freed < tokens_to_free and len(conversation) - len(to_remove) > KEEP_RECENT:
            msg = conversation[i]
            role = msg["role"]

            if "tool_calls" in msg:
                # Remove assistant(tool_calls) + all following tool messages
                block_start = i
                to_remove.append(i)
                freed += estimate_message_tokens(msg)
                i += 1
                while i < len(conversation) and conversation[i]["role"] == "tool":
                    to_remove.append(i)
                    freed += estimate_message_tokens(conversation[i])
                    i += 1

                # Summarize this action block
                self._update_summary(conversation[block_start:i])

            elif role == "tool":
                # Orphan tool message — remove
                to_remove.append(i)
                freed += estimate_message_tokens(msg)
                i += 1

            elif role == "user":
                # Keep user messages
                i += 1

            else:
                # Assistant without tool_calls — safe to remove
                to_remove.append(i)
                freed += estimate_message_tokens(msg)
                i += 1

        # Remove from highest indices to preserve earlier indices
        for idx in sorted(to_remove, reverse=True):
            conversation.pop(idx)

        self.messages = [system_prompt] if system_prompt else []
        self.messages.extend(conversation)

        # Insert summary as system message if we dropped anything
        if self._summary and to_remove:
            summary_msg = {
                "role": "system",
                "content": f"[之前的操作摘要] {self._summary}",
            }
            self.messages.insert(1 if system_prompt else 0, summary_msg)

    def _update_summary(self, block: list[dict[str, Any]]) -> None:
        """Update running summary from removed action blocks."""
        for msg in block:
            if msg["role"] == "tool":
                content = str(msg.get("content", ""))[:200]
                if "url" in content:
                    self._summary = content[:200]
                elif "success" in content.lower() or "error" in content.lower():
                    pass  # Keep existing summary
            elif "tool_calls" in msg:
                for tc in msg.get("tool_calls", []):
                    name = tc.get("function", {}).get("name", "")
                    if name and name not in ("get_page_snapshot", "wait"):
                        self._summary += f" {name};"
        self._summary = self._summary[-500:]  # Keep summary short

    def get_conversation_messages(self) -> list[dict[str, Any]]:
        """Get messages for LLM API call. Validates and fixes tool_call/tool pairing."""
        msgs = list(self.messages)

        # Fix any unpaired assistant(tool_calls) by adding dummy tool responses
        for i in range(len(msgs)):
            if msgs[i].get("tool_calls"):
                tc_ids = {tc["id"] for tc in msgs[i]["tool_calls"]}
                for j in range(i + 1, len(msgs)):
                    tid = msgs[j].get("tool_call_id")
                    if tid and tid in tc_ids:
                        tc_ids.discard(tid)
                for missing_id in tc_ids:
                    import json as _json
                    msgs.insert(i + 1, {
                        "role": "tool",
                        "tool_call_id": missing_id,
                        "content": _json.dumps({"fixed": "auto-paired missing tool response"}, ensure_ascii=False),
                    })

        # Inject page context into last user message
        if self.current_url:
            ctx = f"当前页面: {self.current_url}"
            if self.page_title:
                ctx += f" - {self.page_title}"
            for i in range(len(msgs) - 1, -1, -1):
                if msgs[i]["role"] == "user":
                    existing = msgs[i].get("content", "")
                    if isinstance(existing, str) and "当前页面:" not in existing:
                        msgs[i]["content"] = f"[{ctx}]\n{existing}"
                    break

        return msgs

    def record_completed_task(self, task: str, summary: str, steps: list[dict[str, Any]]) -> None:
        """Record a completed task in history."""
        self.task_history.append({
            "task": task,
            "summary": summary,
            "steps_count": len(steps),
            "completed_at": time.time(),
        })
        # Keep last 50 tasks
        if len(self.task_history) > 50:
            self.task_history = self.task_history[-50:]

    def get_history(self) -> list[dict[str, Any]]:
        """Get task history for display."""
        return list(self.task_history)

    def reset_for_new_task(self) -> None:
        """Reset conversation for a new task, keeping only system prompt."""
        system_prompt = None
        for m in self.messages:
            if m["role"] == "system" and "Browser AI Agent" in str(m.get("content", "")):
                system_prompt = m
                break
        self.messages = [system_prompt] if system_prompt else []
        self.current_task = None
        self.current_url = ""
        self.page_title = ""
        self._summary = ""
        self.action_count = 0
        self.steps = []

    def add_step(self, step_type: str, description: str,
                 status: str = "running", detail: Any = None) -> int:
        step = {
            "index": len(self.steps), "type": step_type,
            "description": description, "status": status,
            "detail": detail, "timestamp": time.time(),
        }
        self.steps.append(step)
        self.last_active = time.time()
        return step["index"]

    def update_step(self, step_index: int, status: str, detail: Any = None) -> None:
        if 0 <= step_index < len(self.steps):
            self.steps[step_index]["status"] = status
            if detail is not None:
                self.steps[step_index]["detail"] = detail

    def increment_action(self) -> bool:
        self.action_count += 1
        self.last_active = time.time()
        return True  # No hard limit — progress check handled by agent loop

    def is_expired(self) -> bool:
        return (time.time() - self.last_active) > config.SESSION_TIMEOUT_SECONDS


class SessionManager:
    def __init__(self):
        self._sessions: dict[str, Session] = {}

    def create_session(self, session_id: str | None = None) -> Session:
        import uuid
        sid = session_id or str(uuid.uuid4())[:8]
        if sid in self._sessions:
            existing = self._sessions[sid]
            if existing and not existing.is_expired():
                return existing
        session = Session(sid)
        self._sessions[sid] = session
        return session

    def get_session(self, session_id: str) -> Session | None:
        session = self._sessions.get(session_id)
        if session and session.is_expired():
            del self._sessions[session_id]
            return None
        return session

    def remove_session(self, session_id: str) -> None:
        self._sessions.pop(session_id, None)

    def cleanup_expired(self) -> int:
        expired = [sid for sid, s in self._sessions.items() if s and s.is_expired()]
        for sid in expired:
            del self._sessions[sid]
        return len(expired)


session_manager = SessionManager()
