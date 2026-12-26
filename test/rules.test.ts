import { describe, expect, it } from 'vitest';
import { lintText } from '../src/core/analyze.js';
import { RULE_CATALOG } from '../src/core/rules.js';

function ruleIds(text: string): string[] {
  return lintText(text).map((finding) => finding.ruleId);
}

describe('rule catalog', () => {
  it('has unique IDs and complete metadata', () => {
    const ids = RULE_CATALOG.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of RULE_CATALOG) {
      expect(rule.id).toMatch(/^[a-z]+\/[a-z-]+$/);
      expect(rule.title.length).toBeGreaterThan(5);
      expect(rule.description.length).toBeGreaterThan(20);
      expect(rule.hint.length).toBeGreaterThan(10);
      expect(['error', 'warning', 'info']).toContain(rule.severity);
    }
  });
});

describe('secret detection', () => {
  it('flags high-confidence credentials without echoing them', () => {
    const text = [
      'Anthropic: sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789',
      'GitHub: ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'AWS: AKIAIOSFODNN7EXAMPLE',
      'password = "supersecretvalue123"',
      '-----BEGIN RSA PRIVATE KEY-----',
    ].join('\n');
    const findings = lintText(text).filter((finding) => finding.ruleId === 'secret/exposed');
    expect(findings.length).toBeGreaterThanOrEqual(5);
    expect(findings.every((finding) => finding.severity === 'error')).toBe(true);
    expect(findings.map((finding) => finding.line)).toEqual([1, 2, 3, 4, 5]);
    expect(findings.map((finding) => finding.message).join(' ')).not.toContain('supersecretvalue123');
    expect(findings.map((finding) => finding.message).join(' ')).not.toContain('sk-ant-api03');
  });

  it('does not flag placeholders, env references, or ordinary prose', () => {
    const text = [
      'api_key: your_api_key_here',
      'password: example-password-123',
      'token: $GITHUB_TOKEN',
      'secret: process.env.SECRET',
      'Authorization: Bearer <token>',
      'Use the token endpoint for authentication.',
    ].join('\n');
    expect(ruleIds(text)).not.toContain('secret/exposed');
  });

  it('avoids double-reporting a specific token as a generic assignment', () => {
    const findings = lintText('api_key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789').filter((f) => f.ruleId === 'secret/exposed');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toContain('Anthropic');
  });
});

describe('vague instruction detection', () => {
  it('flags vague directives with concrete hints', () => {
    const text = ['Write clean code.', 'Follow best practices.', 'Test your changes.', 'Be careful.'].join('\n');
    const findings = lintText(text).filter((finding) => finding.ruleId === 'content/vague');
    expect(findings.map((finding) => finding.line)).toEqual([1, 2, 3, 4]);
    expect(findings[0]?.hint).toContain('concrete');
  });

  it('does not flag instructions that name exact commands', () => {
    const text = [
      'Use 2-space indentation.',
      'Run `npm test` before committing.',
      'Format code with `pnpm format`.',
      'Write documentation for every exported API in docs/api.md.',
    ].join('\n');
    expect(ruleIds(text)).not.toContain('content/vague');
  });
});

describe('duplicate detection', () => {
  it('flags duplicated directives and ignores short lines and headings', () => {
    const text = [
      '# Rules',
      '# Rules',
      'Use pnpm.',
      'Use pnpm.',
      'Always run the full test suite with `pnpm test` before opening a pull request.',
      'Always run the full test suite with `pnpm test` before opening a pull request!',
    ].join('\n');
    const findings = lintText(text).filter((finding) => finding.ruleId === 'content/duplicate');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.line).toBe(6);
    expect(findings[0]?.message).toContain(':5');
  });

  it('ignores lines inside fenced code blocks', () => {
    const line = 'const someVeryLongDuplicateLine = "this should not be linted inside code";';
    const text = ['```ts', line, line, '```'].join('\n');
    expect(ruleIds(text)).not.toContain('content/duplicate');
  });
});

describe('contradiction detection', () => {
  const contradictionPairs: [string, string, string][] = [
    ['package managers', 'Use pnpm for installs.', 'Use npm for installs.', 'package manager'],
    ['package manager positive vs negative', 'Use pnpm for installs.', 'Never use pnpm.', 'package manager'],
    ['quotes', 'Use single quotes.', 'Use double quotes.', 'quotes'],
    ['quote ban', 'Use single quotes.', 'Never use single quotes.', 'single quotes'],
    ['semicolons', 'Always use semicolons.', 'Do not use semicolons.', 'semicolons'],
    ['indentation', 'Use tabs.', 'Use 2 spaces.', 'indentation'],
    ['lockfile', 'Commit the lockfile.', 'Never commit package-lock.json.', 'lockfile'],
    ['test runners', 'Run tests with vitest.', 'Use jest for tests.', 'test runner'],
    ['generic always/never', 'Always run tests before committing.', 'Never run tests before committing.', 'run tests before committing'],
    ['double negative package manager', "Don't forget to use pnpm for installs.", 'Use yarn for installs.', 'package manager'],
    ['double negative lockfile', "Don\'t forget to commit the lockfile.", 'Never commit the lockfile.', 'lockfile'],
  ];

  it.each(contradictionPairs)('detects a %s conflict', (_name, a, b, expected) => {
    const findings = lintText(`${a}\n${b}`).filter((finding) => finding.ruleId === 'content/contradiction');
    expect(findings).toHaveLength(1);
    expect(findings[0]?.message.toLowerCase()).toContain(expected.toLowerCase());
    expect(findings[0]?.message).toContain('CLAUDE.md:1');
    expect(findings[0]?.message).toContain('CLAUDE.md:2');
  });

  const consistentPairs: [string, string][] = [
    ['Use pnpm, not npm.', 'Use pnpm for everything.'],
    ['Use pnpm.', 'Never use npm.'],
    ['Use npm for installs.', 'Run `pnpm generate` to rebuild generated files.'],
    ['Use pnpm for installs.', 'Never run `pnpm generate` by hand.'],
    ['Use single quotes.', 'Never use double quotes.'],
    ['Use tabs, not spaces.', 'Use tabs for indentation.'],
    ['Always run tests before committing.', 'Never run tests without asking first.'],
    ['Use vitest for tests.', 'Do not use jest.'],
    ['Commit the lockfile.', 'Do not ignore pnpm-lock.yaml.'],
  ];

  it.each(consistentPairs)('does not flag consistent pair: %s / %s', (a, b) => {
    const findings = lintText(`${a}\n${b}`).filter((finding) => finding.ruleId === 'content/contradiction');
    expect(findings).toHaveLength(0);
  });

  it('does not treat commands inside code blocks or headings as directives', () => {
    const text = ['## Use pnpm', '```bash', 'Use npm', '```'].join('\n');
    expect(ruleIds(text)).not.toContain('content/contradiction');
  });
});

describe('empty file detection', () => {
  it('flags files that add zero tokens', () => {
    expect(lintText('<!-- just a note -->\n').map((f) => f.ruleId)).toContain('content/empty-file');
    expect(lintText('   \n').map((f) => f.ruleId)).toContain('content/empty-file');
    expect(ruleIds('Use pnpm for installs.')).not.toContain('content/empty-file');
  });
});
