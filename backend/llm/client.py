"""LLM client abstraction — supports OpenAI-compatible APIs (DeepSeek, OpenAI, etc.)."""
from __future__ import annotations

import json
import logging
from typing import Any, AsyncIterator

from openai import AsyncOpenAI

from config import config

logger = logging.getLogger(__name__)


class LLMClient:
    """Async client for OpenAI-compatible LLM APIs."""

    def __init__(self):
        self._client: AsyncOpenAI | None = None

    @property
    def client(self) -> AsyncOpenAI:
        if self._client is None:
            self._client = AsyncOpenAI(
                api_key=config.DEEPSEEK_API_KEY,
                base_url=config.DEEPSEEK_BASE_URL,
            )
        return self._client

    async def chat(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        stream: bool = False,
    ) -> dict[str, Any]:
        """Send a chat completion request.

        Returns the assistant message dict with optional tool_calls.
        """
        try:
            kwargs: dict[str, Any] = {
                "model": config.LLM_MODEL,
                "messages": messages,
                "max_tokens": config.LLM_MAX_TOKENS,
                "temperature": config.LLM_TEMPERATURE,
            }
            # Disable thinking mode by default to avoid reasoning_content passthrough errors
            if not config.MODEL_REASONING_EFFORT:
                kwargs["extra_body"] = {"thinking": {"type": "disabled"}}
            if tools:
                kwargs["tools"] = tools
                kwargs["tool_choice"] = "auto"

            if stream:
                # For streaming, we collect chunks — caller should use chat_stream
                kwargs["stream"] = False

            response = await self.client.chat.completions.create(**kwargs)

            # Handle non-standard API responses (some proxies return different formats)
            if isinstance(response, str):
                logger.error(f"API returned string instead of object: {response[:500]}")
                raise ValueError(f"Unexpected API response type: {type(response)}")

            if not hasattr(response, 'choices') or not response.choices:
                logger.error(f"API response missing choices: {response}")
                raise ValueError("API response has no choices")

            choice = response.choices[0]
            result: dict[str, Any] = {
                "role": "assistant",
                "content": choice.message.content if choice.message else None,
            }
            # Preserve reasoning_content for thinking-mode models
            if choice.message and hasattr(choice.message, 'reasoning_content') and choice.message.reasoning_content:
                result["reasoning_content"] = choice.message.reasoning_content
            if choice.message and choice.message.tool_calls:
                result["tool_calls"] = [
                    {
                        "id": tc.id,
                        "type": "function",
                        "function": {
                            "name": tc.function.name,
                            "arguments": tc.function.arguments,
                        },
                    }
                    for tc in choice.message.tool_calls
                ]
            return result

        except Exception as e:
            logger.error(f"LLM chat error: {e}")
            raise

    async def chat_stream(
        self,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
    ) -> AsyncIterator[dict[str, Any]]:
        """Stream chat completion chunks.

        Yields delta dicts: {"content": "..."} or {"tool_calls": [...]}.
        """
        try:
            kwargs: dict[str, Any] = {
                "model": config.LLM_MODEL,
                "messages": messages,
                "max_tokens": config.LLM_MAX_TOKENS,
                "temperature": config.LLM_TEMPERATURE,
                "stream": True,
                "stream_options": {"include_usage": True},
            }
            if tools:
                kwargs["tools"] = tools
                kwargs["tool_choice"] = "auto"

            stream = await self.client.chat.completions.create(**kwargs)

            accumulated_tool_calls: dict[int, dict[str, Any]] = {}

            async for chunk in stream:
                delta = chunk.choices[0].delta if chunk.choices else None
                if delta is None:
                    continue

                # Content delta
                if delta.content:
                    yield {"content": delta.content}

                # Tool call deltas
                if delta.tool_calls:
                    for tc in delta.tool_calls:
                        idx = tc.index
                        if idx not in accumulated_tool_calls:
                            accumulated_tool_calls[idx] = {
                                "id": tc.id or "",
                                "type": "function",
                                "function": {"name": "", "arguments": ""},
                            }
                        if tc.id:
                            accumulated_tool_calls[idx]["id"] = tc.id
                        if tc.function:
                            if tc.function.name:
                                accumulated_tool_calls[idx]["function"]["name"] += tc.function.name
                            if tc.function.arguments:
                                accumulated_tool_calls[idx]["function"]["arguments"] += tc.function.arguments

            # After streaming, yield any complete tool calls
            if accumulated_tool_calls:
                yield {
                    "tool_calls": [
                        {
                            "id": tc["id"],
                            "type": tc["type"],
                            "function": tc["function"],
                        }
                        for tc in accumulated_tool_calls.values()
                    ]
                }

        except Exception as e:
            logger.error(f"LLM stream error: {e}")
            raise


# Singleton
llm_client = LLMClient()
