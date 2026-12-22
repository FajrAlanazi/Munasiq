"""Request, response and tool models.

Bilingual text always travels as a pair of fields, `x_ar` and `x_en`, so the interface can switch
language without another request. Request and tool models reject unknown fields on purpose.
"""
from datetime import date
from enum import StrEnum
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

Lang = Literal["ar", "en"]


# --- enums ---

class TaskStatus(StrEnum):
    TODO = "todo"
    IN_PROGRESS = "in_progress"
    BLOCKED = "blocked"
    DONE = "done"


class Priority(StrEnum):
    CRITICAL = "critical"
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"


class Risk(StrEnum):
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"
    NONE = "none"


class RiskReason(StrEnum):
    OVERDUE = "overdue"
    BLOCKED = "blocked"
    DEPENDENCY_BLOCKED = "dependency_blocked"
    BEHIND_PLAN = "behind_plan"
    DUE_SOON = "due_soon"
    ON_TRACK = "on_track"
    DONE = "done"


class Role(StrEnum):
    VIEWER = "viewer"
    COORDINATOR = "coordinator"


class Trigger(StrEnum):
    """What set the agent off. The tool allowlist is keyed on this."""

    COORDINATOR_CHAT = "coordinator_chat"
    VIEWER_CHAT = "viewer_chat"
    SCHEDULE = "schedule"
    MEETING = "meeting"


class LinkAction(StrEnum):
    COMPLETE = "complete"
    BLOCK = "block"
    NOTE = "note"


class LinkState(StrEnum):
    ACTIVE = "active"
    USED = "used"
    EXPIRED = "expired"
    REVOKED = "revoked"


class ReportKind(StrEnum):
    WEEKLY = "weekly"
    RISKS = "risks"
    WORKLOAD = "workload"
    CUSTOM = "custom"


class Severity(StrEnum):
    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"


ReportSection = Literal["kpis", "risks", "workload", "tasks", "meeting"]


# --- shared shapes ---

class Out(BaseModel):
    """Base for responses. Extra columns from a query are dropped, not leaked."""

    model_config = ConfigDict(extra="ignore")


class In(BaseModel):
    """Base for request bodies."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Bilingual(Out):
    ar: str
    en: str


class ErrorOut(Out):
    """Every failed request looks like this."""

    detail: str = Field(description="Stable error code")
    message: str = Field(description="Short English explanation")
    fields: list[str] | None = Field(None, description="Names of rejected fields, for invalid_input")


class Ok(Out):
    ok: bool = True


class Created(Out):
    id: int


# --- session and config ---

class ConfigOut(Out):
    demo: bool
    provider: Literal["demo", "hosted"]


class LoginIn(In):
    key: str = Field("", max_length=200)
    demo_role: Role | None = Field(None, description="Demo mode only: sign in without a key")


class RoleOut(Out):
    role: Role


# --- project, tasks, KPIs ---

class ProjectOut(Out):
    code: str
    name_ar: str
    name_en: str
    client_ar: str
    client_en: str
    start_date: date
    end_date: date


class PhaseOut(Out):
    id: int
    name_ar: str
    name_en: str


class MemberOut(Out):
    id: int
    name_ar: str
    name_en: str
    role_ar: str
    role_en: str
    scope_ar: str
    scope_en: str
    email: str = Field(description="Masked for viewers")
    lang: Lang
    is_coordinator: bool


class TaskOut(Out):
    id: int
    code: str
    title_ar: str
    title_en: str
    done_ar: str
    done_en: str
    workstream_id: int
    phase_ar: str
    phase_en: str
    assignee_id: int
    name_ar: str
    name_en: str
    role_ar: str
    role_en: str
    priority: Priority
    status: TaskStatus
    progress: int
    start_date: date
    due_date: date
    effort_days: int
    depends_on: int | None
    blocker_ar: str | None
    blocker_en: str | None
    completed_at: str | None
    risk: Risk
    reason: RiskReason
    days_left: int = Field(description="Negative when late")


class KpiOut(Out):
    key: Literal["completion", "spi", "on_time", "resolution"]
    value: float | None = Field(description="None when the slice has nothing to measure")
    previous: float | None = Field(description="Same figure seven days ago")
    delta: float | None
    spark: list[float | None] = Field(description="Last eight weeks, oldest first")


class TrendPoint(Out):
    day: date
    planned: float
    completion: float
    blocked: int


class WorkloadOut(Out):
    member_id: int
    name_ar: str
    name_en: str
    role_ar: str
    role_en: str
    safe: float = Field(description="Days of remaining work that is on plan")
    at_risk: float = Field(description="Days of remaining work on at-risk tasks")
    open: int
    late: int
    blocked: int


class OverviewOut(Out):
    project: ProjectOut
    as_of: date
    kpis: list[KpiOut]
    planned: float
    blocked: int
    overdue: int
    at_risk: int
    trend: list[TrendPoint]
    workload: list[WorkloadOut]
    tasks: list[TaskOut]
    breakdown: dict[TaskStatus, int]


class DirectoryOut(Out):
    members: list[MemberOut]
    phases: list[PhaseOut]
    tasks: list[TaskOut]


# --- email and magic links ---

class SendEmailIn(In):
    member_id: int = Field(ge=1)
    kind: Literal["nudge", "blocker_followup", "message"]
    task_id: int | None = Field(None, ge=1)
    note: str = Field("", max_length=300)


class EmailOut(Out):
    id: int
    direction: Literal["out", "in"]
    kind: str
    subject_ar: str
    subject_en: str
    blocks: list[dict[str, Any]] = Field(description="Paragraph, list and link blocks. Never HTML")
    delivery: str
    created_at: str
    name_ar: str
    name_en: str
    role_ar: str
    role_en: str
    address: str
    task_code: str | None
    link_state: LinkState | None
    hash_prefix: str | None
    expires_at: str | None


class LinkPath(Out):
    path: str


class TokenIn(In):
    token: str = Field(min_length=20, max_length=100, pattern=r"^[\w-]+$")


class LinkActionIn(TokenIn):
    action: LinkAction
    note: str = Field("", max_length=500)


class CardMember(Out):
    name_ar: str
    name_en: str
    role_ar: str
    role_en: str
    scope_ar: str
    scope_en: str
    lang: Lang


class CardTask(Out):
    code: str
    title_ar: str
    title_en: str
    done_ar: str
    done_en: str
    phase_ar: str
    phase_en: str
    status: TaskStatus
    progress: int
    priority: Priority
    due_date: date
    blocker_ar: str | None
    blocker_en: str | None


class WaitingTask(Out):
    code: str
    title_ar: str
    title_en: str
    name_ar: str
    name_en: str


class ActionCard(Out):
    """All a team member sees through their link: themselves, one task, and who is waiting on it."""

    member: CardMember
    task: CardTask
    waiting: list[WaitingTask]
    expires_at: str


class ActionResult(Out):
    action: LinkAction


# --- meetings ---

class LineIn(In):
    speaker: str = Field(min_length=1, max_length=80)
    text: str = Field(min_length=1, max_length=1000)


class CallIn(In):
    script_lines: int = Field(0, ge=0, le=50, description="How far the simulated call got")
    extra: list[LineIn] = Field(default_factory=list, max_length=200, description="Lines from the microphone")


class TranscriptIn(In):
    title: str = Field("", max_length=160)
    lines: list[LineIn] = Field(min_length=1, max_length=400)


class ScriptLine(Out):
    member_id: int | None
    name_ar: str
    name_en: str
    text_ar: str
    text_en: str


class MeetingLineOut(Out):
    id: int
    member_id: int | None
    speaker: str
    name_ar: str | None
    name_en: str | None
    text_ar: str
    text_en: str
    quarantined: int = Field(description="1 when the line looked like an instruction and was kept from the agent")


class MeetingItemOut(Out):
    id: int
    kind: Literal["decision", "action"]
    text_ar: str
    text_en: str
    owner_id: int | None
    name_ar: str | None
    name_en: str | None
    due_date: date | None
    task_id: int | None
    task_code: str | None


class MeetingOut(Out):
    id: int
    title_ar: str
    title_en: str
    source: str
    status: str
    created_at: str
    lines: list[MeetingLineOut]
    items: list[MeetingItemOut]


class MeetingAccepted(Out):
    meeting_id: int


class TaskCode(Out):
    code: str


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text_ar: str = Field(min_length=3, max_length=400)
    text_en: str = Field(min_length=3, max_length=400)


class ActionItem(Decision):
    owner_id: int | None = None
    due_date: date | None = None


class Minutes(BaseModel):
    """What a model has to return when it reads a transcript. Anything else is thrown away."""

    model_config = ConfigDict(extra="forbid")
    decisions: list[Decision] = Field(default_factory=list, max_length=20)
    actions: list[ActionItem] = Field(default_factory=list, max_length=20)


# --- reports ---

class ReportIn(In):
    kind: ReportKind = ReportKind.WEEKLY
    lang: Lang = "ar"
    prompt: str = Field("", max_length=500, description="For kind=custom: what the report should cover")
    phase: int | None = None
    member: int | None = None
    priority: Priority | None = None
    weeks: Literal[4, 8] | None = None


class ReportRef(Out):
    id: int
    lang: Lang
    title_ar: str
    title_en: str


class ReportOut(ReportRef):
    kind: ReportKind
    created_at: str


# --- agent ---

class ToolArgs(BaseModel):
    """Base for tool arguments.

    Forbidding extras matters: a model that invents an "email" argument is refused, not ignored.
    Strict mode stops it passing "2" where an id belongs.
    """

    model_config = ConfigDict(extra="forbid", strict=True)


class QueryKpisArgs(ToolArgs):
    pass


class ScanArgs(ToolArgs):
    send_nudges: bool = Field(False, description="Email a magic link to owners of at-risk tasks. False only lists risks.")
    max_nudges: int = Field(3, ge=1, le=5)


class NudgeArgs(ToolArgs):
    member_id: int = Field(ge=1, description="Project member id. Must be the task's assignee.")
    task_id: int = Field(ge=1)
    note: str = Field("", max_length=300, description="Optional short plain-text note. Links and addresses are removed.")


class MeetingArgs(ToolArgs):
    meeting_id: int = Field(ge=1)


class ReportArgs(ToolArgs):
    kind: Literal["weekly", "risks", "workload", "custom"] = "weekly"
    language: Lang = "ar"
    sections: list[ReportSection] = Field(default_factory=list, max_length=5, description="Only for kind=custom.")
    member_id: Annotated[int, Field(ge=1)] | None = Field(None, description="Limit a custom report to one team member.")
    email_to_coordinators: bool = False


class ToolResult(BaseModel):
    """What every tool returns, to the model and to the interface."""

    status: Literal["success", "error"] = "success"
    summary: Bilingual
    data: dict[str, Any] = Field(default_factory=dict)
    next_actions: list[str] = Field(default_factory=list)
    report: ReportRef | None = None


class ToolStep(Out):
    """One entry in the trace shown under a chat reply."""

    tool: str
    args: dict[str, Any]
    status: Literal["ok", "denied"]
    reason: str | None = None
    summary: Bilingual


class ChatIn(In):
    message: str = Field(min_length=1, max_length=2000)
    lang: Lang = "ar"


class ChatOut(Bilingual):
    trace: list[ToolStep] = Field(default_factory=list)
    report: ReportRef | None = None
    blocked: bool = False


class ChatMessageOut(Out):
    id: int
    role: Literal["user", "assistant"]
    text_ar: str
    text_en: str
    trace: list[ToolStep]
    blocked: int
    report_id: int | None
    report_ar: str | None
    report_en: str | None
    report_lang: Lang | None
    created_at: str


# --- security events ---

class ChainStatus(Out):
    ok: bool
    checked: int
    broken_at: int | None = Field(description="First entry that does not match, if any")


class AuditEntry(Out):
    seq: int
    ts: str
    actor: str
    actor_type: str
    event: str
    severity: Severity
    target: str
    detail: dict[str, Any]
    hash: str


class AuditOut(Out):
    chain: ChainStatus
    entries: list[AuditEntry]
