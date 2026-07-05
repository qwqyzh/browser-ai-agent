/** Shared message types between extension components. */

// ---- Message Types ----

export type ExtensionMessageType =
  | 'EXECUTE_ACTION'
  | 'ACTION_RESULT'
  | 'GET_PAGE_SNAPSHOT'
  | 'PAGE_SNAPSHOT'
  | 'HIGHLIGHT_ELEMENT'
  | 'CLEAR_HIGHLIGHT'
  | 'GET_CURRENT_TAB'
  | 'CURRENT_TAB_INFO';

// ---- Action Types ----

export type ActionType =
  | 'navigate'
  | 'click'
  | 'type_text'
  | 'select_option'
  | 'set_checkbox'
  | 'get_form_schema'
  | 'fill_form'
  | 'read_form_values'
  | 'scroll'
  | 'extract_text'
  | 'get_page_snapshot'
  | 'wait'
  | 'press_key'
  | 'go_back'
  | 'go_forward'
  | 'close_popup'
  | 'take_screenshot'
  | 'ocr_page'
  | 'get_tabs'
  | 'switch_tab'
  | 'close_tab'
  | 'reload_page'
  | 'find_element';

// ---- Data Types ----

export interface ActionRequest {
  action_id: string;
  action_type: ActionType;
  params: Record<string, any>;
  description: string;
}

export interface ActionResult {
  action_id: string;
  success: boolean;
  result?: any;
  error?: string;
}

export interface PageElement {
  index: number;
  tag: string;
  text: string;
  type: string;
  placeholder: string;
  name?: string;
  value?: string;
  checked?: boolean;
  label?: string;
  group_label?: string;
  section?: string;
  selector?: string;
  required?: boolean;
  options?: string[];
  href: string;
  aria_label: string;
  role: string;
  is_visible: boolean;
  is_interactive: boolean;
  rect: { x: number; y: number; width: number; height: number; top: number; left: number };
}

export interface PopupInfo {
  index: number;        // index of the overlay element in elements[]
  close_index: number;  // index of the close button in elements[] (-1 if not found)
  text_hint: string;    // visible text on the popup
  can_close: boolean;   // whether a close button was found
}

export interface PageSnapshot {
  url: string;
  title: string;
  elements: PageElement[];
  forms: FormInfo[];
  body_text_preview: string;
  scroll_position: { x: number; y: number };
  page_type: 'normal' | 'login' | 'captcha' | 'error' | 'loading';
  popups: PopupInfo[];
}

export interface FormFieldInfo {
  index: number;
  label: string;
  group_label: string;
  section: string;
  tag: string;
  type: string;
  name: string;
  id: string;
  placeholder: string;
  value: string;
  checked: boolean;
  required: boolean;
  disabled: boolean;
  readonly: boolean;
  options: string[];
  selector: string;
  rect: { x: number; y: number; width: number; height: number; top: number; left: number };
}

export interface FormInfo {
  index: number;
  name: string;
  selector: string;
  title: string;
  fields: FormFieldInfo[];
}

export interface ExtensionMessage {
  type: ExtensionMessageType;
  payload?: any;
}

// ---- WebSocket Message Types (matches backend) ----

export type WSMessageType =
  | 'user_task'
  | 'action_result'
  | 'page_snapshot'
  | 'cancel_task'
  | 'agent_thought'
  | 'agent_action'
  | 'task_complete'
  | 'task_error'
  | 'status_update'
  | 'confirmation_request'
  | 'connect';

export interface WSMessage {
  type: WSMessageType;
  content?: any;
  step_index?: number;
  metadata?: Record<string, any>;
  session_id?: string;
  task?: string;
}
