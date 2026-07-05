/** Element highlighter — visually indicates which element the agent is interacting with. */

let highlightOverlay: HTMLDivElement | null = null;
let highlightLabel: HTMLDivElement | null = null;

interface HighlightOptions {
  color?: string;
  label?: string;
  duration?: number; // auto-remove after ms
}

const DEFAULT_COLOR = 'rgba(59, 130, 246, 0.4)'; // Blue
const DEFAULT_BORDER = '2px solid rgb(37, 99, 235)';

/**
 * Highlight a specific element on the page.
 */
export function highlightElement(
  element: HTMLElement,
  options: HighlightOptions = {}
): void {
  clearHighlight();

  const { color = DEFAULT_COLOR, label = '', duration = 3000 } = options;
  const rect = element.getBoundingClientRect();

  // Create overlay
  highlightOverlay = document.createElement('div');
  highlightOverlay.id = '__ai_agent_highlight__';
  highlightOverlay.style.cssText = `
    position: fixed;
    top: ${rect.top + window.scrollY}px;
    left: ${rect.left + window.scrollX}px;
    width: ${rect.width}px;
    height: ${rect.height}px;
    background: ${color};
    border: ${DEFAULT_BORDER};
    border-radius: 4px;
    z-index: 999999;
    pointer-events: none;
    transition: all 0.2s ease;
    box-shadow: 0 0 10px rgba(59, 130, 246, 0.5);
  `;
  document.body.appendChild(highlightOverlay);

  // Create label
  if (label) {
    highlightLabel = document.createElement('div');
    highlightLabel.id = '__ai_agent_highlight_label__';
    highlightLabel.style.cssText = `
      position: fixed;
      top: ${rect.top + window.scrollY - 28}px;
      left: ${rect.left + window.scrollX}px;
      background: rgb(37, 99, 235);
      color: white;
      padding: 2px 8px;
      border-radius: 4px;
      font-size: 12px;
      font-family: system-ui, sans-serif;
      z-index: 1000000;
      pointer-events: none;
      white-space: nowrap;
      box-shadow: 0 2px 8px rgba(0,0,0,0.3);
    `;
    highlightLabel.textContent = label;
    document.body.appendChild(highlightLabel);
  }

  // Auto-remove after duration
  if (duration > 0) {
    setTimeout(() => {
      if (highlightOverlay?.id === '__ai_agent_highlight__') {
        clearHighlight();
      }
    }, duration);
  }
}

/**
 * Remove any active highlight.
 */
export function clearHighlight(): void {
  if (highlightOverlay) {
    highlightOverlay.remove();
    highlightOverlay = null;
  }
  if (highlightLabel) {
    highlightLabel.remove();
    highlightLabel = null;
  }
}

/**
 * Highlight element by its index (from page snapshot).
 */
export function highlightByIndex(
  index: number,
  options: HighlightOptions = {}
): boolean {
  // Re-extract elements to find the right one
  const { findElementByIndex } = require('./perception');
  const element = findElementByIndex(index);
  if (element) {
    highlightElement(element, options);
    return true;
  }
  return false;
}

/**
 * Pulse animation on an element (brief flash).
 */
export function pulseElement(element: HTMLElement, color: string = 'rgba(34, 197, 94, 0.6)'): void {
  const rect = element.getBoundingClientRect();
  const pulse = document.createElement('div');
  pulse.style.cssText = `
    position: fixed;
    top: ${rect.top + window.scrollY}px;
    left: ${rect.left + window.scrollX}px;
    width: ${rect.width}px;
    height: ${rect.height}px;
    background: ${color};
    border-radius: 4px;
    z-index: 999998;
    pointer-events: none;
    animation: ai-pulse 0.5s ease-out;
  `;

  // Add keyframes dynamically if needed
  if (!document.getElementById('__ai_agent_styles__')) {
    const style = document.createElement('style');
    style.id = '__ai_agent_styles__';
    style.textContent = `
      @keyframes ai-pulse {
        0% { opacity: 1; transform: scale(1); }
        100% { opacity: 0; transform: scale(1.05); }
      }
    `;
    document.head.appendChild(style);
  }

  document.body.appendChild(pulse);
  setTimeout(() => pulse.remove(), 600);
}
