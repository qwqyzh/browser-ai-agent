"""Agent ReAct loop — the core reasoning engine.

This module implements the Reasoning + Acting loop that powers the browser agent.
It receives observations from the browser, calls the LLM to decide next actions,
and dispatches those actions back to the browser.
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, AsyncIterator

from config import config as app_config
from llm.client import llm_client
from memory.session import Session
from agent.tools import BROWSER_TOOLS, SYSTEM_PROMPT
from models.schemas import (
    ActionRequest, ActionType, AgentMessage, MessageType, PageSnapshot,
)

logger = logging.getLogger(__name__)


AFFIRMATIVE_CONFIRMATION_WORDS = (
    "确认", "同意", "允许", "可以", "继续", "执行", "是", "好的",
    "yes", "y", "ok", "okay", "confirm", "approve", "approved",
)
NEGATIVE_CONFIRMATION_WORDS = (
    "不", "不要", "不行", "不可以", "取消", "停止", "别", "否",
    "no", "n", "cancel", "stop", "deny", "reject",
)

LOGIN_KEYWORDS = (
    "登录", "登陆", "登入", "sign in", "signin", "log in", "login",
    "authorize", "授权", "认证", "验证",
)
PAYMENT_KEYWORDS = (
    "支付", "付款", "结账", "收银台", "下单", "提交订单", "确认订单",
    "购买", "立即购买", "充值", "订阅", "pay", "payment", "checkout",
    "purchase", "buy now", "place order", "subscribe",
)
DELETE_KEYWORDS = (
    "删除", "移除", "永久删除", "清空", "销毁", "注销", "delete",
    "remove", "trash", "destroy", "erase", "clear all",
)
SUBMIT_KEYWORDS = (
    "提交", "确认提交", "提交表单", "submit", "send form",
)
PASSWORD_KEYWORDS = (
    "密码", "password", "passcode", "pwd", "口令",
)


class AgentLoop:
    """Manages the agent's reasoning loop for a single task execution.

    Uses an asyncio.Event to properly wait for browser action results
    between reasoning steps.
    """

    def __init__(self, session: Session):
        self.session = session
        self._cancelled = False
        self._result_event = asyncio.Event()
        self._latest_result: dict[str, Any] | None = None
        self._action_counter: dict[str, int] = {}  # Track repeated identical actions

    def cancel(self) -> None:
        """Cancel the current task."""
        self._cancelled = True
        self._result_event.set()  # Unblock any waiting

    def feed_action_result(self, result: dict[str, Any]) -> None:
        """Feed an action result back, unblocking the agent loop.

        Called by the WebSocket handler when the browser returns a result.
        """
        self._latest_result = result
        self._result_event.set()

    async def run_task(
        self,
        task: str,
        initial_snapshot: PageSnapshot | None = None,
    ) -> AsyncIterator[AgentMessage]:
        """Execute a user task through the ReAct loop.

        Yields AgentMessage events for the WebSocket to forward to the client.
        Between actions, it awaits the browser result via feed_action_result().
        """
        self._cancelled = False
        previous_task = self.session.current_task
        self.session.current_task = task
        self.session.action_count = 0

        # Preserve conversation history across tasks in the same session
        has_history = any(
            m["role"] == "user" for m in self.session.messages
        )

        if not has_history:
            # First task: start fresh with system prompt
            self.session.messages = [
                {"role": "system", "content": SYSTEM_PROMPT},
            ]
        else:
            # Continuing conversation: add context bridge
            last_task = previous_task or "上一个任务"
            self.session.add_message(
                "system",
                content=f"[上一任务已完成: {last_task}] 继续对话，用户提出新任务。"
            )

        # Add current page context if available
        if initial_snapshot:
            page_ctx = self._format_snapshot_context(initial_snapshot)
            self.session.add_message("system", content=page_ctx)
            self.session.current_url = initial_snapshot.url
            self.session.page_title = initial_snapshot.title

        # Add user task
        self.session.add_message("user", content=task)

        # Yield task start
        yield AgentMessage(
            type=MessageType.STATUS_UPDATE,
            content="开始分析任务...",
            step_index=0,
        )

        # Main ReAct loop — time-based progress check (every 5 min)
        import time as _time
        start_time = _time.time()
        PROGRESS_INTERVAL = 300  # 5 minutes
        last_report_time = start_time
        iteration = 0
        while True:
            if self._cancelled:
                yield AgentMessage(type=MessageType.TASK_ERROR, content="任务已被取消")
                return

            # Time-based progress check: every 5 minutes, report and ask
            now = _time.time()
            if iteration > 0 and (now - last_report_time) >= PROGRESS_INTERVAL:
                last_report_time = now
                action_steps = [s for s in self.session.steps if s["type"] == "action"]
                completed = [s for s in action_steps if s["status"] == "completed"]
                elapsed = int((now - start_time) / 60)
                parts = [f"已执行 {elapsed} 分钟，{iteration} 步，{len(completed)} 步完成"]
                if completed:
                    parts.append("最近: " + completed[-1]["description"][:60])
                progress = "。".join(parts)
                # Pause and ask user
                question = f"{progress}\n\n回复「继续」接着执行，或回复「停」结束任务。"
                self.session.add_message(
                    "assistant", content=progress,
                    tool_calls=[{
                        "id": f"progress_{iteration}",
                        "type": "function",
                        "function": {"name": "ask_user", "arguments": json.dumps({
                            "question": question, "context": "progress_check",
                        }, ensure_ascii=False)},
                    }],
                )
                yield AgentMessage(type=MessageType.AGENT_THOUGHT, content=question)
                self._result_event.clear()
                try:
                    await asyncio.wait_for(self._result_event.wait(), timeout=300.0)
                except asyncio.TimeoutError:
                    answer = "停"  # No response for 5 min → auto-stop
                if self._cancelled:
                    return
                if not answer:
                    answer = (self._latest_result or {}).get("result", {}).get("answer", "")
                self._latest_result = None
                if not answer:
                    answer = "停"  # Auto-stop if no response
                self.session.add_message("tool", tool_call_id=f"progress_{iteration}",
                    content=json.dumps({"user_answer": answer}, ensure_ascii=False))
                if answer and any(w in answer for w in ["停", "结束", "不继续", "stop", "quit"]):
                    yield AgentMessage(
                        type=MessageType.TASK_COMPLETE,
                        content={"summary": f"用户选择暂停。{progress}", "success": True, "total_steps": iteration},
                    )
                    return

            # Count consecutive extract/snapshot — force output
            extract_count = sum(
                1 for s in self.session.steps[-8:]
                if s["type"] == "action" and s.get("detail", {}).get("action_type") in (
                    "extract_text", "get_page_snapshot", "find_element", "get_form_schema",
                    "read_form_values", "ocr_page",
                )
            )
            if extract_count >= 5:
                self.session.add_message(
                    "system",
                    content="已提取足够内容。下一步必须是 finish_task，直接输出结果。不要再提取或搜索。",
                )

            iteration += 1

            # --- REASONING: Call LLM ---
            step_idx = self.session.add_step(
                "thinking", f"第 {iteration} 轮推理...", status="running"
            )
            yield AgentMessage(
                type=MessageType.STATUS_UPDATE,
                content=f"🤔 正在思考... (第 {iteration} 步)",
                step_index=step_idx,
            )

            try:
                tools = self._available_tools()
                llm_response = await llm_client.chat(
                    messages=self.session.get_conversation_messages(),
                    tools=tools,
                )
            except Exception as e:
                logger.error(f"LLM call failed: {e}")
                self.session.update_step(step_idx, "error", str(e))
                yield AgentMessage(
                    type=MessageType.TASK_ERROR,
                    content=f"LLM 调用失败: {str(e)}",
                    step_index=step_idx,
                )
                return

            # Update step with thought summary
            thought = llm_response.get("content", "") or ""
            if thought:
                self.session.update_step(step_idx, "completed", thought[:200])
                yield AgentMessage(
                    type=MessageType.AGENT_THOUGHT,
                    content=thought,
                    step_index=step_idx,
                )

            # Add assistant message to history
            tool_calls = llm_response.get("tool_calls")
            reasoning = llm_response.get("reasoning_content")
            self.session.add_message(
                "assistant",
                content=thought or None,
                tool_calls=tool_calls,
                reasoning_content=reasoning,
            )

            # If no tool calls, agent is done
            if not tool_calls:
                yield AgentMessage(
                    type=MessageType.TASK_COMPLETE,
                    content={"summary": thought or "任务完成", "success": True,
                             "total_steps": iteration + 1},
                    step_index=step_idx,
                )
                return

            # --- ACTING: Process each tool call sequentially ---
            for tc in tool_calls:
                if self._cancelled:
                    break

                func_name = tc["function"]["name"]
                try:
                    func_args = json.loads(tc["function"]["arguments"])
                except json.JSONDecodeError:
                    func_args = {}

                # Handle ask_user — pause and wait for user input
                if func_name == "ask_user":
                    question = func_args.get("question", "需要用户输入")
                    context = func_args.get("context", "")

                    act_step = self.session.add_step(
                        "action",
                        f"询问用户: {question[:80]}",
                        status="running",
                        detail={"type": "ask_user", "question": question},
                    )

                    yield AgentMessage(
                        type=MessageType.CONFIRMATION_REQUEST,
                        content={
                            "action_id": tc["id"],
                            "question": question,
                            "context": context,
                        },
                        step_index=act_step,
                    )

                    # Wait for user response (with timeout)
                    answer = ""
                    self._result_event.clear()
                    try:
                        await asyncio.wait_for(self._result_event.wait(), timeout=60.0)
                    except asyncio.TimeoutError:
                        answer = "（超时无回复，继续执行）"

                    if self._cancelled:
                        return

                    if not answer:
                        user_response = self._latest_result or {}
                        self._latest_result = None
                        answer = user_response.get("result", {}).get("answer", "") or "继续"

                    # Add tool result ONCE with both question and answer
                    self.session.add_message(
                        "tool",
                        tool_call_id=tc["id"],
                        content=json.dumps({
                            "question": question,
                            "user_answer": answer,
                        }, ensure_ascii=False),
                    )

                    self.session.update_step(act_step, "completed", {"answer": answer})

                    yield AgentMessage(
                        type=MessageType.STATUS_UPDATE,
                        content=f"用户回复: {answer[:100] if answer else '(无回复)'}",
                        step_index=act_step,
                    )
                    continue

                # Handle finish_task — terminal action
                if func_name == "finish_task":
                    summary = func_args.get("summary", "任务完成")
                    success = func_args.get("success", True)

                    self.session.add_message(
                        "tool",
                        tool_call_id=tc["id"],
                        content=json.dumps({"result": "Task marked as complete"}, ensure_ascii=False),
                    )
                    self.session.add_step(
                        "complete",
                        summary,
                        status="completed",
                        detail=func_args,
                    )
                    # Record in history
                    self.session.record_completed_task(
                        task=self.session.current_task or "",
                        summary=summary,
                        steps=self.session.steps,
                    )
                    yield AgentMessage(
                        type=MessageType.TASK_COMPLETE,
                        content={
                            "summary": summary,
                            "success": success,
                            "total_steps": iteration + 1,
                            "history": self.session.get_history(),
                        },
                        step_index=step_idx,
                    )
                    return

                # Map function name to ActionType
                action_type = self._map_action_type(func_name)
                if action_type is None:
                    logger.warning(f"Unknown tool call: {func_name}")
                    self.session.add_message(
                        "tool",
                        tool_call_id=tc["id"],
                        content=json.dumps({"error": f"Unknown tool: {func_name}"}),
                    )
                    continue

                sensitive_reason = self._get_sensitive_action_reason(action_type, func_args)
                if sensitive_reason:
                    confirm_step = self.session.add_step(
                        "confirmation",
                        f"等待用户确认: {sensitive_reason}",
                        status="running",
                        detail={
                            "action_type": action_type.value,
                            "params": self._redact_sensitive_params(func_args),
                            "reason": sensitive_reason,
                        },
                    )
                    question = (
                        f"即将执行敏感操作：{sensitive_reason}\n"
                        f"操作内容：{func_name}({json.dumps(self._redact_sensitive_params(func_args), ensure_ascii=False)})\n\n"
                        "请回复「确认」继续执行；回复其他内容将取消这一步。"
                    )
                    yield AgentMessage(
                        type=MessageType.CONFIRMATION_REQUEST,
                        content={
                            "action_id": f"sensitive_{tc['id']}",
                            "question": question,
                            "context": "sensitive_action",
                        },
                        step_index=confirm_step,
                    )

                    self._result_event.clear()
                    try:
                        await asyncio.wait_for(self._result_event.wait(), timeout=60.0)
                    except asyncio.TimeoutError:
                        pass

                    if self._cancelled:
                        return

                    user_response = self._latest_result or {}
                    self._latest_result = None
                    answer = str(user_response.get("result", {}).get("answer", "")).strip()
                    if not self._is_confirmation_approved(answer):
                        self.session.add_message(
                            "tool",
                            tool_call_id=tc["id"],
                            content=json.dumps({
                                "blocked": True,
                                "reason": sensitive_reason,
                                "user_answer": answer or "未确认",
                            }, ensure_ascii=False),
                        )
                        self.session.update_step(
                            confirm_step,
                            "error",
                            {"blocked": True, "user_answer": answer or "未确认"},
                        )
                        yield AgentMessage(
                            type=MessageType.STATUS_UPDATE,
                            content=f"已取消敏感操作：{sensitive_reason}",
                            step_index=confirm_step,
                        )
                        continue

                    func_args["confirmed_sensitive_action"] = True
                    self.session.update_step(
                        confirm_step,
                        "completed",
                        {"confirmed": True, "user_answer": answer},
                    )

                # Track action count (no hard limit)
                self.session.increment_action()

                # Detect repeated identical actions — skip after 5 attempts
                action_key = f"{func_name}:{json.dumps(func_args, ensure_ascii=False, sort_keys=True)}"
                self._action_counter[action_key] = self._action_counter.get(action_key, 0) + 1
                if self._action_counter[action_key] >= 5:
                    self.session.add_message(
                        "tool", tool_call_id=tc["id"],
                        content=json.dumps({"error": f"相同操作已尝试{self._action_counter[action_key]}次，跳过"}, ensure_ascii=False),
                    )
                    repeated_desc = f"{func_name}({json.dumps(func_args, ensure_ascii=False)})"
                    self.session.add_step("action", f"跳过重复: {repeated_desc[:60]}", status="error",
                        detail={"action_type": action_type.value, "params": func_args, "error": "repeated 5 times, skipped"})
                    continue

                # Create action request
                action_id = tc["id"]
                action = ActionRequest(
                    action_id=action_id,
                    action_type=action_type,
                    params=func_args,
                    description=f"{func_name}({json.dumps(func_args, ensure_ascii=False)})",
                )

                act_step = self.session.add_step(
                    "action",
                    f"执行: {action.description}",
                    status="running",
                    detail={"action_type": action_type.value, "params": func_args},
                )

                # --- Send action to browser ---
                yield AgentMessage(
                    type=MessageType.AGENT_ACTION,
                    content=action.model_dump(),
                    step_index=act_step,
                )

                # --- WAIT for browser result (with timeout) ---
                self._result_event.clear()
                try:
                    await asyncio.wait_for(self._result_event.wait(), timeout=5.0)
                except asyncio.TimeoutError:
                    # Browser didn't respond — add error and continue
                    self.session.add_message(
                        "tool", tool_call_id=action_id,
                        content=json.dumps({"error": "操作超时，浏览器未响应"}, ensure_ascii=False),
                    )
                    self.session.update_step(act_step, "error", {"error": "timeout"})
                    yield AgentMessage(
                        type=MessageType.STATUS_UPDATE,
                        content=f"操作超时，跳过并继续",
                        step_index=act_step,
                    )
                    continue

                if self._cancelled:
                    return

                # Process the result
                result = self._latest_result or {}
                self._latest_result = None

                success = result.get("success", False)
                result_data = result.get("result")
                error = result.get("error")

                # Format result for LLM conversation
                if success:
                    result_text = json.dumps(result_data, ensure_ascii=False) if result_data is not None else "操作成功"
                else:
                    result_text = f"操作失败: {error}" if error else "操作失败"

                # Add tool result to conversation
                self.session.add_message(
                    "tool",
                    tool_call_id=action_id,
                    content=result_text,
                )

                # Update step with internal feedback
                actual = str(result_data)[:200] if result_data else ("成功" if success else f"失败: {error}")
                self.session.update_step(
                    act_step,
                    "completed" if success else "error",
                    {
                        "expected": action.description[:100],
                        "actual": actual,
                        "success": success,
                        "error": error,
                    },
                )

                # Yield observation so frontend knows result
                yield AgentMessage(
                    type=MessageType.STATUS_UPDATE,
                    content={
                        "action_id": action_id,
                        "success": success,
                        "result_preview": str(result_data)[:300] if result_data else result_text[:300],
                    },
                    step_index=act_step,
                )


    def _map_action_type(self, func_name: str) -> ActionType | None:
        """Map LLM function name to ActionType."""
        mapping = {
            "navigate": ActionType.NAVIGATE,
            "click": ActionType.CLICK,
            "type_text": ActionType.TYPE_TEXT,
            "select_option": ActionType.SELECT_OPTION,
            "set_checkbox": ActionType.SET_CHECKBOX,
            "get_form_schema": ActionType.GET_FORM_SCHEMA,
            "fill_form": ActionType.FILL_FORM,
            "read_form_values": ActionType.READ_FORM_VALUES,
            "scroll": ActionType.SCROLL,
            "extract_text": ActionType.EXTRACT_TEXT,
            "get_page_snapshot": ActionType.GET_PAGE_SNAPSHOT,
            "wait": ActionType.WAIT,
            "press_key": ActionType.PRESS_KEY,
            "go_back": ActionType.GO_BACK,
            "go_forward": ActionType.GO_FORWARD,
            "close_popup": ActionType.CLOSE_POPUP,
            "take_screenshot": ActionType.TAKE_SCREENSHOT,
            "ocr_page": ActionType.OCR_PAGE,
            "get_tabs": ActionType.GET_TABS,
            "switch_tab": ActionType.SWITCH_TAB,
            "close_tab": ActionType.CLOSE_TAB,
            "reload_page": ActionType.RELOAD_PAGE,
            "find_element": ActionType.FIND_ELEMENT,
        }
        return mapping.get(func_name)

    def _available_tools(self) -> list[dict[str, Any]]:
        """Return tools supported by the configured model."""
        if app_config.is_vision_model:
            return BROWSER_TOOLS
        vision_tool_names = {"take_screenshot"}
        return [
            tool for tool in BROWSER_TOOLS
            if tool["function"]["name"] not in vision_tool_names
        ]

    def _is_confirmation_approved(self, answer: str) -> bool:
        normalized = answer.strip().lower()
        if not normalized:
            return False
        if any(word in normalized for word in NEGATIVE_CONFIRMATION_WORDS):
            return False
        return any(word in normalized for word in AFFIRMATIVE_CONFIRMATION_WORDS)

    def _get_sensitive_action_reason(
        self,
        action_type: ActionType,
        params: dict[str, Any],
    ) -> str | None:
        """Return a human-readable reason if this action needs user confirmation."""
        action_text = self._action_text(action_type, params)
        element = self._find_referenced_element(params)
        element_text = self._element_text(element) if element else ""
        combined = f"{action_text} {element_text}".lower()

        if action_type in (ActionType.TYPE_TEXT, ActionType.FILL_FORM):
            input_type = str((element or {}).get("type") or (element or {}).get("type_") or "").lower()
            params_text = json.dumps(params, ensure_ascii=False).lower()
            if input_type == "password" or self._contains_any(combined, PASSWORD_KEYWORDS) or self._contains_any(params_text, PASSWORD_KEYWORDS):
                return "输入密码或敏感凭据"
            if params.get("press_enter") and self._looks_like_sensitive_submit_context(combined):
                return "提交表单"

        if action_type == ActionType.CLICK:
            if self._contains_any(combined, PAYMENT_KEYWORDS):
                return "支付、购买或提交订单"
            if self._contains_any(combined, DELETE_KEYWORDS):
                return "删除、移除或清空内容"
            if self._contains_any(combined, LOGIN_KEYWORDS):
                return "登录、认证或授权"
            if self._contains_any(combined, SUBMIT_KEYWORDS):
                return "提交表单"
            input_type = str((element or {}).get("type") or (element or {}).get("type_") or "").lower()
            if input_type == "submit":
                return "提交表单"

        if action_type == ActionType.PRESS_KEY:
            key = str(params.get("key", "")).lower()
            if key == "enter" and self._looks_like_sensitive_submit_context(combined):
                return "提交表单"

        return None

    def _looks_like_sensitive_submit_context(self, text: str) -> bool:
        return (
            self._contains_any(text, SUBMIT_KEYWORDS)
            or self._contains_any(text, LOGIN_KEYWORDS)
            or self._contains_any(text, PAYMENT_KEYWORDS)
            or self._contains_any(text, PASSWORD_KEYWORDS)
        )

    def _action_text(self, action_type: ActionType, params: dict[str, Any]) -> str:
        pieces = [action_type.value]
        for key in ("target", "target_type", "selector", "placeholder", "text", "key"):
            value = params.get(key)
            if value is not None:
                if key == "text" and self._contains_any(str(value).lower(), PASSWORD_KEYWORDS):
                    pieces.append("[redacted-sensitive-text]")
                else:
                    pieces.append(str(value))
        return " ".join(pieces)

    def _find_referenced_element(self, params: dict[str, Any]) -> dict[str, Any] | None:
        target = str(params.get("target", ""))
        target_type = str(params.get("target_type", ""))
        if not target or not target_type:
            return None

        elements = self._latest_snapshot_elements()
        if target_type == "index":
            for element in elements:
                if str(element.get("index", element.get("i", ""))) == target:
                    return element
        elif target_type in ("text", "placeholder"):
            needle = target.lower()
            for element in elements:
                if needle in self._element_text(element).lower():
                    return element
        return None

    def _latest_snapshot_elements(self) -> list[dict[str, Any]]:
        for message in reversed(self.session.messages):
            if message.get("role") != "tool":
                continue
            content = message.get("content")
            if not isinstance(content, str):
                continue
            try:
                data = json.loads(content)
            except (json.JSONDecodeError, TypeError):
                continue
            if isinstance(data, dict) and isinstance(data.get("elements"), list):
                return data["elements"]
        return []

    def _element_text(self, element: dict[str, Any] | None) -> str:
        if not element:
            return ""
        keys = (
            "text", "tx", "placeholder", "ph", "aria_label", "aria",
            "role", "tag", "type", "type_", "href", "hr",
        )
        return " ".join(str(element.get(key, "")) for key in keys if element.get(key))

    def _contains_any(self, text: str, keywords: tuple[str, ...]) -> bool:
        lowered = text.lower()
        return any(keyword.lower() in lowered for keyword in keywords)

    def _redact_sensitive_params(self, params: dict[str, Any]) -> dict[str, Any]:
        redacted = dict(params)
        if "text" in redacted:
            redacted["text"] = "[已隐藏]"
        return redacted

    def _format_snapshot_context(self, snapshot: PageSnapshot) -> str:
        """Format a page snapshot as context for the LLM."""
        lines = [
            f"## 当前页面信息",
            f"URL: {snapshot.url}",
            f"标题: {snapshot.title}",
            f"",
            f"### 可交互元素 ({len(snapshot.elements)} 个):",
        ]
        for el in snapshot.elements[:80]:  # Limit to avoid token overflow
            text_info = el.text[:60] if el.text else ""
            placeholder_info = el.placeholder[:40] if el.placeholder else ""
            extra = []
            if text_info:
                extra.append(f'文本="{text_info}"')
            if placeholder_info:
                extra.append(f'占位符="{placeholder_info}"')
            if el.href:
                extra.append(f'href="{el.href[:80]}"')
            if el.aria_label:
                extra.append(f'aria="{el.aria_label[:40]}"')

            line = f"  [{el.index}] <{el.tag}>"
            if el.type_:
                line += f" type={el.type_}"
            if el.role:
                line += f" role={el.role}"
            if extra:
                line += f" ({', '.join(extra)})"
            if not el.is_visible:
                line += " [隐藏]"
            lines.append(line)

        if snapshot.body_text_preview:
            lines.append("")
            lines.append(f"### 页面文本预览:\n{snapshot.body_text_preview[:2000]}")

        return "\n".join(lines)
