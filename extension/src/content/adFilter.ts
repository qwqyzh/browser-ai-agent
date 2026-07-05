const SEARCH_HOST_PATTERNS = [
  'google.',
  'bing.com',
  'baidu.com',
  'duckduckgo.com',
  'sogou.com',
  'so.com',
  'yandex.',
  'search.yahoo.',
];

const SEARCH_AD_LABELS = [
  'ad',
  'ads',
  'sponsored',
  'advertisement',
  'paid result',
  '\u5e7f\u544a',
  '\u5ee3\u544a',
  '\u5546\u4e1a\u63a8\u5e7f',
  '\u5546\u696d\u63a8\u5ee3',
  '\u63a8\u5e7f',
  '\u63a8\u5ee3',
  '\u8d5e\u52a9',
  '\u8d0a\u52a9',
  '\u63a8\u5e7f\u94fe\u63a5',
];

const KNOWN_SEARCH_AD_SELECTORS = [
  '[data-text-ad="1"]',
  '[data-text-ad]',
  '[data-tuiguang]',
  '[data-testid="ad"]',
  '[aria-label="Ads" i]',
  '[aria-label="Sponsored" i]',
  '[aria-label="\u5e7f\u544a"]',
  '.uEierd',
  '.b_ad',
  '#tads',
  '#tadsb',
  '#bottomads',
];

const SEARCH_RESULT_SELECTORS = [
  '[data-text-ad]',
  '[data-tuiguang]',
  '[data-testid="ad"]',
  '.uEierd',
  '.b_ad',
  '.g',
  '.MjjYud',
  '.b_algo',
  '.result',
  '.result__body',
  '.web-result',
  '.c-container',
  '.result-op',
];

let observer: MutationObserver | null = null;
let lastRunAt = 0;

/**
 * Compatibility-first ad filtering. It only hides high-confidence ads on known
 * search-result pages and never closes overlays, modals, login prompts, or
 * payment dialogs.
 */
export function enableAdFilter(): void {
  if (!isSearchResultsPage()) return;

  filterAds();

  if (observer) return;
  observer = new MutationObserver(() => {
    const now = Date.now();
    if (now - lastRunAt < 800) return;
    lastRunAt = now;
    window.setTimeout(filterAds, 120);
  });

  if (document.documentElement) {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }
}

export function filterAds(): number {
  if (!isSearchResultsPage()) return 0;
  return hideSearchResultAds();
}

function hideSearchResultAds(): number {
  let count = 0;
  count += hideKnownSearchAdContainers();

  const candidates = document.querySelectorAll<HTMLElement>(
    'span, div, a, cite, strong, em, label',
  );

  candidates.forEach((candidate) => {
    if (!isVisible(candidate)) return;
    if (!isSearchAdLabel(candidate)) return;

    const result = findSearchResultContainer(candidate);
    if (result && hideElement(result)) {
      count++;
    }
  });

  return count;
}

function hideKnownSearchAdContainers(): number {
  let count = 0;
  for (const selector of KNOWN_SEARCH_AD_SELECTORS) {
    try {
      document.querySelectorAll<HTMLElement>(selector).forEach((el) => {
        const container = findSearchResultContainer(el) || el;
        if (hideElement(container)) count++;
      });
    } catch {
      // Ignore selectors unsupported by a specific browser/page.
    }
  }
  return count;
}

function hideElement(el: HTMLElement): boolean {
  if (!el || el.dataset.browserAiAgentAdHidden === 'true') return false;
  if (!isReasonableSearchAdContainer(el)) return false;

  el.dataset.browserAiAgentAdHidden = 'true';
  el.style.setProperty('display', 'none', 'important');
  el.style.setProperty('visibility', 'hidden', 'important');
  el.style.setProperty('pointer-events', 'none', 'important');
  return true;
}

function isSearchResultsPage(): boolean {
  const host = window.location.hostname.toLowerCase();
  const path = window.location.pathname.toLowerCase();
  const params = window.location.search.toLowerCase();

  if (!SEARCH_HOST_PATTERNS.some((pattern) => host.includes(pattern))) {
    return false;
  }

  return (
    params.includes('q=') ||
    params.includes('wd=') ||
    params.includes('word=') ||
    params.includes('query=') ||
    path.includes('/search') ||
    path === '/s'
  );
}

function isSearchAdLabel(el: HTMLElement): boolean {
  const text = normalizeLabelText(el.textContent || '');
  const aria = normalizeLabelText(el.getAttribute('aria-label') || '');
  const label = `${text} ${aria}`.trim();
  if (!label || label.length > 32) return false;

  return SEARCH_AD_LABELS.some((adLabel) => {
    const normalized = normalizeLabelText(adLabel);
    if (normalized.length <= 3) {
      return label === normalized;
    }
    return label === normalized || label.startsWith(`${normalized} `);
  });
}

function findSearchResultContainer(el: HTMLElement): HTMLElement | null {
  let current: HTMLElement | null = el;

  for (let depth = 0; current && depth < 7; depth++) {
    if (current === document.body || current === document.documentElement) break;

    if (matchesAny(current, SEARCH_RESULT_SELECTORS) || looksLikeSearchResultBlock(current)) {
      return current;
    }

    current = current.parentElement;
  }

  return null;
}

function looksLikeSearchResultBlock(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  const text = (el.innerText || '').trim();
  const linkCount = el.querySelectorAll('a[href]').length;
  const hasHeadingLink = Boolean(el.querySelector('h2 a[href], h3 a[href], a h2, a h3'));

  return (
    rect.width > Math.min(260, window.innerWidth * 0.45) &&
    rect.height >= 32 &&
    rect.height <= Math.max(360, window.innerHeight * 0.7) &&
    text.length >= 8 &&
    linkCount > 0 &&
    (hasHeadingLink || linkCount >= 2)
  );
}

function isReasonableSearchAdContainer(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (el === document.body || el === document.documentElement) return false;
  if (rect.height > Math.max(480, window.innerHeight * 0.85)) return false;
  if (rect.width > window.innerWidth * 1.1) return false;
  return true;
}

function matchesAny(el: HTMLElement, selectors: string[]): boolean {
  return selectors.some((selector) => {
    try {
      return el.matches(selector);
    } catch {
      return false;
    }
  });
}

function normalizeLabelText(text: string): string {
  return text
    .replace(/[\s:|()[\]\-_.]+/g, ' ')
    .trim()
    .toLowerCase();
}

function isVisible(el: HTMLElement): boolean {
  const style = window.getComputedStyle(el);
  const rect = el.getBoundingClientRect();
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    rect.width > 0 &&
    rect.height > 0
  );
}
