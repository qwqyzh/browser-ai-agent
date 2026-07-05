/** Page perception — extracts structured information from the current webpage. */

import type { FormFieldInfo, FormInfo, PageElement, PageSnapshot, PopupInfo } from '../shared/messages';
import { filterAds } from './adFilter';

let elementIndexes = new WeakMap<HTMLElement, number>();
const indexedElements = new Map<number, HTMLElement>();

/** HTML tags that are interactive or contain meaningful information. */
const INTERACTIVE_TAGS = new Set([
  'a', 'button', 'input', 'select', 'textarea', 'form',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'span', 'div',
  'li', 'td', 'th', 'label', 'option', 'nav', 'header', 'main',
  'article', 'section', 'img', 'video', 'audio',
]);

/** Tags that accept user input. */
const INPUT_TAGS = new Set(['input', 'textarea', 'select']);

/** Roles considered interactive for accessibility. */
const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'textbox', 'searchbox', 'combobox',
  'listbox', 'menuitem', 'option', 'checkbox', 'radio',
  'switch', 'tab', 'menubar', 'toolbar',
]);

/** Generate a page snapshot for the agent. */
export function getPageSnapshot(): PageSnapshot {
  filterAds();

  const elements = extractInteractiveElements();
  const bodyText = extractVisibleText();

  return {
    url: window.location.href,
    title: document.title,
    elements,
    forms: extractForms(),
    body_text_preview: bodyText.slice(0, 3000),
    scroll_position: { x: window.scrollX, y: window.scrollY },
    page_type: detectPageType(),
    popups: detectPopups(elements),
  };
}

/** Return a compact schema of forms and form-like controls on the page. */
export function getFormSchema(): FormInfo[] {
  filterAds();
  extractInteractiveElements();
  return extractForms();
}

/** Detect if current page is a login/sign-in page. */
function detectPageType(): 'normal' | 'login' | 'captcha' | 'error' | 'loading' {
  const url = window.location.href.toLowerCase();
  const bodyText = document.body?.innerText?.toLowerCase() || '';

  const loginUrlPatterns = ['/login', '/signin', '/auth', '/sso', '/oauth', '/account'];
  if (loginUrlPatterns.some(p => url.includes(p))) return 'login';

  if (document.querySelector('input[type="password"]')) return 'login';

  const loginTexts = ['登录', 'sign in', '登入', '用户名', '密码', 'username', 'password'];
  if (loginTexts.filter(t => bodyText.includes(t)).length >= 2) return 'login';

  const captchaPatterns = ['captcha', '验证码', 'recaptcha', 'hcaptcha'];
  if (captchaPatterns.some(p => bodyText.includes(p))) return 'captcha';

  const errorPatterns = ['404', '500', 'not found', 'server error', 'page not found', 'access denied', 'forbidden'];
  if (errorPatterns.some(p => bodyText.includes(p) || document.title.toLowerCase().includes(p))) return 'error';

  if (document.readyState !== 'complete') return 'loading';

  return 'normal';
}

function extractInteractiveElements(): PageElement[] {
  resetElementIndexCache();

  const results: PageElement[] = [];
  const allElements = document.querySelectorAll('*');
  let index = 0;

  allElements.forEach((el) => {
    if (index >= 200) return;

    const htmlEl = el as HTMLElement;
    const tag = htmlEl.tagName.toLowerCase();

    if (!INTERACTIVE_TAGS.has(tag) && !isInteractive(htmlEl)) return;

    const isVisibleElement = isVisible(htmlEl);
    if (!isVisibleElement && tag !== 'meta' && tag !== 'title') return;

    rememberElementIndex(index, htmlEl);

    const rect = htmlEl.getBoundingClientRect();
    const fieldInfo = isFormControl(htmlEl) ? getFormFieldInfo(htmlEl, index) : null;

    results.push({
      index,
      tag,
      text: getElementText(htmlEl, tag),
      type: (htmlEl as HTMLInputElement).type || '',
      placeholder: (htmlEl as HTMLInputElement).placeholder || '',
      name: (htmlEl as HTMLInputElement).name || '',
      value: getControlValue(htmlEl),
      checked: (htmlEl as HTMLInputElement).checked || false,
      label: fieldInfo?.label || getAccessibleLabel(htmlEl),
      group_label: fieldInfo?.group_label || '',
      section: fieldInfo?.section || getSectionTitle(htmlEl),
      selector: buildSelector(htmlEl),
      required: Boolean((htmlEl as HTMLInputElement).required || htmlEl.getAttribute('aria-required') === 'true'),
      options: getOptions(htmlEl),
      href: (htmlEl as HTMLAnchorElement).href || '',
      aria_label: htmlEl.getAttribute('aria-label') || '',
      role: htmlEl.getAttribute('role') || '',
      is_visible: isVisibleElement,
      is_interactive: isInteractive(htmlEl),
      rect: {
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        top: rect.top,
        left: rect.left,
      },
    });

    index++;
  });

  return results;
}

function resetElementIndexCache(): void {
  indexedElements.clear();
  elementIndexes = new WeakMap<HTMLElement, number>();
}

function rememberElementIndex(index: number, el: HTMLElement): void {
  indexedElements.set(index, el);
  elementIndexes.set(el, index);
}

function isInteractive(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  if (['a', 'button', 'input', 'select', 'textarea', 'details', 'summary'].includes(tag)) return true;
  if (el.hasAttribute('onclick') || el.getAttribute('onClick')) return true;

  const role = el.getAttribute('role');
  if (role && INTERACTIVE_ROLES.has(role)) return true;
  if (el.hasAttribute('tabindex')) return true;
  if ((el as any).form !== undefined) return true;
  if (window.getComputedStyle(el).cursor === 'pointer') return true;

  const events = (el as any).__reactEventHandlers || (el as any).__eventListeners;
  return Boolean(events);
}

function isVisible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  const style = window.getComputedStyle(el);
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.opacity !== '0' &&
    rect.width > 0 &&
    rect.height > 0 &&
    el.dataset.browserAiAgentAdHidden !== 'true'
  );
}

function isFormControl(el: HTMLElement): boolean {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute('role') || '').toLowerCase();
  return (
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    el.isContentEditable ||
    ['textbox', 'searchbox', 'combobox', 'checkbox', 'radio', 'switch'].includes(role)
  );
}

function getElementText(el: HTMLElement, tag: string): string {
  if (INPUT_TAGS.has(tag)) {
    const input = el as HTMLInputElement;
    const value = input.type === 'password' ? '' : input.value;
    return value || input.placeholder || input.name || getAccessibleLabel(el);
  }

  if (tag === 'img') return (el as HTMLImageElement).alt || '';

  let text = '';
  for (const child of el.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      text += child.textContent || '';
    } else if (child.nodeType === Node.ELEMENT_NODE) {
      const childEl = child as HTMLElement;
      const childTag = childEl.tagName.toLowerCase();
      if (!['a', 'button', 'input', 'select', 'textarea'].includes(childTag)) {
        text += childEl.textContent?.trim() || '';
      }
    }
  }

  return normalizeText(text).slice(0, 200);
}

function extractVisibleText(): string {
  filterAds();

  const contentSelectors = [
    'main', 'article', '[role="main"]',
    '.content', '.main-content', '#content', '#main',
    '.post', '.article', '.entry',
  ];

  for (const selector of contentSelectors) {
    const el = document.querySelector(selector);
    if (el && el.textContent && el.textContent.trim().length > 100) {
      return (el as HTMLElement).innerText.slice(0, 3000);
    }
  }

  const body = document.body;
  if (!body) return '';

  const clone = body.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(
    'script, style, noscript, [aria-hidden="true"], [data-browser-ai-agent-ad-hidden="true"]',
  ).forEach(e => e.remove());
  return clone.innerText.slice(0, 3000);
}

function extractForms(): FormInfo[] {
  const forms: FormInfo[] = [];
  const formEls = Array.from(document.querySelectorAll<HTMLFormElement>('form')).filter(isVisible);

  formEls.forEach((formEl, formIndex) => {
    const fields = collectFields(formEl);
    if (fields.length === 0) return;

    forms.push({
      index: formIndex,
      name: formEl.name || formEl.id || '',
      selector: buildSelector(formEl),
      title: findNearbyTitle(formEl),
      fields,
    });
  });

  if (forms.length === 0) {
    const fields = collectFields(document.body);
    if (fields.length > 0) {
      forms.push({
        index: 0,
        name: 'page',
        selector: 'body',
        title: document.title || findNearbyTitle(document.body),
        fields,
      });
    }
  }

  return forms;
}

function collectFields(root: ParentNode): FormFieldInfo[] {
  const controls = Array.from(root.querySelectorAll<HTMLElement>(
    'input:not([type="hidden"]), textarea, select, [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"]',
  ));

  return controls
    .filter(control => isVisible(control))
    .map(control => getFormFieldInfo(control, getElementIndex(control)))
    .filter(field => Boolean(field.label || field.placeholder || field.name || field.options.length > 0));
}

function getFormFieldInfo(control: HTMLElement, index: number): FormFieldInfo {
  const input = control as HTMLInputElement;
  const rect = control.getBoundingClientRect();
  const tag = control.tagName.toLowerCase();
  const type = input.type || control.getAttribute('role') || tag;

  return {
    index,
    label: getControlLabel(control),
    group_label: getGroupLabel(control),
    section: getSectionTitle(control),
    tag,
    type,
    name: input.name || '',
    id: control.id || '',
    placeholder: input.placeholder || '',
    value: getControlValue(control),
    checked: Boolean(input.checked),
    required: Boolean(input.required || control.getAttribute('aria-required') === 'true'),
    disabled: Boolean(input.disabled || control.getAttribute('aria-disabled') === 'true'),
    readonly: Boolean(input.readOnly || control.getAttribute('aria-readonly') === 'true'),
    options: getOptions(control),
    selector: buildSelector(control),
    rect: {
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      top: rect.top,
      left: rect.left,
    },
  };
}

function getElementIndex(el: HTMLElement): number {
  const cached = elementIndexes.get(el);
  if (typeof cached === 'number') return cached;

  const controls = Array.from(document.querySelectorAll<HTMLElement>(
    'input:not([type="hidden"]), textarea, select, button, a, [role="button"], [role="link"], [contenteditable="true"]',
  ));
  const idx = controls.indexOf(el);
  return idx >= 0 ? idx : -1;
}

function getControlValue(control: HTMLElement): string {
  const input = control as HTMLInputElement;
  const tag = control.tagName.toLowerCase();

  if (input.type === 'password') return '';
  if (input.type === 'checkbox' || input.type === 'radio') return input.value || getControlLabel(control);
  if (tag === 'select') {
    const select = control as HTMLSelectElement;
    return select.selectedOptions[0]?.textContent?.trim() || select.value || '';
  }
  if (tag === 'input' || tag === 'textarea') return input.value || '';
  if (control.isContentEditable) return control.innerText || control.textContent || '';
  return input.value || '';
}

function getOptions(control: HTMLElement): string[] {
  const tag = control.tagName.toLowerCase();
  if (tag !== 'select') return [];

  const select = control as HTMLSelectElement;
  return Array.from(select.options)
    .map(option => normalizeText(option.textContent || option.value || ''))
    .filter(Boolean);
}

function getControlLabel(control: HTMLElement): string {
  const direct = getDirectControlLabel(control);
  if (direct) return direct;

  const fieldLabel = getFieldContainerLabel(control);
  if (fieldLabel) return fieldLabel;

  return normalizeText(
    control.getAttribute('aria-label') ||
    control.getAttribute('title') ||
    (control as HTMLInputElement).placeholder ||
    (control as HTMLInputElement).name ||
    control.id ||
    '',
  );
}

function getDirectControlLabel(control: HTMLElement): string {
  const input = control as HTMLInputElement;
  const labels = input.labels ? Array.from(input.labels) : [];
  for (const label of labels) {
    const text = cleanLabel(label.textContent || '');
    if (text) return text;
  }

  if (control.id) {
    const explicit = document.querySelector<HTMLLabelElement>(`label[for="${cssEscape(control.id)}"]`);
    if (explicit) {
      const text = cleanLabel(explicit.textContent || '');
      if (text) return text;
    }
  }

  const ariaLabelledBy = control.getAttribute('aria-labelledby');
  if (ariaLabelledBy) {
    const text = ariaLabelledBy
      .split(/\s+/)
      .map(id => document.getElementById(id)?.textContent || '')
      .join(' ');
    if (cleanLabel(text)) return cleanLabel(text);
  }

  const wrapped = control.closest('label');
  if (wrapped) {
    const text = cleanLabel(wrapped.textContent || '');
    if (text) return text;
  }

  return normalizeText(control.getAttribute('aria-label') || '');
}

function getFieldContainerLabel(control: HTMLElement): string {
  const field = control.closest('.field, .form-field, .form-item, .ant-form-item, .el-form-item, [data-field]');
  if (!field) return '';

  const directLabel = Array.from(field.children).find(child =>
    child.tagName?.toLowerCase() === 'label' ||
    Boolean(child.getAttribute?.('class')?.toLowerCase().includes('label'))
  ) as HTMLElement | undefined;

  if (directLabel) return cleanLabel(directLabel.textContent || '');

  const anyLabel = field.querySelector('label, [class*="label"], [class*="Label"]');
  return anyLabel ? cleanLabel(anyLabel.textContent || '') : '';
}

function getGroupLabel(control: HTMLElement): string {
  const input = control as HTMLInputElement;
  const type = (input.type || control.getAttribute('role') || '').toLowerCase();
  if (!['checkbox', 'radio', 'switch'].includes(type)) return '';

  const field = control.closest('.field, fieldset, [role="group"], .checkbox-group, .radio-group');
  if (!field) return '';

  const legend = field.querySelector('legend');
  if (legend) return cleanLabel(legend.textContent || '');

  const parentField = field.closest('.field');
  if (parentField) {
    const label = Array.from(parentField.children).find(child => child.tagName?.toLowerCase() === 'label');
    if (label) return cleanLabel(label.textContent || '');
  }

  const previous = previousTextSibling(field as HTMLElement);
  return cleanLabel(previous);
}

function getAccessibleLabel(el: HTMLElement): string {
  return getControlLabel(el) || normalizeText(el.getAttribute('aria-label') || el.getAttribute('title') || '');
}

function getSectionTitle(el: HTMLElement): string {
  const section = el.closest('.section, section, fieldset, article, [role="group"]') as HTMLElement | null;
  if (section) {
    const title = section.querySelector<HTMLElement>('.section-title, legend, h1, h2, h3, h4, [role="heading"]');
    if (title) return cleanLabel(title.innerText || title.textContent || '');
  }

  let current: HTMLElement | null = el;
  for (let depth = 0; current && depth < 6; depth++) {
    const prev = previousHeading(current);
    if (prev) return cleanLabel(prev.innerText || prev.textContent || '');
    current = current.parentElement;
  }

  return '';
}

function previousHeading(el: HTMLElement): HTMLElement | null {
  let current: Element | null = el.previousElementSibling;
  while (current) {
    if (/^h[1-6]$/i.test(current.tagName) || current.getAttribute('role') === 'heading' || current.className.toString().toLowerCase().includes('title')) {
      return current as HTMLElement;
    }
    current = current.previousElementSibling;
  }
  return null;
}

function previousTextSibling(el: HTMLElement): string {
  let current: Element | null = el.previousElementSibling;
  while (current) {
    const text = normalizeText((current as HTMLElement).innerText || current.textContent || '');
    if (text) return text;
    current = current.previousElementSibling;
  }
  return '';
}

function findNearbyTitle(el: HTMLElement): string {
  const ownHeading = el.querySelector<HTMLElement>('h1, h2, h3, h4, legend, [role="heading"], .section-title');
  if (ownHeading) return cleanLabel(ownHeading.innerText || ownHeading.textContent || '');
  const prev = previousHeading(el);
  if (prev) return cleanLabel(prev.innerText || prev.textContent || '');
  return document.title || '';
}

function buildSelector(el: HTMLElement): string {
  if (el.id) return `#${cssEscape(el.id)}`;

  const name = (el as HTMLInputElement).name;
  if (name) return `${el.tagName.toLowerCase()}[name="${cssEscape(name)}"]`;

  return nthOfTypeSelector(el);
}

function nthOfTypeSelector(el: HTMLElement): string {
  const parts: string[] = [];
  let current: HTMLElement | null = el;

  while (current && current !== document.body && parts.length < 4) {
    const tag = current.tagName.toLowerCase();
    const siblings = current.parentElement
      ? Array.from(current.parentElement.children).filter(child => child.tagName.toLowerCase() === tag)
      : [];
    const position = siblings.indexOf(current) + 1;
    parts.unshift(`${tag}:nth-of-type(${Math.max(position, 1)})`);
    current = current.parentElement;
  }

  return parts.length ? parts.join(' > ') : el.tagName.toLowerCase();
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && CSS.escape) return CSS.escape(value);
  return value.replace(/["\\#.;:[\],>+~*=|^$()\s]/g, '\\$&');
}

function cleanLabel(text: string): string {
  return normalizeText(text.replace(/[＊*]/g, '').replace(/\s*(请选择|请输入|如\s*\d{4}).*$/g, ''));
}

function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function detectPopups(elements: PageElement[]): PopupInfo[] {
  const popups: PopupInfo[] = [];
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;

  const popupSelectors = [
    '[class*="popup"]', '[class*="modal"]', '[class*="overlay"]', '[class*="dialog"]',
    '[class*="ad-"]', '[class*="banner"]', '[id*="popup"]', '[id*="modal"]',
    '[id*="overlay"]', '[id*="dialog"]', '[class*="layer"]', '[class*="float"]',
    '[class*="notification"]', '[aria-modal="true"]', '[role="dialog"]',
    '[role="alertdialog"]',
  ];

  const foundEls = new Set<HTMLElement>();

  for (const selector of popupSelectors) {
    try {
      document.querySelectorAll(selector).forEach((el) => {
        const htmlEl = el as HTMLElement;
        const rect = htmlEl.getBoundingClientRect();
        const style = window.getComputedStyle(htmlEl);

        if (!isVisible(htmlEl)) return;
        if (rect.width < 100 || rect.height < 50) return;

        const isOverlay = (
          style.position === 'fixed' ||
          style.position === 'absolute' ||
          (rect.width > viewportW * 0.3 && rect.height > viewportH * 0.2)
        );
        if (!isOverlay) return;

        const zIndex = parseInt(style.zIndex, 10);
        if (zIndex > 100 || style.position === 'fixed') foundEls.add(htmlEl);
      });
    } catch {
      // Ignore invalid selectors.
    }
  }

  for (const popupEl of foundEls) {
    const popupIdx = findElementIndexInList(popupEl, elements);
    if (popupIdx < 0) continue;

    const closeIdx = findCloseButton(popupEl, elements);
    const textHint = normalizeText(popupEl.textContent || '').slice(0, 80);

    popups.push({
      index: popupIdx,
      close_index: closeIdx,
      text_hint: textHint,
      can_close: closeIdx >= 0,
    });
  }

  return popups.slice(0, 5);
}

function findCloseButton(container: HTMLElement, elements: PageElement[]): number {
  const closeTexts = ['×', '✕', 'x', 'close', '关闭', '關閉', '跳过', '跳過',
    'skip', 'dismiss', 'cancel', '取消', 'esc'];

  const allChildren = container.querySelectorAll('*');
  for (const child of allChildren) {
    const htmlChild = child as HTMLElement;
    const tag = htmlChild.tagName.toLowerCase();
    const text = (htmlChild.textContent || '').trim().toLowerCase();
    const ariaLabel = (htmlChild.getAttribute('aria-label') || '').toLowerCase();
    const className = String(htmlChild.className || '').toLowerCase();

    const isCloseBtn = (
      className.includes('close') ||
      className.includes('cancel') ||
      className.includes('dismiss') ||
      className.includes('x-btn') ||
      ariaLabel.includes('close') ||
      ariaLabel.includes('关闭') ||
      closeTexts.some(t => text === t) ||
      (tag === 'button' && text.length <= 2 && closeTexts.some(t => text.includes(t)))
    );

    if (isCloseBtn && isVisible(htmlChild)) return findElementIndexInList(htmlChild, elements);
  }

  return -1;
}

function findElementIndexInList(el: HTMLElement, elements: PageElement[]): number {
  const cached = elementIndexes.get(el);
  if (typeof cached === 'number') return cached;

  const rect = el.getBoundingClientRect();
  for (const e of elements) {
    if (
      e.tag === el.tagName.toLowerCase() &&
      Math.abs(e.rect.top - rect.top) < 5 &&
      Math.abs(e.rect.left - rect.left) < 5
    ) {
      return e.index;
    }
  }
  return -1;
}

export function closePopupByIndex(popupIndex: number): boolean {
  const popups = detectPopups(extractInteractiveElements());
  if (popupIndex >= popups.length) return false;

  const popup = popups[popupIndex];
  if (!popup.can_close || popup.close_index < 0) return false;

  const closeButton = findElementByIndex(popup.close_index);
  if (!closeButton) return false;

  closeButton.click();
  return true;
}

export function findElementByIndex(index: number): HTMLElement | null {
  const cached = indexedElements.get(index);
  if (cached && document.contains(cached)) return cached;

  extractInteractiveElements();
  return indexedElements.get(index) || null;
}

export function findElementBySelector(selector: string): HTMLElement | null {
  try {
    return document.querySelector(selector) as HTMLElement | null;
  } catch {
    return null;
  }
}

export function findElementByPlaceholder(placeholder: string): HTMLElement | null {
  const inputs = document.querySelectorAll('input, textarea, select');
  for (const input of inputs) {
    const el = input as HTMLInputElement;
    if (el.placeholder?.toLowerCase().includes(placeholder.toLowerCase())) return el;
  }
  return null;
}

export function findElementByLabel(label: string): HTMLElement | null {
  return findFormFieldByLabel(label)?.element || null;
}

export function findFormFieldByLabel(label: string): { element: HTMLElement; field: FormFieldInfo } | null {
  const needle = normalizeForMatch(label);
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(
    'input:not([type="hidden"]), textarea, select, [contenteditable="true"], [role="textbox"], [role="searchbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"]',
  )).filter(isVisible);

  let best: { element: HTMLElement; field: FormFieldInfo; score: number } | null = null;

  candidates.forEach((element) => {
    const field = getFormFieldInfo(element, getElementIndex(element));
    const haystack = normalizeForMatch([
      field.label,
      field.group_label,
      field.section,
      field.placeholder,
      field.name,
      field.id,
      ...field.options,
    ].join(' '));

    let score = 0;
    if (normalizeForMatch(field.label) === needle) score += 100;
    if (normalizeForMatch(field.group_label) === needle) score += 80;
    if (haystack.includes(needle)) score += 50;
    if (needle.includes(normalizeForMatch(field.label)) && field.label) score += 30;

    if (!best || score > best.score) best = { element, field, score };
  });

  return best && best.score > 0 ? { element: best.element, field: best.field } : null;
}

export function findCheckboxByLabel(label: string, groupLabel = ''): HTMLInputElement | null {
  const needle = normalizeForMatch(label);
  const groupNeedle = normalizeForMatch(groupLabel);
  const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="checkbox"], input[type="radio"]')).filter(isVisible);

  let best: { input: HTMLInputElement; score: number } | null = null;
  inputs.forEach((input) => {
    const field = getFormFieldInfo(input, getElementIndex(input));
    const labels = [field.label, field.value, field.name, field.id].map(normalizeForMatch);
    const groups = [field.group_label, field.section].map(normalizeForMatch);

    let score = 0;
    if (labels.some(item => item === needle)) score += 100;
    if (labels.some(item => item.includes(needle) || needle.includes(item))) score += 50;
    if (groupNeedle && groups.some(item => item.includes(groupNeedle) || groupNeedle.includes(item))) score += 30;

    if (!best || score > best.score) best = { input, score };
  });

  return best && best.score > 0 ? best.input : null;
}

export function findElementByText(text: string): HTMLElement | null {
  const needle = text.toLowerCase();
  const elements = document.querySelectorAll('a, button, [role="button"], [role="link"], label');
  for (const el of elements) {
    const htmlEl = el as HTMLElement;
    const elText = htmlEl.innerText?.trim().toLowerCase();
    if (elText && elText.includes(needle)) return htmlEl;
  }
  return null;
}

export function scrollToElement(el: HTMLElement): void {
  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
}

function normalizeForMatch(text: string): string {
  return text.toLowerCase().replace(/[＊*：:\s_\-\/]+/g, '');
}
