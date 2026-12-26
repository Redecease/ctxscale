import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanProject } from '../src/scanner.js';
import { traceProject } from '../src/trace.js';
import { estimateTokens, stripHtmlComments } from '../src/core/text.js';
import { makeTempDir, type TempProject } from './helpers.js';

const temps: TempProject[] = [];
function temp(prefix?: string): TempProject {
  const dir = makeTempDir(prefix);
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length > 0) temps.pop()?.cleanup();
});
const tokens = (text: string): number => estimateTokens(stripHtmlComments(text).text);

describe('Cursor adapter', () => {
  it('counts always-applied and glob-scoped .mdc rules, .cursorrules, and AGENTS.md; reports uncounted and invalid rules', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/.cursorrules', '# Legacy\n\nPrefer small commits.\n');
    home.write('repo/AGENTS.md', '# Root agents\n\nUse pnpm for installs.\n');
    home.write(
      'repo/.cursor/rules/always.mdc',
      ['---', 'description: Core style', 'alwaysApply: true', 'globs: src/**/*.ts', '---', '# Style', '', 'Use single quotes in TypeScript.', ''].join('\n'),
    );
    home.write(
      'repo/.cursor/rules/glob.mdc',
      ['---', 'globs: src/api/**/*.ts, lib/**/*.ts', 'alwaysApply: false', '---', '# API rules', '', 'Validate request bodies before handlers run.', ''].join('\n'),
    );
    home.write(
      'repo/.cursor/rules/list-globs.mdc',
      ['---', 'alwaysApply: false', 'globs:', '  - "packages/**"', '  - "tools/**"', '---', '# Packages', '', 'Keep package entry points explicit.', ''].join('\n'),
    );
    home.write(
      'repo/.cursor/rules/nested/deep.mdc',
      ['---', 'alwaysApply: true', '---', '# Deep', '', 'Keep database migrations reversible.', ''].join('\n'),
    );
    home.write(
      'repo/.cursor/rules/manual.mdc',
      ['---', 'description: Release checklist', 'alwaysApply: false', '---', '# Manual', '', 'Only loads when mentioned in chat.', ''].join('\n'),
    );
    home.write('repo/.cursor/rules/nofm.mdc', '# No frontmatter\n\nThis rule has no metadata at all.\n');
    home.write(
      'repo/.cursor/rules/bad.mdc',
      ['---', 'alwaysApply: true', '# Missing closing fence', '', 'This rule has broken frontmatter.', ''].join('\n'),
    );
    home.write(
      'repo/.cursor/rules/badglob.mdc',
      ['---', 'alwaysApply: false', 'globs: "src/[bad/**"', '---', '# Bad glob', '', 'Broken pattern body.', ''].join('\n'),
    );
    home.write(
      'repo/.cursor/rules/ignored.md',
      ['---', 'alwaysApply: true', '---', '# Plain markdown', '', 'Plain .md files in .cursor/rules are ignored.', ''].join('\n'),
    );
    home.write('repo/packages/AGENTS.md', '# Packages agents\n\nRun package tests before opening a pull request.\n');
    const root = path.join(home.dir, 'repo');

    const result = scanProject({ root, homeDir: home.dir, env: {}, harness: 'cursor' });
    expect(result.harness).toBe('cursor');
    const launch = result.files.filter((file) => file.load === 'launch');
    expect(launch.map((file) => file.path)).toEqual([
      '.cursorrules',
      'AGENTS.md',
      '.cursor/rules/always.mdc',
      '.cursor/rules/nested/deep.mdc',
    ]);
    expect(launch[2]?.ownTokens).toBe(tokens('# Style\n\nUse single quotes in TypeScript.\n'));
    expect(launch[2]?.strippedChars).toBeGreaterThan(0);

    const conditional = result.files.filter((file) => file.load === 'conditional');
    expect(conditional.map((file) => [file.path, file.paths])).toEqual([
      ['.cursor/rules/badglob.mdc', ['src/[bad/**']],
      ['.cursor/rules/glob.mdc', ['src/api/**/*.ts', 'lib/**/*.ts']],
      ['.cursor/rules/list-globs.mdc', ['packages/**', 'tools/**']],
      ['packages/AGENTS.md', ['packages/**']],
    ]);
    expect(conditional[1]?.ownTokens).toBe(tokens('# API rules\n\nValidate request bodies before handlers run.\n'));

    const notCounted = result.findings.filter((finding) => finding.ruleId === 'harness/not-counted');
    expect(notCounted.map((finding) => finding.file).sort()).toEqual(['.cursor/rules/manual.mdc', '.cursor/rules/nofm.mdc']);
    expect(notCounted.every((finding) => finding.severity === 'info')).toBe(true);

    const invalidFm = result.findings.filter((finding) => finding.ruleId === 'harness/invalid-frontmatter');
    expect(invalidFm).toHaveLength(1);
    expect(invalidFm[0]).toMatchObject({ file: '.cursor/rules/bad.mdc', severity: 'warning' });

    const invalidPattern = result.findings.filter((finding) => finding.ruleId === 'harness/invalid-pattern');
    expect(invalidPattern).toHaveLength(1);
    expect(invalidPattern[0]).toMatchObject({ file: '.cursor/rules/badglob.mdc', line: 3, severity: 'warning' });

    const expectedTokens =
      tokens('# Legacy\n\nPrefer small commits.\n') +
      tokens('# Root agents\n\nUse pnpm for installs.\n') +
      tokens('# Style\n\nUse single quotes in TypeScript.\n') +
      tokens('# Deep\n\nKeep database migrations reversible.\n');
    expect(result.totals.launchTokens).toBe(expectedTokens);
    expect(result.assets).toEqual([]);
  });

  it('traces glob-attached rules and nested AGENTS.md by target path', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write(
      'repo/.cursor/rules/glob.mdc',
      ['---', 'globs: "src/api/**/*.ts, lib/**/*.ts"', 'alwaysApply: false', '---', '# API rules', '', 'Validate request bodies.', ''].join('\n'),
    );
    home.write(
      'repo/.cursor/rules/list.mdc',
      ['---', 'globs:', '  - "packages/**"', '  - "tools/**"', '---', '# Packages', '', 'Keep entry points explicit.', ''].join('\n'),
    );
    home.write('repo/packages/AGENTS.md', '# Packages agents\n\nRun package tests before opening a pull request.\n');
    const root = path.join(home.dir, 'repo');

    const scan = scanProject({ root, homeDir: home.dir, env: {}, harness: 'cursor' });
    const base = scan.totals.launchTokens;
    expect(base).toBe(0);

    const api = traceProject({ root, homeDir: home.dir, env: {}, harness: 'cursor', file: 'src/api/users.ts' });
    expect(api.added.map((item) => item.path)).toEqual(['.cursor/rules/glob.mdc']);
    expect(api.added[0]?.patterns).toEqual(['src/api/**/*.ts']);

    const lib = traceProject({ root, homeDir: home.dir, env: {}, harness: 'cursor', file: 'lib/util.ts' });
    expect(lib.added.map((item) => item.path)).toEqual(['.cursor/rules/glob.mdc']);

    const pkg = traceProject({ root, homeDir: home.dir, env: {}, harness: 'cursor', file: 'packages/app/index.ts' });
    expect(pkg.added.map((item) => item.path)).toEqual(['.cursor/rules/list.mdc', 'packages/AGENTS.md']);
    expect(pkg.totalTokens).toBe(base + pkg.added.reduce((sum, item) => sum + item.tokens, 0));

    const none = traceProject({ root, homeDir: home.dir, env: {}, harness: 'cursor', file: 'README.md' });
    expect(none.added).toEqual([]);
  });

  it('reports no instruction files for an empty Cursor project', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    const result = scanProject({ root: path.join(home.dir, 'repo'), homeDir: home.dir, env: {}, harness: 'cursor' });
    expect(result.files).toEqual([]);
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(['memory/no-instructions']);
    expect(result.findings[0]?.message).toContain('Cursor');
  });
});
