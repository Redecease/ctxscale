import type { Finding, LintDoc, Severity } from './types.js';
import { lintContent } from './core/rules.js';
import { countLoadedLines, estimateTokens, loadedChars, stripHtmlComments } from './core/text.js';

export const DEMO_BUDGET = 4000;
export const DEMO_WINDOW = 200_000;

export interface DemoResult {
  tokens: number;
  chars: number;
  lines: number;
  budgetPct: number;
  windowPct: number;
  overBudget: boolean;
  counts: { error: number; warning: number; info: number };
  findings: Finding[];
}

export const SAMPLE_MESSY = `# Acme Storefront

See @docs/architecture.md for the service map.

## Ground rules

- Write clean code and follow best practices.
- Use pnpm for package installs.
- Use npm for package installs.
- Use single quotes in TypeScript.
- Use double quotes in TypeScript.
- Always run the full test suite with \`pnpm test\` before opening a pull request.
- Always run the full test suite with \`pnpm test\` before opening a pull request.
- Never use semicolons.
- Always use semicolons.

## Deploy

- api_key = sk-ant-api03-EXAMPLEONLY0000000000000000000000000000
`;

export const SAMPLE_CLEAN = `# Acme Storefront

- API handlers live in \`src/api/handlers\` and validate input with zod.
- Install dependencies with \`pnpm install\` and run \`pnpm test\` before committing.
- Use single quotes in TypeScript and 2 spaces for indentation.
- Put tests next to the code as \`*.test.ts\`.
`;

const SEVERITY_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/**
 * Browser-side preview of the content rules. It lints one pasted instruction file with the
 * same pure functions the CLI uses. Filesystem features (imports, rules, skills, harness
 * adapters) need the CLI.
 */
export function analyzeDemo(text: string): DemoResult {
  const empty: DemoResult = {
    tokens: 0,
    chars: 0,
    lines: 0,
    budgetPct: 0,
    windowPct: 0,
    overBudget: false,
    counts: { error: 0, warning: 0, info: 0 },
    findings: [],
  };
  if (text.trim() === '') return empty;

  const stripped = stripHtmlComments(text);
  const doc: LintDoc = {
    path: 'instructions.md',
    kind: 'memory',
    scope: 'project',
    launch: true,
    lineOffset: 0,
    text: stripped.text,
    tokens: estimateTokens(stripped.text),
    chars: loadedChars(stripped.text),
    lines: countLoadedLines(stripped.text),
  };
  const findings = lintContent([doc])
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => {
      const sev = SEVERITY_ORDER[a.finding.severity] - SEVERITY_ORDER[b.finding.severity];
      if (sev !== 0) return sev;
      const line = (a.finding.line ?? 0) - (b.finding.line ?? 0);
      if (line !== 0) return line;
      return a.index - b.index;
    })
    .map((entry) => entry.finding);

  const counts = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) counts[finding.severity]++;
  const tokens = doc.tokens;
  const budgetPct = (tokens / DEMO_BUDGET) * 100;
  return {
    tokens,
    chars: doc.chars,
    lines: doc.lines,
    budgetPct,
    windowPct: (tokens / DEMO_WINDOW) * 100,
    overBudget: tokens > DEMO_BUDGET,
    counts,
    findings,
  };
}

/* -------------------------------------------------------------------------- */
/* Browser UI                                                                 */
/* -------------------------------------------------------------------------- */

function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

function plural(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function statusFor(result: DemoResult): { label: string; state: 'error' | 'warn' | 'info' | 'clean' } {
  if (result.counts.error > 0) return { label: 'Needs attention', state: 'error' };
  if (result.counts.warning > 0) return { label: 'Worth a look', state: 'warn' };
  if (result.counts.info > 0) return { label: 'Notes only', state: 'info' };
  return { label: 'Looking clean', state: 'clean' };
}

function findingCard(finding: Finding): HTMLLIElement {
  const item = el('li', `finding finding--${finding.severity}`);
  const head = el('div', 'finding-head');
  const badge = el('span', `finding-badge finding-badge--${finding.severity}`, finding.severity);
  const rule = el('code', 'finding-rule', finding.ruleId);
  head.append(badge, rule);
  if (finding.line !== undefined) head.append(el('span', 'finding-line', `line ${finding.line}`));
  item.append(head, el('p', 'finding-message', finding.message));
  if (finding.hint) {
    const hint = el('p', 'finding-hint');
    hint.append(el('span', 'finding-hint-label', 'Fix'), document.createTextNode(finding.hint));
    item.append(hint);
  }
  return item;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the selection-based fallback (for file:// or denied clipboard permission).
  }
  const helper = el('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.top = '0';
  helper.style.left = '-9999px';
  document.body.append(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  }
  helper.remove();
  return copied;
}

function initCopyButtons(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-copy]'));
  for (const button of buttons) {
    const original = button.textContent ?? 'Copy';
    button.addEventListener('click', async () => {
      const selector = button.dataset.copy ?? '';
      const target = document.querySelector(selector);
      const text = (button.dataset.copyValue ?? target?.textContent ?? '').trim();
      if (!text) return;
      const ok = await copyText(text);
      button.textContent = ok ? 'Copied' : 'Select and copy';
      button.dataset.copied = ok ? 'true' : 'false';
      window.setTimeout(() => {
        button.textContent = original;
        delete button.dataset.copied;
      }, 1800);
    });
  }
}

function initDemo(): void {
  initCopyButtons();

  const input = document.querySelector<HTMLTextAreaElement>('#demo-input');
  const form = document.querySelector<HTMLFormElement>('#demo-form');
  const tokensEl = document.querySelector<HTMLElement>('#demo-tokens');
  const budgetNote = document.querySelector<HTMLElement>('#demo-budget-note');
  const windowNote = document.querySelector<HTMLElement>('#demo-window-note');
  const sizeNote = document.querySelector<HTMLElement>('#demo-size-note');
  const meter = document.querySelector<HTMLElement>('#demo-meter');
  const meterFill = document.querySelector<HTMLElement>('#demo-meter-fill');
  const statusEl = document.querySelector<HTMLElement>('#demo-status');
  const countErrors = document.querySelector<HTMLElement>('#demo-errors');
  const countWarnings = document.querySelector<HTMLElement>('#demo-warnings');
  const countInfo = document.querySelector<HTMLElement>('#demo-info');
  const findCount = document.querySelector<HTMLElement>('#demo-findings-count');
  const findingsList = document.querySelector<HTMLOListElement>('#demo-findings');
  if (!input || !tokensEl || !budgetNote || !windowNote || !sizeNote || !meter || !meterFill || !statusEl || !countErrors || !countWarnings || !countInfo || !findCount || !findingsList) {
    return;
  }

  let scheduled = false;
  const update = (): void => {
    scheduled = false;
    const result = analyzeDemo(input.value);

    tokensEl.textContent = formatNumber(result.tokens);
    budgetNote.textContent = `${formatNumber(DEMO_BUDGET)} token budget`;
    windowNote.textContent = `${result.windowPct.toFixed(2)}% of a ${formatNumber(DEMO_WINDOW)} window`;
    sizeNote.textContent = `${formatNumber(result.lines)} ${plural(result.lines, 'line')} · ${formatNumber(result.chars)} ${plural(result.chars, 'char')} after comments`;
    const pct = Math.min(100, result.overBudget ? 100 : result.budgetPct);
    meterFill.style.width = `${result.tokens > 0 ? Math.max(1.5, pct) : 0}%`;
    meterFill.dataset.state = result.overBudget ? 'over' : result.budgetPct >= 80 ? 'near' : 'ok';
    meter.setAttribute('aria-valuenow', String(result.tokens));
    meter.setAttribute('aria-valuetext', `${formatNumber(result.tokens)} estimated tokens, ${Math.round(result.budgetPct)} percent of the ${formatNumber(DEMO_BUDGET)} token budget`);
    budgetNote.textContent = `${formatNumber(result.tokens)} of ${formatNumber(DEMO_BUDGET)} est. tokens · ${Math.round(result.budgetPct)}% of budget`;

    const status = input.value.trim() === '' ? { label: 'Waiting for text', state: 'idle' as const } : statusFor(result);
    statusEl.textContent = status.label;
    statusEl.dataset.state = status.state;
    countErrors.textContent = String(result.counts.error);
    countWarnings.textContent = String(result.counts.warning);
    countInfo.textContent = String(result.counts.info);
    findCount.textContent = `${result.findings.length} ${plural(result.findings.length, 'finding')}`;

    findingsList.replaceChildren();
    if (result.findings.length === 0) {
      const empty = el('li', 'finding-empty');
      const mark = el('span', 'finding-empty-mark', 'All clear');
      const text = el('p', '', input.value.trim().length === 0 ? 'Paste an instruction file above to weigh it.' : 'No content issues found in this file. The full CLI also checks imports, path-scoped rules, skills and harness limits.');
      empty.append(mark, text);
      findingsList.append(empty);
    } else {
      for (const finding of result.findings) findingsList.append(findingCard(finding));
    }
  };

  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(update);
  };

  input.addEventListener('input', schedule);
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    update();
  });

  for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('button[data-demo-sample]'))) {
    button.addEventListener('click', () => {
      const sample = button.dataset.demoSample;
      input.value = sample === 'clean' ? SAMPLE_CLEAN : sample === 'clear' ? '' : SAMPLE_MESSY;
      update();
    });
  }

  // First visit: start with the messy example so the value is obvious immediately.
  // Leave restored text alone when the browser brings back a previous form state.
  if (input.value.trim().length === 0) input.value = SAMPLE_MESSY;
  update();
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initDemo);
  else initDemo();
}
