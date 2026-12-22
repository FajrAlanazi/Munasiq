"""Errors the domain layer raises. main.py turns every one of them into the same JSON shape."""


class AppError(Exception):
    """An expected failure. `code` is stable and safe to show; the interface translates it."""

    status = 400

    def __init__(self, code: str, status: int | None = None, detail: str = "") -> None:
        super().__init__(code)
        self.code = code
        self.status = status or self.status
        self.detail = detail  # for the audit log, never sent to the client


class StateError(AppError):
    """The task is not in a state that allows this change."""

    status = 409


class LinkError(AppError):
    """A magic link that is unknown, spent, expired or replaced."""

    status = 410


class PolicyDenied(AppError):
    """The guardrails refused a tool call or a recipient."""

    status = 422


# short English text for people reading raw API responses, the dashboard has its own translations
MESSAGES: dict[str, str] = {
    "sign_in_required": "Sign in first.",
    "wrong_key": "That access key is not valid.",
    "not_allowed": "Your role does not allow this.",
    "not_found": "Nothing here.",
    "invalid_input": "Some fields are missing or not valid.",
    "body_too_large": "The request body is over 256 KB.",
    "bad_origin": "This request came from a site that is not allowed.",
    "rate_limited": "Too many requests. Try again shortly.",
    "server_error": "Something went wrong on our side.",
    "link_invalid": "This link is not valid.",
    "link_used": "This link has already been used.",
    "link_expired": "This link has expired.",
    "link_revoked": "A newer link replaced this one.",
    "link_note_rejected": "The note was not accepted.",
    "already_blocked": "The task is already blocked.",
    "not_blocked": "The task is not blocked.",
    "task_required": "Pick a task for this kind of email.",
    "message_needs_text": "The message has no text.",
    "recipient_not_member": "The recipient is not a project member.",
    "not_task_owner": "That task belongs to someone else.",
    "task_already_done": "The task is already done.",
    "unknown_task": "There is no such task.",
    "item_not_available": "The item was already added, or has no owner.",
    "empty_transcript": "The transcript is empty.",
    "prompt_rejected": "The description was not accepted.",
    "webhook_not_configured": "Set WEBHOOK_SECRET to enable this endpoint.",
    "bad_signature": "The signature, timestamp or delivery id is not valid.",
    "bad_payload": "The transcript does not match the expected format.",
    "replayed": "This delivery was already processed.",
}


def payload(code: str, fields: list[str] | None = None) -> dict[str, object]:
    """The one error body the API returns."""
    body: dict[str, object] = {"detail": code, "message": MESSAGES.get(code, "The request could not be completed.")}
    if fields:
        body["fields"] = fields
    return body
