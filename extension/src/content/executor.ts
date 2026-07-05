/** Action executor — performs browser operations requested by the agent. */

import type { ActionResult } from '../shared/messages';
import {
  findElementByIndex,
  findElementBySelector,
  findElementByPlaceholder,
  findElementByLabel,
  findCheckboxByLabel,
  findElementByText,
  scrollToElement,
  getPageSnapshot,
  getFormSchema,
  closePopupByIndex,
} from './perception';
import { findElement, clickByDescription } from './elementFinder';
import { filterAds } from './adFilter';

/**
 * Execute a browser action and return the result.
 */
export async function executeAction(
  actionId: string,
  actionType: string,
  params: Record<string, any>
): Promise<ActionResult> {
  try {
    filterAds();

    switch (actionType) {
      case 'navigate':
        return await handleNavigate(actionId, params);
      case 'click':
        return await handleClick(actionId, params);
      case 'type_text':
        return await handleTypeText(actionId, params);
      case 'select_option':
        return await handleSelectOption(actionId, params);
      case 'set_checkbox':
        return await handleSetCheckbox(actionId, params);
      case 'get_form_schema':
        return handleGetFormSchema(actionId);
      case 'fill_form':
        return await handleFillForm(actionId, params);
      case 'read_form_values':
        return handleReadFormValues(actionId);
      case 'scroll':
        return handleScroll(actionId, params);
      case 'extract_text':
        return handleExtractText(actionId, params);
      case 'get_page_snapshot':
        return handleGetSnapshot(actionId);
      case 'wait':
        return await handleWait(actionId, params);
      case 'press_key':
        return handlePressKey(actionId, params);
      case 'go_back':
        return handleGoBack(actionId);
      case 'go_forward':
        return handleGoForward(actionId);
      case 'close_popup':
        return handleClosePopup(actionId, params);
      case 'find_element':
        return handleFindElement(actionId, params);
      default:
        return {
          action_id: actionId,
          success: false,
          error: `Unknown action type: ${actionType}`,
        };
    }
  } catch (error: any) {
    return {
      action_id: actionId,
      success: false,
      error: error.message || String(error),
    };
  }
}

async function handleNavigate(actionId: string, params: Record<string, any>): Promise<ActionResult> {
  const url = params.url as string;
  if (!url) {
    return { action_id: actionId, success: false, error: 'URL is required' };
  }

  // Normalize URL
  let fullUrl = url;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) {
    fullUrl = 'https://' + url;
  }

  window.location.href = fullUrl;

  return {
    action_id: actionId,
    success: true,
    result: { url: fullUrl, message: 'Navigating to ' + fullUrl },
  };
}

async function handleClick(actionId: string, params: Record<string, any>): Promise<ActionResult> {
  const target = params.target as string;
  const targetType = params.target_type as string;

  if (!target) {
    return { action_id: actionId, success: false, error: 'Target is required' };
  }

  let element: HTMLElement | null = null;

  switch (targetType) {
    case 'index': {
      const idx = parseInt(target, 10);
      if (isNaN(idx)) {
        return { action_id: actionId, success: false, error: `Invalid index: ${target}` };
      }
      element = findElementByIndex(idx);
      break;
    }
    case 'selector':
      element = findElementBySelector(target);
      break;
    case 'text':
      element = findElementByText(target);
      break;
    default:
      return { action_id: actionId, success: false, error: `Unknown target_type: ${targetType}` };
  }

  if (!element) {
    return {
      action_id: actionId,
      success: false,
      error: `Element not found: ${targetType}=${target}`,
    };
  }

  // Scroll element into view
  scrollToElement(element);
  await sleep(300);

  // Use one click path. Calling both click() and a synthetic MouseEvent can
  // double-trigger handlers on checkout, booking, and form-heavy pages.
  element.click();

  const elText = element.textContent?.trim().slice(0, 100) || element.getAttribute('aria-label') || '';

  return {
    action_id: actionId,
    success: true,
    result: {
      clicked: { tag: element.tagName.toLowerCase(), text: elText },
      message: `Clicked ${element.tagName.toLowerCase()} "${elText}"`,
    },
  };
}

async function handleTypeText(actionId: string, params: Record<string, any>): Promise<ActionResult> {
  const target = params.target as string;
  const targetType = params.target_type as string;
  const text = params.text as string;
  const pressEnter = params.press_enter as boolean;

  if (!target || text === undefined) {
    return { action_id: actionId, success: false, error: 'Target and text are required' };
  }

  let element: HTMLElement | null = null;

  switch (targetType) {
    case 'index': {
      const idx = parseInt(target, 10);
      if (isNaN(idx)) return { action_id: actionId, success: false, error: `Invalid index: ${target}` };
      element = findElementByIndex(idx);
      break;
    }
    case 'selector':
      element = findElementBySelector(target);
      break;
    case 'placeholder':
      element = findElementByPlaceholder(target);
      break;
    case 'label':
      element = findElementByLabel(target);
      break;
    default:
      return { action_id: actionId, success: false, error: `Unknown target_type: ${targetType}` };
  }

  if (!element) {
    return {
      action_id: actionId,
      success: false,
      error: `Input element not found: ${targetType}=${target}`,
    };
  }

  // Check if it's an input/textarea
  const tag = element.tagName.toLowerCase();
  if (!['input', 'textarea', 'select'].includes(tag) && !(element as any).isContentEditable) {
    return {
      action_id: actionId,
      success: false,
      error: `Element <${tag}> does not accept text input`,
    };
  }

  scrollToElement(element);
  await sleep(200);

  // Focus the element
  (element as HTMLInputElement).focus();

  // Handle different element types
  if ((tag === 'input' || tag === 'textarea') && (element as HTMLInputElement).type !== 'checkbox' && (element as HTMLInputElement).type !== 'radio') {
    const input = element as HTMLInputElement;
    setNativeValue(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  } else if ((element as HTMLInputElement).type === 'checkbox' || (element as HTMLInputElement).type === 'radio') {
    // Check the checkbox/radio if the text/value matches
    const input = element as HTMLInputElement;
    const label = (input.labels?.[0]?.textContent || input.value || '').toLowerCase();
    if (text && label.includes(text.toLowerCase())) {
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new Event('click', { bubbles: true }));
    }
  } else if (tag === 'select') {
    const select = element as HTMLSelectElement;
    for (const opt of select.options) {
      if (opt.text.includes(text) || opt.value.includes(text)) {
        select.value = opt.value;
        break;
      }
    }
    select.dispatchEvent(new Event('change', { bubbles: true }));
  } else if ((element as any).isContentEditable) {
    setContentEditableText(element, text);
    element.dispatchEvent(new Event('input', { bubbles: true }));
  }

  if (pressEnter) {
    await sleep(100);
    element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
    element.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true }));

  }

  return {
    action_id: actionId,
    success: true,
    result: {
      typed: text.slice(0, 200),
      into: `${element.tagName.toLowerCase()}[${(element as HTMLInputElement).type || 'text'}]`,
      press_enter: pressEnter || false,
      message: `Typed "${text.slice(0, 50)}" into ${element.tagName.toLowerCase()}`,
    },
  };
}

async function handleSelectOption(actionId: string, params: Record<string, any>): Promise<ActionResult> {
  const label = String(params.label || params.field_label || params.target || '');
  const option = String(params.option || params.value || params.text || '');
  if (!label || !option) {
    return { action_id: actionId, success: false, error: 'Field label and option are required' };
  }

  const element = findElementByLabel(label);
  if (!element) {
    return { action_id: actionId, success: false, error: `Select field not found: ${label}` };
  }

  const selected = setControlValue(element, option);
  if (!selected) {
    return { action_id: actionId, success: false, error: `Option not found for ${label}: ${option}` };
  }

  await settleAfterInput(element);
  return {
    action_id: actionId,
    success: true,
    result: {
      label,
      option,
      value: getElementValue(element),
      message: `Selected "${option}" for "${label}"`,
    },
  };
}

async function handleSetCheckbox(actionId: string, params: Record<string, any>): Promise<ActionResult> {
  const label = String(params.label || params.option || params.value || params.target || '');
  const groupLabel = String(params.group_label || params.group || params.field_label || '');
  const checked = params.checked !== false;
  if (!label) {
    return { action_id: actionId, success: false, error: 'Checkbox label is required' };
  }

  const element = findCheckboxByLabel(label, groupLabel);
  if (!element) {
    return { action_id: actionId, success: false, error: `Checkbox not found: ${groupLabel ? groupLabel + ' / ' : ''}${label}` };
  }

  scrollToElement(element);
  await sleep(150);
  element.checked = checked;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));

  return {
    action_id: actionId,
    success: true,
    result: {
      label,
      group_label: groupLabel,
      checked,
      value: element.value,
    },
  };
}

function handleGetFormSchema(actionId: string): ActionResult {
  return {
    action_id: actionId,
    success: true,
    result: { forms: getFormSchema() },
  };
}

async function handleFillForm(actionId: string, params: Record<string, any>): Promise<ActionResult> {
  const values = normalizeFormValues(params);
  if (values.length === 0) {
    return { action_id: actionId, success: false, error: 'No form values provided' };
  }

  const filled: any[] = [];
  const failed: any[] = [];

  for (const item of values) {
    const label = String(item.label || item.field || item.name || '');
    const value = item.value;
    if (!label || value === undefined || value === null || value === '') {
      failed.push({ label, value, error: 'empty label or value' });
      continue;
    }

    const valueList = Array.isArray(value) ? value : [value];
    const checkboxHits: any[] = [];
    for (const oneValue of valueList) {
      const checkbox = findCheckboxByLabel(String(oneValue), label);
      if (checkbox) {
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('input', { bubbles: true }));
        checkbox.dispatchEvent(new Event('change', { bubbles: true }));
        checkboxHits.push({ value: String(oneValue), checked: true });
      }
    }
    if (checkboxHits.length > 0) {
      filled.push({ label, type: 'checkbox_group', values: checkboxHits });
      continue;
    }

    const element = findElementByLabel(label);
    if (!element) {
      failed.push({ label, value, error: 'field not found' });
      continue;
    }

    const ok = setControlValue(element, Array.isArray(value) ? value.join(', ') : String(value));
    if (!ok) {
      failed.push({ label, value, error: 'value not accepted' });
      continue;
    }

    await settleAfterInput(element);
    filled.push({
      label,
      tag: element.tagName.toLowerCase(),
      type: (element as HTMLInputElement).type || '',
      value: redactValueForResult(element, getElementValue(element)),
    });
  }

  return {
    action_id: actionId,
    success: filled.length > 0,
    result: { filled, failed, filled_count: filled.length, failed_count: failed.length },
    error: filled.length === 0 ? 'No fields were filled' : undefined,
  };
}

function handleReadFormValues(actionId: string): ActionResult {
  const forms = getFormSchema();
  return {
    action_id: actionId,
    success: true,
    result: {
      forms: forms.map(form => ({
        index: form.index,
        title: form.title,
        fields: form.fields.map(field => ({
          label: field.label,
          group_label: field.group_label,
          section: field.section,
          type: field.type,
          value: field.type === 'password' ? '[redacted]' : field.value,
          checked: field.checked,
          required: field.required,
        })),
      })),
    },
  };
}

function handleScroll(actionId: string, params: Record<string, any>): ActionResult {
  const direction = (params.direction as string) || 'down';
  const amount = (params.amount as string) || 'medium';

  const amounts: Record<string, number> = {
    small: 200,
    medium: 500,
    large: 1000,
  };

  const pixels = amounts[amount] || 500;
  const delta = direction === 'down' ? pixels : -pixels;

  if (amount === 'top') {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } else if (amount === 'bottom') {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  } else {
    window.scrollBy({ top: delta, behavior: 'smooth' });
  }

  return {
    action_id: actionId,
    success: true,
    result: {
      scrolled: direction,
      amount,
      current_scroll: { x: window.scrollX, y: window.scrollY },
    },
  };
}

function handleExtractText(actionId: string, params: Record<string, any>): ActionResult {
  const target = params.target as string;
  const targetType = params.target_type as string;
  const maxLength = (params.max_length as number) || 5000;

  let text = '';

  if (targetType === 'body') {
    // Get all visible text
    filterAds();
    const clone = document.body.cloneNode(true) as HTMLElement;
    clone.querySelectorAll(
      'script, style, noscript, [aria-hidden="true"], [data-browser-ai-agent-ad-hidden="true"]',
    ).forEach(e => e.remove());
    text = clone.innerText || '';
  } else if (targetType === 'index') {
    const idx = parseInt(target, 10);
    const element = !isNaN(idx) ? findElementByIndex(idx) : null;
    text = element ? (element as HTMLElement).innerText || '' : '';
  } else if (targetType === 'selector') {
    try {
      const elements = document.querySelectorAll(target);
      text = Array.from(elements).map(el => (el as HTMLElement).innerText || '').join('\n');
    } catch {
      return { action_id: actionId, success: false, error: `Invalid selector: ${target}` };
    }
  }

  text = text.trim().slice(0, maxLength);

  return {
    action_id: actionId,
    success: true,
    result: {
      text,
      length: text.length,
      truncated: text.length >= maxLength,
    },
  };
}

function handleGetSnapshot(actionId: string): ActionResult {
  const snapshot = getPageSnapshot();

  return {
    action_id: actionId,
    success: true,
    result: snapshot,
  };
}

async function handleWait(actionId: string, params: Record<string, any>): Promise<ActionResult> {
  const ms = Math.min(params.milliseconds as number || 1000, 10000); // Max 10s
  await sleep(ms);
  return {
    action_id: actionId,
    success: true,
    result: { waited_ms: ms },
  };
}

function handlePressKey(actionId: string, params: Record<string, any>): ActionResult {
  const key = params.key as string;
  if (!key) {
    return { action_id: actionId, success: false, error: 'Key is required' };
  }

  document.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
  document.dispatchEvent(new KeyboardEvent('keyup', { key, code: key, bubbles: true }));

  return {
    action_id: actionId,
    success: true,
    result: { pressed: key },
  };
}

function handleGoBack(actionId: string): ActionResult {
  window.history.back();
  return {
    action_id: actionId,
    success: true,
    result: { message: 'Navigating back' },
  };
}

function handleClosePopup(actionId: string, params: Record<string, any>): ActionResult {
  const popupIndex = params.popup_index ?? params.index ?? 0;

  const closed = closePopupByIndex(popupIndex);

  if (closed) {
    return {
      action_id: actionId,
      success: true,
      result: { message: `弹窗 #${popupIndex} 已关闭` },
    };
  }

  return {
    action_id: actionId,
    success: false,
    error: `无法关闭弹窗 #${popupIndex}，未找到关闭按钮`,
  };
}

function handleFindElement(actionId: string, params: Record<string, any>): ActionResult {
  const description = params.description || params.query || '';
  if (!description) {
    return { action_id: actionId, success: false, error: '需要提供元素描述' };
  }
  const matches = findElement(description);
  if (params.click_if_found && matches.length > 0) {
    const clicked = clickByDescription(description);
    if (clicked.success) {
      return {
        action_id: actionId, success: true,
        result: { clicked: clicked.result, top_matches: matches.slice(0, 3) },
      };
    }
  }
  return {
    action_id: actionId, success: true,
    result: { matches: matches.slice(0, 5), description },
  };
}

function handleGoForward(actionId: string): ActionResult {
  window.history.forward();
  return {
    action_id: actionId,
    success: true,
    result: { message: 'Navigating forward' },
  };
}

function normalizeFormValues(params: Record<string, any>): Array<{ label: string; value: any; field?: string; name?: string }> {
  const raw = params.values || params.fields || params.data || params;
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') {
    return Object.entries(raw)
      .filter(([key]) => !['confirmed_sensitive_action'].includes(key))
      .map(([label, value]) => ({ label, value }));
  }
  return [];
}

function setControlValue(element: HTMLElement, value: string): boolean {
  const tag = element.tagName.toLowerCase();
  const input = element as HTMLInputElement;
  const normalizedValue = value.trim();

  scrollToElement(element);
  element.focus();

  if (tag === 'select') {
    const select = element as HTMLSelectElement;
    const normalized = normalizeForMatch(normalizedValue);
    const option = Array.from(select.options).find(opt => {
      const text = normalizeForMatch(opt.textContent || '');
      const val = normalizeForMatch(opt.value || '');
      return text === normalized || val === normalized || text.includes(normalized) || normalized.includes(text);
    });
    if (!option) return false;
    select.value = option.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  if (input.type === 'checkbox' || input.type === 'radio') {
    input.checked = truthyValue(normalizedValue);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  if (tag === 'input' || tag === 'textarea') {
    setNativeValue(input, normalizeInputValue(input, normalizedValue));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  if (element.isContentEditable) {
    setContentEditableText(element, normalizedValue);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  return false;
}

function normalizeInputValue(input: HTMLInputElement, value: string): string {
  if (input.type === 'date') {
    const date = value.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/) ||
      value.match(/(\d{4})(\d{2})(\d{2})/);
    if (date) {
      const [, year, month, day] = date;
      return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
  }
  return value;
}

function setNativeValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = input instanceof HTMLTextAreaElement
    ? HTMLTextAreaElement.prototype
    : HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');

  if (descriptor?.set) {
    descriptor.set.call(input, value);
  } else {
    input.value = value;
  }
}

function setContentEditableText(element: HTMLElement, value: string): void {
  element.textContent = value;
}

function getElementValue(element: HTMLElement): string {
  const input = element as HTMLInputElement;
  const tag = element.tagName.toLowerCase();
  if (input.type === 'password') return '';
  if (input.type === 'checkbox' || input.type === 'radio') return String(input.checked);
  if (tag === 'select') {
    const select = element as HTMLSelectElement;
    return select.selectedOptions[0]?.textContent?.trim() || select.value || '';
  }
  if (tag === 'input' || tag === 'textarea') return input.value || '';
  if (element.isContentEditable) return element.innerText || element.textContent || '';
  return input.value || '';
}

async function settleAfterInput(element: HTMLElement): Promise<void> {
  await sleep(80);
  element.dispatchEvent(new Event('blur', { bubbles: true }));
  await sleep(80);
}

function truthyValue(value: string): boolean {
  const normalized = value.toLowerCase();
  return !['false', '0', 'no', '否', '不', '取消', 'unchecked'].includes(normalized);
}

function redactValueForResult(element: HTMLElement, value: string): string {
  const input = element as HTMLInputElement;
  if (input.type === 'password') return '[redacted]';
  return value;
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[＊*：:\s_\-\/]+/g, '');
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
