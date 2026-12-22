"""One small interface over the hosted models and the offline planner.

Neutral message shapes used by the loop:
  {"role": "user", "text"}  {"role": "assistant", "text", "calls": [Call]}  {"role": "tool", "id", "name", "result"}
"""
import json
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx

from ..config import get_settings

Message = dict[str, Any]


@dataclass(frozen=True)
class ToolSpec:
    name: str
    description: str
    schema: dict[str, Any]


@dataclass
class Call:
    id: str
    name: str
    args: dict[str, Any]


@dataclass
class Turn:
    text: str = ""
    calls: list[Call] = field(default_factory=list)


class ProviderError(Exception):
    """The model could not be reached or sent back something unreadable."""


class Provider(Protocol):
    def complete(self, system: str, messages: list[Message], tools: list[ToolSpec]) -> Turn: ...


def _post(url: str, headers: dict[str, str], body: dict[str, Any]) -> Any:
    try:
        r = httpx.post(url, headers=headers, json=body, timeout=60)
        r.raise_for_status()
        return r.json()
    except (httpx.HTTPError, ValueError) as exc:
        # type only, some SDK errors echo request headers back
        raise ProviderError(type(exc).__name__) from None


def _args(raw: Any) -> dict[str, Any]:
    if isinstance(raw, dict):
        return raw
    try:
        value = json.loads(raw or "{}")
    except json.JSONDecodeError:
        return {"_malformed": True}  # fails extra=forbid, so the model is told and can retry
    return value if isinstance(value, dict) else {"_malformed": True}


class ChatCompletions:
    """OpenAI and OpenRouter speak the same dialect."""

    def __init__(self, base: str) -> None:
        self.base = base

    def complete(self, system: str, messages: list[Message], tools: list[ToolSpec]) -> Turn:
        s = get_settings()
        out: list[Message] = [{"role": "system", "content": system}]
        for m in messages:
            if m["role"] == "tool":
                out.append({"role": "tool", "tool_call_id": m["id"], "content": json.dumps(m["result"], ensure_ascii=False)})
            elif m.get("calls"):
                out.append({"role": "assistant", "content": m["text"] or None, "tool_calls": [
                    {"id": c.id, "type": "function", "function": {"name": c.name, "arguments": json.dumps(c.args)}}
                    for c in m["calls"]]})
            else:
                out.append({"role": m["role"], "content": m["text"]})
        body: dict[str, Any] = {"model": s.llm_model, "messages": out}
        if tools:
            body["tools"] = [{"type": "function", "function": {
                "name": t.name, "description": t.description, "parameters": t.schema}} for t in tools]
        data = _post(f"{self.base}/chat/completions", {"Authorization": f"Bearer {s.llm_api_key.get_secret_value()}"}, body)
        try:
            msg = data["choices"][0]["message"]
            return Turn(msg.get("content") or "", [
                Call(c["id"], c["function"]["name"], _args(c["function"].get("arguments"))) for c in msg.get("tool_calls") or []])
        except (KeyError, IndexError, TypeError):
            raise ProviderError("unexpected_response") from None


class Messages:
    """The messages API: system prompt on its own, tool results inside user turns."""

    def complete(self, system: str, messages: list[Message], tools: list[ToolSpec]) -> Turn:
        s = get_settings()
        out: list[Message] = []
        for m in messages:
            if m["role"] == "tool":
                block = {"type": "tool_result", "tool_use_id": m["id"], "content": json.dumps(m["result"], ensure_ascii=False)}
                # parallel results have to share one user message
                if out and out[-1]["role"] == "user" and isinstance(out[-1]["content"], list):
                    out[-1]["content"].append(block)
                else:
                    out.append({"role": "user", "content": [block]})
            elif m.get("calls"):
                out.append({"role": "assistant", "content": ([{"type": "text", "text": m["text"]}] if m["text"] else []) + [
                    {"type": "tool_use", "id": c.id, "name": c.name, "input": c.args} for c in m["calls"]]})
            else:
                out.append({"role": m["role"], "content": m["text"]})
        body: dict[str, Any] = {"model": s.llm_model, "max_tokens": 2000, "system": system, "messages": out}
        if tools:
            body["tools"] = [{"name": t.name, "description": t.description, "input_schema": t.schema} for t in tools]
        data = _post("https://api.anthropic.com/v1/messages",
                     {"x-api-key": s.llm_api_key.get_secret_value(), "anthropic-version": "2023-06-01"}, body)
        try:
            return Turn("".join(b["text"] for b in data["content"] if b["type"] == "text"),
                        [Call(b["id"], b["name"], _args(b["input"])) for b in data["content"] if b["type"] == "tool_use"])
        except (KeyError, TypeError):
            raise ProviderError("unexpected_response") from None


def hosted() -> Provider | None:
    """The configured model, or None when running without a key."""
    name = get_settings().llm_provider
    if name == "openai":
        return ChatCompletions("https://api.openai.com/v1")
    if name == "openrouter":
        return ChatCompletions("https://openrouter.ai/api/v1")
    if name == "anthropic":
        return Messages()
    return None
