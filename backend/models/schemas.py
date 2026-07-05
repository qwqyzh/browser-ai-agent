"""Shared data models for the browser AI agent."""
from __future__ import annotations

from enum import Enum
from typing import Any
from pydantic import BaseModel, ConfigDict, Field


class MessageType(str, Enum):
    """Types of messages exchanged over WebSocket."""
    # Client → Server
    USER_TASK = "user_task"           # User submits a new task
    ACTION_RESULT = "action_result"   # Browser returns action execution result
    PAGE_SNAPSHOT = "page_snapshot"   # Browser returns current page state
    CANCEL_TASK = "cancel_task"       # User cancels current task

    # Server → Client
    AGENT_THOUGHT = "agent_thought"   # Agent reasoning/thinking step
    AGENT_ACTION = "agent_action"     # Agent requests browser action
    TASK_COMPLETE = "task_complete"   # Task finished successfully
    TASK_ERROR = "task_error"         # Task failed with error
    STATUS_UPDATE = "status_update"   # Connection / progress status
    CONFIRMATION_REQUEST = "confirmation_request"  # Ask user for permission


class ActionType(str, Enum):
    """Types of browser actions the agent can perform."""
    NAVIGATE = "navigate"
    CLICK = "click"
    TYPE_TEXT = "type_text"
    SELECT_OPTION = "select_option"
    SET_CHECKBOX = "set_checkbox"
    GET_FORM_SCHEMA = "get_form_schema"
    FILL_FORM = "fill_form"
    READ_FORM_VALUES = "read_form_values"
    SCROLL = "scroll"
    EXTRACT_TEXT = "extract_text"
    GET_PAGE_SNAPSHOT = "get_page_snapshot"
    WAIT = "wait"
    PRESS_KEY = "press_key"
    GO_BACK = "go_back"
    GO_FORWARD = "go_forward"
    CLOSE_POPUP = "close_popup"
    TAKE_SCREENSHOT = "take_screenshot"
    OCR_PAGE = "ocr_page"
    GET_TABS = "get_tabs"
    SWITCH_TAB = "switch_tab"
    CLOSE_TAB = "close_tab"
    RELOAD_PAGE = "reload_page"
    FIND_ELEMENT = "find_element"


class ActionRequest(BaseModel):
    """An action the agent wants the browser to execute."""
    action_id: str
    action_type: ActionType
    params: dict[str, Any] = Field(default_factory=dict)
    description: str = ""  # Human-readable description of what this action does


class ActionResult(BaseModel):
    """Result of a browser action execution."""
    action_id: str
    success: bool
    result: Any = None
    error: str | None = None


class PopupInfo(BaseModel):
    """Detected ad/popup on the page."""
    index: int
    close_index: int
    text_hint: str = ""
    can_close: bool = False


class PageElement(BaseModel):
    """Represents an interactive element on the page."""
    model_config = ConfigDict(populate_by_name=True)

    index: int
    tag: str
    text: str = ""
    type_: str = Field(default="", alias="type")
    placeholder: str = ""
    name: str = ""
    value: str = ""
    checked: bool = False
    label: str = ""
    group_label: str = ""
    section: str = ""
    selector: str = ""
    required: bool = False
    options: list[str] = Field(default_factory=list)
    href: str = ""
    aria_label: str = ""
    role: str = ""
    is_visible: bool = True
    is_interactive: bool = True
    rect: dict[str, float] = Field(default_factory=dict)


class FormFieldInfo(BaseModel):
    """Represents a structured form field on the page."""
    model_config = ConfigDict(populate_by_name=True)

    index: int
    label: str = ""
    group_label: str = ""
    section: str = ""
    tag: str = ""
    type_: str = Field(default="", alias="type")
    name: str = ""
    id: str = ""
    placeholder: str = ""
    value: str = ""
    checked: bool = False
    required: bool = False
    disabled: bool = False
    readonly: bool = False
    options: list[str] = Field(default_factory=list)
    selector: str = ""
    rect: dict[str, float] = Field(default_factory=dict)


class FormInfo(BaseModel):
    """Represents a detected form or form-like field group."""
    index: int
    name: str = ""
    selector: str = ""
    title: str = ""
    fields: list[FormFieldInfo] = Field(default_factory=list)


class PageSnapshot(BaseModel):
    """Current state of the web page."""
    url: str
    title: str
    elements: list[PageElement] = Field(default_factory=list)
    forms: list[FormInfo] = Field(default_factory=list)
    body_text_preview: str = ""
    scroll_position: dict[str, float] = Field(default_factory=dict)
    page_type: str = "normal"
    popups: list[PopupInfo] = Field(default_factory=list)


class AgentMessage(BaseModel):
    """A message in the agent's reasoning stream."""
    type: MessageType
    content: Any = None
    step_index: int | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class TaskRequest(BaseModel):
    """User-submitted task."""
    task: str
    session_id: str | None = None
