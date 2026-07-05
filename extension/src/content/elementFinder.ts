/** Semantic element finder — matches natural language descriptions to DOM elements. */

export interface MatchResult {
  index: number;
  score: number;
  tag: string;
  text: string;
  selector: string;
  reason: string;
}

/**
 * Find the best matching element based on a natural language description.
 * Returns top matches sorted by relevance score.
 */
export function findElement(description: string): MatchResult[] {
  const desc = description.toLowerCase();
  const candidates: MatchResult[] = [];
  let index = 0;

  const allElements = document.querySelectorAll('*');
  allElements.forEach((el) => {
    const htmlEl = el as HTMLElement;
    const tag = htmlEl.tagName.toLowerCase();
    const text = (htmlEl.textContent || '').trim().slice(0, 200);
    const textLower = text.toLowerCase();
    const aria = (htmlEl.getAttribute('aria-label') || '').toLowerCase();
    const placeholder = ((htmlEl as HTMLInputElement).placeholder || '').toLowerCase();
    const className = (htmlEl.className || '').toLowerCase();
    const id = (htmlEl.id || '').toLowerCase();
    const type = ((htmlEl as HTMLInputElement).type || '').toLowerCase();
    const value = ((htmlEl as HTMLInputElement).value || '').toLowerCase();
    const role = (htmlEl.getAttribute('role') || '').toLowerCase();
    const name = (htmlEl.getAttribute('name') || '').toLowerCase();

    // Skip invisible elements
    const rect = htmlEl.getBoundingClientRect();
    const style = window.getComputedStyle(htmlEl);
    if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
      index++;
      return;
    }

    let score = 0;
    const reasons: string[] = [];

    // Exact text match (highest weight)
    const descWords = desc.split(/\s+/).filter(w => w.length > 1);
    for (const word of descWords) {
      if (textLower.includes(word)) { score += 30; reasons.push(`文本包含"${word}"`); }
      if (aria.includes(word)) { score += 25; reasons.push(`aria包含"${word}"`); }
      if (placeholder.includes(word)) { score += 25; reasons.push(`placeholder包含"${word}"`); }
      if (id.includes(word)) { score += 15; reasons.push(`id包含"${word}"`); }
      if (name.includes(word)) { score += 15; reasons.push(`name包含"${word}"`); }
    }

    // Tag matching
    if (desc.includes('按钮') || desc.includes('button') || desc.includes('btn') || desc.includes('点击')) {
      if (tag === 'button' || tag === 'a' || role === 'button' || role === 'link') score += 20;
    }
    if (desc.includes('输入') || desc.includes('搜索') || desc.includes('input') || desc.includes('search') || desc.includes('框')) {
      if (tag === 'input' || tag === 'textarea' || role === 'searchbox' || role === 'textbox') score += 20;
    }
    if (desc.includes('下拉') || desc.includes('选择') || desc.includes('select')) {
      if (tag === 'select' || role === 'listbox' || role === 'combobox') score += 20;
    }
    if (desc.includes('链接') || desc.includes('link')) {
      if (tag === 'a') score += 15;
    }
    if (desc.includes('提交') || desc.includes('submit')) {
      if (type === 'submit' || textLower.includes('提交') || textLower.includes('submit')) score += 20;
    }
    if (desc.includes('复选框') || desc.includes('checkbox') || desc.includes('勾选')) {
      if (type === 'checkbox') score += 30;
    }
    if (desc.includes('日期') || desc.includes('date') || desc.includes('出生')) {
      if (type === 'date' || placeholder.includes('日期') || placeholder.includes('date')) score += 25;
    }
    if (desc.includes('关闭') || desc.includes('close') || desc.includes('x')) {
      if (textLower === '×' || textLower === 'x' || textLower === '✕' || textLower.includes('close') || textLower.includes('关闭')) score += 40;
    }
    if (desc.includes('登录') || desc.includes('login') || desc.includes('sign in')) {
      if (textLower.includes('登录') || textLower.includes('login') || textLower.includes('sign in')) score += 20;
    }

    // Position hints
    if (desc.includes('右上') || desc.includes('top right') || desc.includes('right top')) score += rect.left > window.innerWidth * 0.5 && rect.top < window.innerHeight * 0.3 ? 15 : 0;
    if (desc.includes('左上') || desc.includes('top left')) score += rect.left < window.innerWidth * 0.3 && rect.top < window.innerHeight * 0.3 ? 15 : 0;
    if (desc.includes('顶部') || desc.includes('top') || desc.includes('上方')) score += rect.top < window.innerHeight * 0.2 ? 15 : 0;
    if (desc.includes('底部') || desc.includes('bottom') || desc.includes('下方')) score += rect.top > window.innerHeight * 0.7 ? 15 : 0;
    if (desc.includes('中间') || desc.includes('center')) score += Math.abs(rect.top - window.innerHeight * 0.5) < 200 ? 10 : 0;

    // Bonus for common interactive elements
    if (tag === 'button' || tag === 'a' || tag === 'input' || tag === 'select' || tag === 'textarea') score += 5;
    if (role === 'button' || role === 'link' || role === 'textbox' || role === 'searchbox') score += 5;
    if (htmlEl.hasAttribute('onclick') || (htmlEl as any).onclick) score += 10;

    // Generate CSS selector
    let selector = tag;
    if (id) selector = `#${CSS.escape(id)}`;
    else if (className) {
      const cls = className.split(/\s+/).filter(c => c.length > 0 && !c.includes('_') || c.length < 20).slice(0, 2).join('.');
      if (cls) selector = `${tag}.${CSS.escape(cls)}`;
    }

    if (score > 20 || (score > 10 && (tag === 'button' || tag === 'a' || tag === 'input'))) {
      candidates.push({
        index, score: Math.min(score, 100),
        tag, text: text.slice(0, 100), selector,
        reason: reasons.join(', ') || '通用交互元素',
      });
    }

    index++;
  });

  // Sort by score descending, return top 10
  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 10);
}

/**
 * Click the best matching element for a description.
 */
export function clickByDescription(description: string): { success: boolean; result: MatchResult | null; error?: string } {
  const matches = findElement(description);
  if (matches.length === 0) {
    return { success: false, result: null, error: `未找到匹配"${description}"的元素` };
  }

  const best = matches[0];
  // Find element by index
  let currentIdx = 0;
  for (const el of document.querySelectorAll('*')) {
    if (currentIdx === best.index) {
      const htmlEl = el as HTMLElement;
      htmlEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => {
        htmlEl.click();
      }, 200);
      return { success: true, result: best };
    }
    currentIdx++;
  }

  return { success: false, result: null, error: `索引${best.index}的元素不存在` };
}
