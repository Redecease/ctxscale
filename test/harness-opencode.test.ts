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

describe('OpenCode adapter', () => {
  it('combines AGENTS.md from the workspace upward toward home, with CLAUDE.md fallback per directory', () => {
    const home = temp('ctxscale-home-');
    const root = path.join(home.dir, 'code', 'my-project', 'packages', 'web');
    home.write('code/my-project/AGENTS.md', '# Project\n\nUse pnpm for installs.\n');
    home.write('code/my-project/packages/CLAUDE.md', '# Packages\n\nUse single quotes in TypeScript.\n');
    home.write('code/my-project/packages/web/AGENTS.md', '# Web\n\nRun `pnpm test` before committing.\n');
    home.write('code/my-project/packages/web/CLAUDE.md', '# Shadowed\n\nThis CLAUDE.md should not load because AGENTS.md exists here.\n');
    home.write('AGENTS.md', '# Home\n\nThis file sits at the home boundary and should not load.\n');
    home.write('.config/opencode/AGENTS.md', '# Global\n\nPrefer small commits.\n');

    const result = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode' });
    expect(result.harness).toBe('opencode');
    const launch = result.files.filter((file) => file.load === 'launch');
    expect(launch.map((file) => file.path)).toEqual([
      'AGENTS.md',
      '~/code/my-project/packages/CLAUDE.md',
      '~/code/my-project/AGENTS.md',
    ]);
    expect(launch[0]?.ownTokens).toBe(tokens('# Web\n\nRun `pnpm test` before committing.\n'));

    const shadowed = result.findings.filter((finding) => finding.ruleId === 'harness/shadowed-file');
    expect(shadowed).toHaveLength(1);
    expect(shadowed[0]?.file).toBe('CLAUDE.md');
    expect(shadowed[0]?.message).toContain('AGENTS.md');

    const withUser = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', includeUser: true });
    const withLaunch = withUser.files.filter((file) => file.load === 'launch');
    expect(withLaunch.map((file) => file.path)[0]).toBe('~/.config/opencode/AGENTS.md');
    expect(withLaunch[0]?.scope).toBe('user');
    expect(withLaunch).toHaveLength(4);
  });

  it('stops at the project root when the workspace is outside home', () => {
    const home = temp('ctxscale-home-');
    const outer = temp('ctxscale-proj-');
    outer.write('above/AGENTS.md', '# Above\n\nThis file is above the project root.\n');
    outer.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    outer.write('repo/AGENTS.md', '# Repo\n\nRun `pnpm test` before opening a pull request.\n');
    outer.write('repo/app/AGENTS.md', '# App\n\nKeep route handlers small.\n');
    const root = path.join(outer.dir, 'repo', 'app');

    const result = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode' });
    const launch = result.files.filter((file) => file.load === 'launch');
    expect(launch).toHaveLength(2);
    expect(launch[0]?.path).toBe('AGENTS.md');
    expect(launch[0]?.ownTokens).toBe(tokens('# App\n\nKeep route handlers small.\n'));
    expect(launch[1]?.path).toContain('repo');
    expect(launch[1]?.path.endsWith('AGENTS.md')).toBe(true);
    expect(launch[1]?.ownTokens).toBe(tokens('# Repo\n\nRun `pnpm test` before opening a pull request.\n'));
    expect(launch.some((file) => file.path.includes('above'))).toBe(false);
  });

  it('uses the CLAUDE.md fallback only when no AGENTS.md exists and respects OpenCode disable flags', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/CLAUDE.md', '# Claude fallback\n\nUse pnpm for installs.\n');
    home.write('.claude/CLAUDE.md', '# Global Claude fallback\n\nPrefer small commits.\n');
    const root = path.join(home.dir, 'repo');

    const fallback = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode' });
    expect(fallback.files.map((file) => file.path)).toEqual(['CLAUDE.md']);

    const disabled = scanProject({
      root,
      homeDir: home.dir,
      env: { OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: '1' },
      harness: 'opencode',
    });
    expect(disabled.files).toEqual([]);
    expect(disabled.findings.map((finding) => finding.ruleId)).toEqual(['memory/no-instructions']);

    const globalClaude = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', includeUser: true });
    expect(globalClaude.files.filter((file) => file.scope === 'user').map((file) => file.path)).toEqual(['~/.claude/CLAUDE.md']);
    const globalDisabled = scanProject({
      root,
      homeDir: home.dir,
      env: { OPENCODE_DISABLE_CLAUDE_CODE: '1' },
      harness: 'opencode',
      includeUser: true,
    });
    expect(globalDisabled.files).toEqual([]);

    home.write('.config/opencode/AGENTS.md', '# Global agents\n\nAlways run the tests.\n');
    const both = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', includeUser: true });
    const launch = both.files.filter((file) => file.load === 'launch');
    expect(launch.map((file) => file.path)).toEqual(['~/.config/opencode/AGENTS.md', 'CLAUDE.md']);
    const shadowed = both.findings.filter((finding) => finding.ruleId === 'harness/shadowed-file');
    expect(shadowed.map((finding) => finding.file)).toEqual(['~/.claude/CLAUDE.md']);
  });

  it('loads configured instructions from opencode.jsonc: files, globs, ~ paths, and reports remote or missing entries', () => {
    const home = temp('ctxscale-home-');
    home.write('shared/opencode.md', '# Shared\n\nKeep commits focused.\n');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/AGENTS.md', '# Agents\n\nUse pnpm for installs.\n');
    home.write(
      'repo/opencode.jsonc',
      [
        '{',
        '  // project instructions',
        '  "instructions": [',
        '    "CONTRIBUTING.md",',
        '    "docs/guidelines/*.md",',
        '    "missing.md",',
        '    "https://example.com/rules.md",',
        '    "~/shared/opencode.md",',
        '  ],',
        '}',
        '',
      ].join('\n'),
    );
    home.write('repo/CONTRIBUTING.md', '# Contributing\n\nRun `pnpm test` before opening a pull request.\n');
    home.write('repo/docs/guidelines/a.md', '# A\n\nUse named exports for components.\n');
    home.write('repo/docs/guidelines/b.md', '# B\n\nPrefer small helper functions.\n');
    const root = path.join(home.dir, 'repo');

    const result = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode' });
    const launch = result.files.filter((file) => file.load === 'launch');
    expect(launch.map((file) => file.path)).toEqual([
      'AGENTS.md',
      'CONTRIBUTING.md',
      'docs/guidelines/a.md',
      'docs/guidelines/b.md',
      '~/shared/opencode.md',
    ]);
    expect(launch[launch.length - 1]?.scope).toBe('user');

    const notCounted = result.findings.filter((finding) => finding.ruleId === 'harness/not-counted');
    expect(notCounted).toHaveLength(2);
    expect(notCounted.every((finding) => finding.file === 'opencode.jsonc' && finding.severity === 'info')).toBe(true);
    expect(notCounted.map((finding) => finding.message).join(' ')).toContain('https://example.com/rules.md');
    expect(notCounted.map((finding) => finding.message).join(' ')).toContain('missing.md');

    const expectedTokens =
      tokens('# Agents\n\nUse pnpm for installs.\n') +
      tokens('# Contributing\n\nRun `pnpm test` before opening a pull request.\n') +
      tokens('# A\n\nUse named exports for components.\n') +
      tokens('# B\n\nPrefer small helper functions.\n') +
      tokens('# Shared\n\nKeep commits focused.\n');
    expect(result.totals.launchTokens).toBe(expectedTokens);
  });

  it('combines config layers from lower to higher precedence and reports malformed configs', () => {
    const home = temp('ctxscale-home-');
    home.write('.config/opencode/opencode.json', JSON.stringify({ instructions: ['GLOBAL_RULE.md'] }));
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/opencode.json', JSON.stringify({ instructions: ['ROOT_RULE.md'] }));
    home.write('repo/GLOBAL_RULE.md', '# Global rule\n\nPrefer small commits.\n');
    home.write('repo/ROOT_RULE.md', '# Root rule\n\nRun `pnpm test` before committing.\n');
    const root = path.join(home.dir, 'repo');

    const withoutUser = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode' });
    expect(withoutUser.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['ROOT_RULE.md']);

    const withUser = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', includeUser: true });
    expect(withUser.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['GLOBAL_RULE.md', 'ROOT_RULE.md']);

    home.write('repo/opencode.jsonc', '{ "instructions": ["BROKEN.md",');
    home.write('repo/.opencode/opencode.json', JSON.stringify({ instructions: 'NOT_AN_ARRAY.md' }));
    const broken = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', includeUser: false });
    const invalid = broken.findings.filter((finding) => finding.ruleId === 'harness/invalid-config');
    expect(invalid.map((finding) => finding.file).sort()).toEqual(['.opencode/opencode.json', 'opencode.jsonc']);
    expect(invalid.every((finding) => finding.severity === 'warning')).toBe(true);
  });

  it('models nested AGENTS.md below the workspace as loading on touch, without treating nested CLAUDE.md the same way', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/AGENTS.md', '# Root\n\nUse pnpm for installs.\n');
    home.write('repo/nested/AGENTS.md', '# Nested\n\nAdd tests for every new handler.\n');
    home.write('repo/nested/CLAUDE.md', '# Nested Claude\n\nFallback note that should not be loaded as JIT.\n');
    home.write('repo/nested/deep/AGENTS.md', '# Deep\n\nKeep migrations reversible.\n');
    const root = path.join(home.dir, 'repo');

    const scan = scanProject({ root, homeDir: home.dir, env: {}, harness: 'opencode' });
    const launch = scan.files.filter((file) => file.load === 'launch');
    const conditional = scan.files.filter((file) => file.load === 'conditional');
    expect(launch.map((file) => file.path)).toEqual(['AGENTS.md']);
    expect(conditional.map((file) => file.path)).toEqual(['nested/AGENTS.md', 'nested/deep/AGENTS.md']);
    expect(conditional.map((file) => file.paths)).toEqual([['nested/**'], ['nested/deep/**']]);

    const shallow = traceProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', file: 'nested/file.ts' });
    expect(shallow.baseTokens).toBe(scan.totals.launchTokens);
    expect(shallow.added.map((item) => item.path)).toEqual(['nested/AGENTS.md']);
    expect(shallow.added[0]?.patterns).toEqual(['nested/**']);

    const deep = traceProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', file: 'nested/deep/file.ts' });
    expect(deep.added.map((item) => item.path)).toEqual(['nested/AGENTS.md', 'nested/deep/AGENTS.md']);
    expect(deep.totalTokens).toBe(deep.baseTokens + deep.added.reduce((sum, item) => sum + item.tokens, 0));

    const top = traceProject({ root, homeDir: home.dir, env: {}, harness: 'opencode', file: 'top.ts' });
    expect(top.added).toEqual([]);
  });

  it('skips project instruction discovery when OPENCODE_DISABLE_PROJECT_CONFIG=1', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/AGENTS.md', '# Root\n\nUse pnpm for installs.\n');
    home.write('repo/opencode.json', JSON.stringify({ instructions: ['RULE.md'] }));
    home.write('repo/RULE.md', '# Rule\n\nRun `pnpm test` before committing.\n');
    home.write('repo/nested/AGENTS.md', '# Nested\n\nKeep functions small.\n');
    const root = path.join(home.dir, 'repo');

    const disabled = scanProject({
      root,
      homeDir: home.dir,
      env: { OPENCODE_DISABLE_PROJECT_CONFIG: '1' },
      harness: 'opencode',
    });
    expect(disabled.files).toEqual([]);
    expect(disabled.findings.map((finding) => finding.ruleId)).toEqual(['memory/no-instructions']);
  });
});
