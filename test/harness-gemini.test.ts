import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanProject } from '../src/scanner.js';
import { traceProject } from '../src/trace.js';
import { estimateTokens, stripHtmlComments } from '../src/core/text.js';
import { toPosix } from '../src/fsutil.js';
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

describe('Gemini CLI adapter', () => {
  it('loads global ~/.gemini/GEMINI.md with --user and the workspace hierarchy from project root to cwd', () => {
    const home = temp('ctxscale-home-');
    home.write('.gemini/GEMINI.md', '# Global\n\nPrefer small commits.\n');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/GEMINI.md', '# Repo\n\nUse pnpm for installs.\n');
    home.write('repo/pkg/GEMINI.md', '# Pkg\n\nRun `pnpm test` before committing.\n');
    const root = path.join(home.dir, 'repo', 'pkg');

    const withoutUser = scanProject({ root, homeDir: home.dir, env: {}, harness: 'gemini' });
    expect(withoutUser.harness).toBe('gemini');
    expect(withoutUser.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual([
      '~/repo/GEMINI.md',
      'GEMINI.md',
    ]);

    const withUser = scanProject({ root, homeDir: home.dir, env: {}, harness: 'gemini', includeUser: true });
    const launch = withUser.files.filter((file) => file.load === 'launch');
    expect(launch.map((file) => file.path)).toEqual(['~/.gemini/GEMINI.md', '~/repo/GEMINI.md', 'GEMINI.md']);
    expect(launch.map((file) => file.scope)).toEqual(['user', 'project', 'project']);
    const expected =
      tokens('# Global\n\nPrefer small commits.\n') +
      tokens('# Repo\n\nUse pnpm for installs.\n') +
      tokens('# Pkg\n\nRun `pnpm test` before committing.\n');
    expect(withUser.totals.launchTokens).toBe(expected);
  });

  it('reads context.fileName from Gemini settings.json and reports malformed settings', () => {
    const home = temp('ctxscale-home-');
    home.write('.gemini/settings.json', JSON.stringify({ context: { fileName: ['AGENTS.md', 'GEMINI.md'] } }));
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/AGENTS.md', '# Agents\n\nUse pnpm for installs.\n');
    home.write('repo/GEMINI.md', '# Gemini\n\nRun `pnpm test` before committing.\n');
    const root = path.join(home.dir, 'repo');

    const both = scanProject({ root, homeDir: home.dir, env: {}, harness: 'gemini' });
    expect(both.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['AGENTS.md', 'GEMINI.md']);

    home.write('repo/.gemini/settings.json', JSON.stringify({ context: { fileName: 'TEAM.md' } }));
    home.write('repo/TEAM.md', '# Team\n\nKeep functions small.\n');
    const overridden = scanProject({ root, homeDir: home.dir, env: {}, harness: 'gemini' });
    expect(overridden.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['TEAM.md']);

    home.write('repo/.gemini/settings.json', '{ not json');
    const broken = scanProject({ root, homeDir: home.dir, env: {}, harness: 'gemini' });
    const invalid = broken.findings.filter((finding) => finding.ruleId === 'harness/invalid-config');
    expect(invalid).toHaveLength(1);
    expect(invalid[0]).toMatchObject({ file: '.gemini/settings.json', severity: 'warning' });
    // Falls back to the global setting (AGENTS.md + GEMINI.md).
    expect(broken.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['AGENTS.md', 'GEMINI.md']);
  });

  it('expands @imports up to five hops and reports missing files, cycles and the depth limit', () => {
    const home = temp('ctxscale-home-');
    home.write('absolute.md', '# Absolute\n\nUse named exports.\n');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    const absoluteSpec = toPosix(path.join(home.dir, 'absolute.md'));
    const mainText = [
      '# Main',
      '',
      '@./parts/guide.md',
      '@./parts/missing.md',
      '@./parts/cycle-a.md',
      '@./deep/d1.md',
      `@${absoluteSpec}`,
      '',
    ].join('\n');
    home.write('repo/GEMINI.md', mainText);
    home.write('repo/parts/guide.md', '# Guide\n\n@./nested.md\n');
    home.write('repo/parts/nested.md', '# Nested\n\nKeep helpers small.\n');
    home.write('repo/parts/cycle-a.md', '# A\n\n@./cycle-b.md\n');
    home.write('repo/parts/cycle-b.md', '# B\n\n@./cycle-a.md\n');
    home.write('repo/deep/d1.md', '# D1\n\n@./d2.md\n');
    home.write('repo/deep/d2.md', '# D2\n\n@./d3.md\n');
    home.write('repo/deep/d3.md', '# D3\n\n@./d4.md\n');
    home.write('repo/deep/d4.md', '# D4\n\n@./d5.md\n');
    home.write('repo/deep/d5.md', '# D5\n\n@./d6.md\n');
    home.write('repo/deep/d6.md', '# D6\n\nThis file is one hop too far and is not loaded.\n');
    const root = path.join(home.dir, 'repo');

    const result = scanProject({ root, homeDir: home.dir, env: {}, harness: 'gemini' });
    const main = result.files.find((file) => file.path === 'GEMINI.md');
    expect(main?.imports.map((node) => [node.specifier, node.status])).toEqual([
      ['./parts/guide.md', 'loaded'],
      ['./parts/missing.md', 'missing'],
      ['./parts/cycle-a.md', 'loaded'],
      ['./deep/d1.md', 'loaded'],
      [absoluteSpec, 'loaded'],
    ]);
    expect(main?.imports[4]).toMatchObject({ path: '~/absolute.md', status: 'loaded' });
    expect(main?.imports[4]?.external).toBeUndefined();

    const missing = result.findings.filter((finding) => finding.ruleId === 'import/missing');
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({ file: 'GEMINI.md', line: 4, column: 1, severity: 'error' });
    expect(missing[0]?.message).toContain('error comment');

    const cycles = result.findings.filter((finding) => finding.ruleId === 'import/cycle');
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toMatchObject({ file: 'parts/cycle-b.md', line: 3, severity: 'error' });

    const depth = result.findings.filter((finding) => finding.ruleId === 'import/depth-exceeded');
    expect(depth).toHaveLength(1);
    expect(depth[0]).toMatchObject({ file: 'deep/d5.md', line: 3, severity: 'warning' });
    expect(depth[0]?.message).toContain('6 hops deep');
    expect(depth[0]?.message).toContain('5 levels');
    expect(result.findings.some((finding) => finding.ruleId === 'import/external')).toBe(false);

    const guideNode = main?.imports[0];
    expect(guideNode?.tokens).toBe(tokens('# Guide\n\n@./nested.md\n') + tokens('# Nested\n\nKeep helpers small.\n'));
    const cycleNode = main?.imports[2];
    expect(cycleNode?.tokens).toBe(tokens('# A\n\n@./cycle-b.md\n') + tokens('# B\n\n@./cycle-a.md\n'));
    const deepNode = main?.imports[3];
    const deepExpected = ['d1', 'd2', 'd3', 'd4', 'd5']
      .map((name, index) => tokens(`# D${index + 1}\n\n@./${name === 'd5' ? 'd6' : `d${index + 2}`}.md\n`))
      .reduce((sum, value) => sum + value, 0);
    expect(deepNode?.tokens).toBe(deepExpected);
    expect(deepNode?.tokens).toBeLessThan(deepExpected + tokens('# D6\n\nThis file is one hop too far and is not loaded.\n'));

    const absoluteNode = main?.imports[4];
    expect(absoluteNode?.tokens).toBe(tokens('# Absolute\n\nUse named exports.\n'));
    expect(main?.tokens).toBe(
      tokens(mainText) +
        (guideNode?.tokens ?? 0) +
        (cycleNode?.tokens ?? 0) +
        (deepNode?.tokens ?? 0) +
        (absoluteNode?.tokens ?? 0),
    );
  });

  it('loads nested GEMINI.md files on demand when a file in that directory is traced', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/GEMINI.md', '# Root\n\nUse pnpm for installs.\n');
    home.write('repo/nested/api/GEMINI.md', '# API\n\n@./shared.md\n');
    home.write('repo/nested/api/shared.md', '# Shared\n\nValidate request bodies before handlers run.\n');
    home.write('repo/nested/other/GEMINI.md', '# Other\n\nKeep scripts deterministic.\n');
    const root = path.join(home.dir, 'repo');

    const scan = scanProject({ root, homeDir: home.dir, env: {}, harness: 'gemini' });
    const launch = scan.files.filter((file) => file.load === 'launch');
    const conditional = scan.files.filter((file) => file.load === 'conditional');
    expect(launch.map((file) => file.path)).toEqual(['GEMINI.md']);
    expect(conditional.map((file) => file.path)).toEqual(['nested/api/GEMINI.md', 'nested/other/GEMINI.md']);
    expect(conditional.map((file) => file.paths)).toEqual([['nested/api/**'], ['nested/other/**']]);
    expect(conditional[0]?.tokens).toBe(
      tokens('# API\n\n@./shared.md\n') + tokens('# Shared\n\nValidate request bodies before handlers run.\n'),
    );

    const traced = traceProject({ root, homeDir: home.dir, env: {}, harness: 'gemini', file: 'nested/api/users.ts' });
    expect(traced.harness).toBe('gemini');
    expect(traced.added.map((item) => item.path)).toEqual(['nested/api/GEMINI.md']);
    expect(traced.added[0]?.patterns).toEqual(['nested/api/**']);
    expect(traced.added[0]?.tokens).toBe(conditional[0]?.tokens);
    expect(traced.totalTokens).toBe(traced.baseTokens + (traced.added[0]?.tokens ?? 0));
    expect(traced.notes[0]).toContain("Excludes Gemini CLI's system prompt");

    const noMatch = traceProject({ root, homeDir: home.dir, env: {}, harness: 'gemini', file: 'top.ts' });
    expect(noMatch.added).toEqual([]);
  });

  it('reports when no instruction files exist', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    const result = scanProject({ root: path.join(home.dir, 'repo'), homeDir: home.dir, env: {}, harness: 'gemini' });
    expect(result.files).toEqual([]);
    expect(result.findings.map((finding) => finding.ruleId)).toEqual(['memory/no-instructions']);
    expect(result.findings[0]?.message).toContain('GEMINI.md');
  });
});
