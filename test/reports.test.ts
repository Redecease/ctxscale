import { afterEach, describe, expect, it } from 'vitest';
import type { ScanResult } from '../src/types.js';
import { scanProject } from '../src/scanner.js';
import { renderGithub, renderMarkdown, renderPretty } from '../src/report.js';
import { renderHtmlReport } from '../src/report-html.js';
import { makeTempDir, type TempProject } from './helpers.js';

const temps: TempProject[] = [];
function project(prefix?: string): TempProject {
  const temp = makeTempDir(prefix);
  temps.push(temp);
  return temp;
}
afterEach(() => {
  while (temps.length > 0) temps.pop()?.cleanup();
});

function messyResult(): ScanResult {
  const p = project();
  p.write(
    'CLAUDE.md',
    [
      '# Rules',
      'Write clean code | <script>alert(\'x\')</script>',
      'Use pnpm for installs.',
      'GH_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      '',
    ].join('\n'),
  );
  p.write('.claude/rules/package-manager.md', '# Package manager\n\nNever use pnpm for installs.\n');
  p.write('.claude/skills/ship/SKILL.md', '# Ship\n\nRun the release checklist.\n');
  p.write('.claude/rules/api.md', '---\npaths:\n  - "src/api/**/*.ts"\n---\n# API\n\nValidate request bodies before they reach handlers.\n');
  return scanProject({ root: p.dir });
}

describe('ScanResult JSON shape', () => {
  it('keeps raw file content out of the serializable result', () => {
    const result = messyResult();
    const json = JSON.parse(JSON.stringify(result));
    expect(json.files[0]).not.toHaveProperty('text');
    expect(json.files[0]).not.toHaveProperty('raw');
    expect(json.files[0]).not.toHaveProperty('lintText');
    expect(json.tool).toBe('ctxscale');
    expect(json.status).toBe('fail');
    expect(json.counts.error).toBe(1);
    expect(json.counts.warning).toBeGreaterThanOrEqual(2);
    expect(json.counts.info).toBeGreaterThanOrEqual(1);
  });
});

describe('pretty report', () => {
  it('renders budget, imports, conditional rules, assets, findings, and hints', () => {
    const result = messyResult();
    const output = renderPretty(result, { color: false });
    expect(output).toContain('ctxscale');
    expect(output).toContain('CONTEXT BUDGET');
    expect(output).toContain('ALWAYS ON AT LAUNCH');
    expect(output).toContain('Asset listing (1 visible)');
    expect(output).toContain('ON DEMAND');
    expect(output).toContain('Path-scoped rules (1)');
    expect(output).toContain('.claude/rules/api.md');
    expect(output).toContain('when: src/api/**/*.ts');
    expect(output).toContain('skill');
    expect(output).toContain('ship');
    expect(output).toContain('secret/exposed');
    expect(output).toContain('content/contradiction');
    expect(output).toContain('content/vague');
    expect(output).toContain('assets/missing-description');
    expect(output).toContain('fix:');
    expect(output).toContain('FAIL');
    expect(output).toContain("not Anthropic's tokenizer");
    expect(output).not.toContain('\x1b[');
    expect(output.endsWith('\n')).toBe(true);
  });

  it('adds ANSI color only when requested', () => {
    const result = messyResult();
    const colored = renderPretty(result, { color: true });
    expect(colored).toContain('\x1b[');
    expect(colored).toContain('\x1b[31m');
  });

  it('renders a clean project as passing with no findings', () => {
    const p = project();
    p.write('CLAUDE.md', '# Rules\n\nRun `pnpm test` before committing.\n');
    const output = renderPretty(scanProject({ root: p.dir }), { color: false });
    expect(output).toContain('No issues found.');
    expect(output).toContain('PASS');
    expect(output).not.toContain('FAIL');
  });

  it('shows a disabled budget cleanly', () => {
    const p = project();
    p.write('CLAUDE.md', '# Rules\n\nRun `pnpm test` before committing.\n');
    const output = renderPretty(scanProject({ root: p.dir, budget: 0 }), { color: false });
    expect(output).toContain('(budget disabled)');
    expect(output).not.toContain('est. tokens  (0%)');
  });
});

describe('markdown report', () => {
  it('renders summary tables, findings, and escapes pipes', () => {
    const output = renderMarkdown(messyResult());
    expect(output).toContain('# ctxscale report: FAIL');
    expect(output).toContain('## Always on at launch');
    expect(output).toContain('| Budget | 4,000 tokens');
    expect(output).toContain('## Path-scoped rules');
    expect(output).toContain('## On-demand assets');
    expect(output).toContain('| `ship` | skill |');
    expect(output).toContain('| `secret/exposed` |');
    expect(output).toContain('| `content/contradiction` |');
    expect(output).toContain('Write clean code \\| <script>');
    expect(output).toContain('<sub>Estimated tokens use chars ÷ 4');
    expect(output.endsWith('\n')).toBe(true);
  });

  it('says No issues found for a clean scan', () => {
    const p = project();
    p.write('CLAUDE.md', '# Rules\n\nRun `pnpm test` before committing.\n');
    const output = renderMarkdown(scanProject({ root: p.dir }));
    expect(output).toContain('# ctxscale report: PASS');
    expect(output).toContain('No issues found.');
  });
});

describe('GitHub annotations', () => {
  it('emits error, warning, and notice annotations with file and line properties', () => {
    const result = messyResult();
    const output = renderGithub(result);
    const lines = output.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^::notice title=ctxscale::FAIL /);
    expect(output).toMatch(/::error file=CLAUDE\.md,line=4,col=10,title=secret\/exposed::/);
    expect(output).toMatch(/::warning file=\.claude\/rules\/package-manager\.md,line=3,title=content\/contradiction::/);
    expect(output).toMatch(/::notice file=\.claude\/rules\/api\.md|::warning file=\.claude\/skills\/ship\/SKILL\.md,line=1/);
    expect(output).toContain('Fix:');
    expect(output.endsWith('\n')).toBe(true);
  });

  it('escapes annotation data and omits file properties for paths outside the repository', () => {
    const result = messyResult();
    const synthetic: ScanResult = {
      ...result,
      findings: [
        {
          ruleId: 'content/vague',
          severity: 'info',
          message: '100% bad: line\nwith comma, and colon',
          hint: 'hint: 50%',
          file: '~/.claude/CLAUDE.md',
          line: 3,
          column: 1,
        },
      ],
    };
    const output = renderGithub(synthetic);
    expect(output).toContain('::notice title=content/vague::100%25 bad: line%0Awith comma, and colon Fix: hint: 50%25');
    expect(output).not.toContain('file=~');
    const clean: ScanResult = { ...result, findings: [] };
    expect(renderGithub(clean)).toContain('No issues found.');
  });
});

describe('HTML report', () => {
  it('renders a self-contained, escaped, offline report', () => {
    const result = messyResult();
    const html = renderHtmlReport(result);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('<style>');
    expect(html).toContain('class="cs-page"');
    expect(html).toContain('FAIL');
    expect(html).toContain('secret/exposed');
    expect(html).toContain('content/contradiction');
    expect(html).toContain('api.md');
    expect(html).toContain('src/api/**/*.ts');
    expect(html).toContain('ship');
    expect(html).toContain('&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;');
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/(?:src|href)=["']https?:/i);
    expect(html).not.toContain('<link rel="stylesheet"');
    expect(html).not.toContain('@import');
    expect(html).toContain('not affiliated with Anthropic');
    expect(html).toContain('</html>');
  });

  it('renders a passing empty state without findings', () => {
    const p = project();
    p.write('CLAUDE.md', '# Rules\n\nRun `pnpm test` before committing.\n');
    const html = renderHtmlReport(scanProject({ root: p.dir }));
    expect(html).toContain('No issues found.');
    expect(html).toContain('>PASS<');
    expect(html).not.toContain('<article class="cs-finding');
  });
});
