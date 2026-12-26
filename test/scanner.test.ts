import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Finding, ScanResult } from '../src/types.js';
import { scanProject } from '../src/scanner.js';
import { traceProject } from '../src/trace.js';
import { RULE_IDS, SKILL_ENTRY_CHAR_CAP } from '../src/core/rules.js';
import { countLoadedLines, estimateTokens, loadedChars, stripHtmlComments } from '../src/core/text.js';
import { makeTempDir, repeatLines, type TempProject } from './helpers.js';

const dirs: TempProject[] = [];
function project(prefix?: string): TempProject {
  const temp = makeTempDir(prefix);
  dirs.push(temp);
  return temp;
}
afterEach(() => {
  while (dirs.length > 0) dirs.pop()?.cleanup();
});

function ids(result: ScanResult): string[] {
  return result.findings.map((finding) => finding.ruleId);
}
function only(result: ScanResult, ruleId: string): Finding[] {
  return result.findings.filter((finding) => finding.ruleId === ruleId);
}
function tokens(text: string): number {
  return estimateTokens(stripHtmlComments(text).text);
}

describe('scanProject: clean project and core accounting', () => {
  function buildClean(): TempProject {
    const p = project();
    p.write(
      'CLAUDE.md',
      [
        '# Acme API',
        '',
        'Architecture notes: @docs/architecture.md',
        '',
        'Use pnpm for installs and run `pnpm test` before committing.',
        '<!-- maintainer note: this is stripped before Claude sees it -->',
        '',
      ].join('\n'),
    );
    p.write('docs/architecture.md', '# Architecture\n\nAPI handlers live in src/api/handlers and validate input with zod.\n');
    p.write(
      '.claude/rules/testing.md',
      ['---', 'paths:', '  - "src/**/*.test.ts"', '---', '# Testing', '', 'Run `pnpm vitest run` for the touched package.', ''].join('\n'),
    );
    p.write('.claude/rules/style.md', '# Style\n\nUse single quotes and 2 spaces for indentation.\n');
    p.write(
      '.claude/skills/deploy/SKILL.md',
      [
        '---',
        'name: deploy',
        'description: Deploy the app safely. Use when the user asks to ship a release.',
        '---',
        '# Deploy',
        '',
        'Run the deployment checklist and verify the health endpoint afterwards.',
        '',
      ].join('\n'),
    );
    p.write(
      '.claude/skills/hidden/SKILL.md',
      ['---', 'name: hidden', 'description: A manual-only skill.', 'disable-model-invocation: true', '---', '# Hidden', '', 'Manual steps.'].join('\n'),
    );
    return p;
  }

  it('resolves imports, path-scoped rules, and asset listings', () => {
    const p = buildClean();
    const result = scanProject({ root: p.dir });

    expect(result.findings).toEqual([]);
    expect(result.status).toBe('pass');
    expect(ids(result)).toHaveLength(0);

    const claude = result.files.find((file) => file.path === 'CLAUDE.md');
    const style = result.files.find((file) => file.path === '.claude/rules/style.md');
    const testing = result.files.find((file) => file.path === '.claude/rules/testing.md');
    expect(claude).toBeDefined();
    expect(style?.load).toBe('launch');
    expect(testing?.load).toBe('conditional');
    expect(testing?.paths).toEqual(['src/**/*.test.ts']);
    expect(testing?.note).toBeUndefined();

    const archText = stripHtmlComments('# Architecture\n\nAPI handlers live in src/api/handlers and validate input with zod.\n').text;
    const archTokens = estimateTokens(archText);
    const archChars = loadedChars(archText);
    const claudeOwn = tokens(
      ['# Acme API', '', 'Architecture notes: @docs/architecture.md', '', 'Use pnpm for installs and run `pnpm test` before committing.', '<!-- maintainer note: this is stripped before Claude sees it -->', ''].join('\n'),
    );
    expect(claude?.imports).toHaveLength(1);
    expect(claude?.imports[0]).toMatchObject({ specifier: 'docs/architecture.md', status: 'loaded', path: 'docs/architecture.md', tokens: archTokens });
    expect(claude?.ownTokens).toBe(claudeOwn);
    expect(claude?.tokens).toBe(claudeOwn + archTokens);
    expect(claude?.chars).toBe((claude?.ownChars ?? 0) + archChars);
    expect(claude?.strippedChars).toBeGreaterThan(0);
    expect(claude?.path).not.toContain('\\');

    const deploy = result.assets.find((asset) => asset.name === 'deploy');
    const hidden = result.assets.find((asset) => asset.name === 'hidden');
    expect(result.assets).toHaveLength(2);
    expect(deploy).toMatchObject({ kind: 'skill', visible: true, hasDescription: true, scope: 'project' });
    expect(hidden).toMatchObject({ kind: 'skill', visible: false, listingTokens: 0, listedChars: 0 });
    expect(hidden?.bodyTokens).toBeGreaterThan(0);
    expect(deploy?.combinedChars).toBe('deploy'.length + 'Deploy the app safely. Use when the user asks to ship a release.'.length);
    expect(deploy?.listingTokens).toBe(Math.ceil((deploy?.listedChars ?? 0) / 4));

    const totals = result.totals;
    const launchFiles = result.files.filter((file) => file.load === 'launch');
    expect(launchFiles.map((file) => file.path)).toEqual(['CLAUDE.md', '.claude/rules/style.md']);
    expect(totals.instructionTokens).toBe(launchFiles.reduce((sum, file) => sum + file.tokens, 0));
    expect(totals.listingTokens).toBe(deploy?.listingTokens);
    expect(totals.launchTokens).toBe(totals.instructionTokens + totals.listingTokens);
    expect(totals.launchPct).toBeCloseTo((totals.launchTokens / 200000) * 100, 10);
    expect(totals.budgetPct).toBeCloseTo((totals.launchTokens / 4000) * 100, 10);
    expect(totals.loadedFiles).toBe(2);
    expect(totals.conditionalRuleCount).toBe(1);
    expect(totals.conditionalRuleTokens).toBe(testing?.tokens);
    expect(totals.visibleListingCount).toBe(1);
    expect(totals.hiddenAssetCount).toBe(1);
    expect(totals.onDemandCount).toBe(2);
    expect(totals.onDemandTokens).toBe((deploy?.bodyTokens ?? 0) + (hidden?.bodyTokens ?? 0));

    for (const finding of result.findings) {
      expect(RULE_IDS).toContain(finding.ruleId);
    }
  });

  it('traces what loads at launch and which path-scoped rules a file activates', () => {
    const p = buildClean();
    const match = traceProject({ root: p.dir, file: 'src/api/users.test.ts' });
    const scan = scanProject({ root: p.dir });
    const testing = scan.files.find((file) => file.path === '.claude/rules/testing.md');

    expect(match.file).toBe('src/api/users.test.ts');
    expect(match.baseTokens).toBe(scan.totals.launchTokens);
    expect(match.addedTokens).toBe(testing?.tokens);
    expect(match.totalTokens).toBe(match.baseTokens + match.addedTokens);
    expect(match.added).toHaveLength(1);
    expect(match.added[0]).toMatchObject({ path: '.claude/rules/testing.md', patterns: ['src/**/*.test.ts'], tokens: testing?.tokens });
    expect(match.baseFiles.some((file) => file.path.startsWith('Asset listing'))).toBe(true);
    expect(match.notes.join(' ')).toContain('User scope');

    const noMatch = traceProject({ root: p.dir, file: 'src/api/users.ts' });
    expect(noMatch.added).toEqual([]);
    expect(noMatch.addedTokens).toBe(0);
    expect(noMatch.totalTokens).toBe(noMatch.baseTokens);
  });
});

describe('scanProject: imports', () => {
  it('reports missing, directory, cycle, duplicate, external, and expensive imports accurately', () => {
    const parent = project();
    parent.write('shared.md', '# Shared\n\nCompany-wide release checklist for every service.\n');
    parent.write('project/a.md', '# A\n\nRules from a that are loaded once even if imported twice.\n');
    parent.write('project/cycle-a.md', '# Cycle A\n\nPoints to @cycle-b.md for more.\n');
    parent.write('project/cycle-b.md', '# Cycle B\n\nBack to @cycle-a.md again.\n');
    parent.write('project/docs/sub.md/keep.txt', 'this path is a directory, not a markdown file');
    parent.write('project/big.md', 'x'.repeat(4400));
    parent.write(
      'project/CLAUDE.md',
      [
        '# Rules',
        'Read @a.md first and again @a.md.',
        'Then @cycle-a.md and @missing.md.',
        'Directory import @docs/sub.md and scoped @anthropic-ai/sdk.',
        'Shared @../shared.md and big @big.md.',
        '',
      ].join('\n'),
    );

    const root = path.join(parent.dir, 'project');
    const result = scanProject({ root });

    const missing = only(result, 'import/missing');
    expect(missing).toHaveLength(2);
    expect(missing.map((finding) => finding.message).join(' ')).toContain('@missing.md');
    expect(missing.map((finding) => finding.message).join(' ')).toContain('points to a directory');
    expect(result.findings.some((finding) => finding.message.includes('anthropic-ai/sdk'))).toBe(false);

    const cycles = only(result, 'import/cycle');
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toMatchObject({ file: 'cycle-b.md', line: 3, severity: 'error' });

    const duplicates = only(result, 'import/duplicate');
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0]).toMatchObject({ file: 'CLAUDE.md', line: 2, severity: 'info' });

    const external = only(result, 'import/external');
    expect(external).toHaveLength(1);
    expect(external[0]).toMatchObject({ file: 'CLAUDE.md', line: 5, severity: 'info' });

    const expensive = only(result, 'import/expensive');
    expect(expensive).toHaveLength(1);
    expect(expensive[0]).toMatchObject({ file: 'CLAUDE.md', line: 5, severity: 'info' });
    expect(expensive[0]?.message).toContain('@big.md');

    const claude = result.files.find((file) => file.path === 'CLAUDE.md');
    expect(claude?.imports.map((node) => node.status)).toEqual(['loaded', 'duplicate', 'loaded', 'missing', 'missing', 'loaded', 'loaded']);
    expect(claude?.imports[0]?.tokens).toBe(tokens('# A\n\nRules from a that are loaded once even if imported twice.\n'));
    const cycleTokens = tokens('# Cycle A\n\nPoints to @cycle-b.md for more.\n') + tokens('# Cycle B\n\nBack to @cycle-a.md again.\n');
    expect(claude?.imports[2]?.tokens).toBe(cycleTokens);
    expect(claude?.imports[2]?.children[0]?.children[0]).toMatchObject({ status: 'cycle', tokens: 0 });
    expect(claude?.imports[5]).toMatchObject({ status: 'loaded', external: true });
    expect(claude?.imports[0]?.path).toBe('a.md');
    expect(result.status).toBe('fail');
    expect(result.counts.error).toBe(3);
  });

  it('enforces the four-hop import depth limit', () => {
    const p = project();
    p.write('CLAUDE.md', '# Root\n\nSee @deep/d1.md.\n');
    p.write('deep/d1.md', '# D1\n\n@d2.md\n');
    p.write('deep/d2.md', '# D2\n\n@d3.md\n');
    p.write('deep/d3.md', '# D3\n\n@d4.md\n');
    p.write('deep/d4.md', '# D4\n\n@d5.md\n');
    p.write('deep/d5.md', '# D5\n\nThis file is one hop too far and must not be loaded.\n');

    const result = scanProject({ root: p.dir });
    const depth = only(result, 'import/depth-exceeded');
    expect(depth).toHaveLength(1);
    expect(depth[0]).toMatchObject({ file: 'deep/d4.md', line: 3, severity: 'warning' });
    expect(depth[0]?.message).toContain('5 hops');

    const claude = result.files.find((file) => file.path === 'CLAUDE.md');
    const expected =
      tokens('# Root\n\nSee @deep/d1.md.\n') +
      tokens('# D1\n\n@d2.md\n') +
      tokens('# D2\n\n@d3.md\n') +
      tokens('# D3\n\n@d4.md\n') +
      tokens('# D4\n\n@d5.md\n');
    expect(claude?.tokens).toBe(expected);
    const d4 = claude?.imports[0]?.children[0]?.children[0]?.children[0];
    expect(d4?.children[0]).toMatchObject({ specifier: 'd5.md', status: 'depth-limit', tokens: 0 });
    expect(result.counts.error).toBe(0);
  });

  it.runIf(process.platform === 'win32')('does not load backslash-separated imports on Windows', () => {
    const p = project();
    p.write('CLAUDE.md', '# Root\n\nSee @docs\\guide.md for details.\n');
    p.write('docs/guide.md', '# Guide\n\nThis guide uses backslash-free rules everywhere.\n');
    const result = scanProject({ root: p.dir });
    const missing = only(result, 'import/missing');
    expect(missing).toHaveLength(1);
    expect(missing[0]?.message).toContain('backslashes');
    expect(missing[0]?.message).toContain('forward slashes');
    const claude = result.files.find((file) => file.path === 'CLAUDE.md');
    expect(claude?.imports[0]).toMatchObject({ status: 'missing', tokens: 0 });
    expect(claude?.tokens).toBe(tokens('# Root\n\nSee @docs\\guide.md for details.\n'));
    expect(claude?.tokens).toBeLessThan(tokens('# Root\n\nSee @docs\\guide.md for details.\n') + tokens('# Guide\n\nThis guide uses backslash-free rules everywhere.\n'));
  });

  it('does not include text from code blocks or backticked mentions as imports', () => {
    const p = project();
    p.write('CLAUDE.md', ['# Rules', 'Use `@missing.md` as an example.', '```md', '@also-missing.md', '```', 'Mentioning @scope/pkg is fine.'].join('\n'));
    const result = scanProject({ root: p.dir });
    expect(result.findings).toEqual([]);
    expect(result.files[0]?.imports).toEqual([]);
  });
});

describe('scanProject: AGENTS.md, local instructions, and ancestors', () => {
  it('loads AGENTS.md at launch only when no CLAUDE.md exists', () => {
    const p = project();
    p.write('AGENTS.md', '# Agents\n\nShared instructions for every coding agent.\n');
    p.write('.claude/AGENTS.md', '# Claude agents\n\nExtra notes for Claude.\n');
    const onlyAgents = scanProject({ root: p.dir });
    expect(onlyAgents.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['AGENTS.md', '.claude/AGENTS.md']);
    expect(ids(onlyAgents)).not.toContain('memory/agents-md-ignored');
    expect(onlyAgents.totals.instructionTokens).toBe(tokens('# Agents\n\nShared instructions for every coding agent.\n') + tokens('# Claude agents\n\nExtra notes for Claude.\n'));

    p.write('CLAUDE.md', '# Claude\n\nProject rules for Claude Code.\n');
    const withClaude = scanProject({ root: p.dir });
    expect(withClaude.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['CLAUDE.md']);
    const ignored = only(withClaude, 'memory/agents-md-ignored');
    expect(ignored).toHaveLength(2);
    expect(ignored.map((finding) => finding.file).sort()).toEqual(['.claude/AGENTS.md', 'AGENTS.md']);
    expect(withClaude.totals.instructionTokens).toBe(tokens('# Claude\n\nProject rules for Claude Code.\n'));
  });

  it('counts AGENTS.md imported by CLAUDE.md without warning', () => {
    const p = project();
    p.write('AGENTS.md', '# Agents\n\nShared instructions for every coding agent.\n');
    p.write('CLAUDE.md', '# Claude\n\n@AGENTS.md\n\nRun `pnpm test` before committing.\n');
    const result = scanProject({ root: p.dir });
    expect(ids(result)).not.toContain('memory/agents-md-ignored');
    const claude = result.files.find((file) => file.path === 'CLAUDE.md');
    expect(claude?.imports[0]).toMatchObject({ specifier: 'AGENTS.md', status: 'loaded' });
    expect(result.files).toHaveLength(1);
    expect(claude?.tokens).toBeGreaterThan(tokens('# Claude\n\n@AGENTS.md\n\nRun `pnpm test` before committing.\n'));
  });

  it('flags both CLAUDE.md and .claude/CLAUDE.md, and scans ancestors top-down', () => {
    const p = project();
    p.write('CLAUDE.md', '# Root\n\nRoot instructions that apply everywhere.\n');
    p.write('.claude/CLAUDE.md', '# Dot\n\nDuplicate location notes.\n');
    const both = scanProject({ root: p.dir });
    expect(both.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['CLAUDE.md', '.claude/CLAUDE.md']);
    const bothFinding = only(both, 'memory/both-locations');
    expect(bothFinding).toHaveLength(1);
    expect(bothFinding[0]?.severity).toBe('info');

    p.write('app/CLAUDE.md', '# App\n\nApp-specific instructions.\n');
    p.write('app/CLAUDE.local.md', '# Local\n\nMy personal app notes.\n');
    p.write('app/.gitignore', 'CLAUDE.local.md\n');
    const nested = scanProject({ root: path.join(p.dir, 'app') });
    const launch = nested.files.filter((file) => file.load === 'launch');
    // Root CLAUDE.md and .claude/CLAUDE.md come from the ancestor, then app CLAUDE.md and CLAUDE.local.md.
    expect(launch).toHaveLength(4);
    expect(launch.slice(-2).map((file) => file.path)).toEqual(['CLAUDE.md', 'CLAUDE.local.md']);
    expect(launch.slice(-2).map((file) => file.scope)).toEqual(['project', 'local']);
    expect(launch[0]?.path.endsWith('CLAUDE.md')).toBe(true);
    expect(ids(nested)).not.toContain('memory/local-not-ignored');
  });

  it('warns when CLAUDE.local.md is not gitignored', () => {
    const p = project();
    p.write('CLAUDE.md', '# Project\n\nProject rules.\n');
    p.write('CLAUDE.local.md', '# Mine\n\nMy personal project notes.\n');
    const bare = scanProject({ root: p.dir });
    expect(only(bare, 'memory/local-not-ignored')).toHaveLength(1);

    p.write('.gitignore', 'node_modules/\nCLAUDE.local.md\n');
    expect(only(scanProject({ root: p.dir }), 'memory/local-not-ignored')).toHaveLength(0);

    p.write('.gitignore', 'CLAUDE.local.md\n!CLAUDE.local.md\n');
    expect(only(scanProject({ root: p.dir }), 'memory/local-not-ignored')).toHaveLength(1);

    p.write('.gitignore', '*.local.md\n');
    expect(only(scanProject({ root: p.dir }), 'memory/local-not-ignored')).toHaveLength(0);
  });

  it('reports no instructions only when nothing at all was found', () => {
    const p = project();
    const empty = scanProject({ root: p.dir });
    expect(only(empty, 'memory/no-instructions')).toHaveLength(1);
    expect(empty.totals.launchTokens).toBe(0);
    p.write('.claude/rules/only-rule.md', '# Rule\n\nRun `pnpm test` before every commit.\n');
    const withRule = scanProject({ root: p.dir });
    expect(only(withRule, 'memory/no-instructions')).toHaveLength(0);
    expect(withRule.files).toHaveLength(1);
  });
});

describe('scanProject: rules and frontmatter', () => {
  it('handles valid, invalid, and path-scoped rule frontmatter', () => {
    const p = project();
    p.write('CLAUDE.md', '# Project\n\nGeneral project instructions.\n');
    p.write('.claude/rules/broken.md', '---\npaths:\n  - "src/**/*.ts"\n# missing closing fence\n\nBroken frontmatter rule body.\n');
    p.write('.claude/rules/badpaths.md', '---\npaths: "src/**/*.ts\n---\n# Bad paths\n\nStill loads always-on.\n');
    p.write('.claude/rules/badglob.md', '---\npaths:\n  - "photos [2024/**"\n  - "src/**/*.ts"\n---\n# Bad glob\n\nConditional on the valid pattern only.\n');
    p.write('.claude/rules/empty-paths.md', '---\npaths: []\n---\n# Empty paths\n\nAlways-on rule.\n');
    p.write('.claude/rules/comma.md', '---\npaths: "src/api/**, lib/**"\n---\n# Comma paths\n\nConditional on two globs.\n');

    const result = scanProject({ root: p.dir });
    const byPath = new Map(result.files.map((file) => [file.path, file]));

    expect(byPath.get('.claude/rules/broken.md')).toMatchObject({ load: 'launch' });
    expect(byPath.get('.claude/rules/broken.md')?.note).toContain('invalid frontmatter');
    expect(byPath.get('.claude/rules/badpaths.md')).toMatchObject({ load: 'launch' });
    expect(byPath.get('.claude/rules/empty-paths.md')).toMatchObject({ load: 'launch' });
    expect(byPath.get('.claude/rules/empty-paths.md')?.paths).toBeUndefined();
    expect(byPath.get('.claude/rules/badglob.md')).toMatchObject({ load: 'conditional', paths: ['photos [2024/**', 'src/**/*.ts'] });
    expect(byPath.get('.claude/rules/comma.md')).toMatchObject({ load: 'conditional', paths: ['src/api/**', 'lib/**'] });

    const invalidFm = only(result, 'rules/invalid-frontmatter');
    expect(invalidFm).toHaveLength(2);
    expect(invalidFm.map((finding) => finding.file).sort()).toEqual(['.claude/rules/badpaths.md', '.claude/rules/broken.md']);
    expect(only(result, 'rules/invalid-frontmatter').find((f) => f.file === '.claude/rules/badpaths.md')?.line).toBe(2);

    const badGlob = only(result, 'rules/invalid-path-pattern');
    expect(badGlob).toHaveLength(1);
    expect(badGlob[0]).toMatchObject({ file: '.claude/rules/badglob.md', line: 3 });

    // Valid pattern in the same rule still loads the rule on a matching file.
    const matchSrc = traceProject({ root: p.dir, file: 'src/a.ts' });
    expect(matchSrc.added.map((item) => item.path)).toEqual(['.claude/rules/badglob.md']);
    expect(matchSrc.added[0]?.patterns).toEqual(['src/**/*.ts']);
    const matchLib = traceProject({ root: p.dir, file: 'lib/util.ts' });
    expect(matchLib.added.map((item) => item.path)).toEqual(['.claude/rules/comma.md']);
    expect(matchLib.added[0]?.patterns).toEqual(['lib/**']);
    const matchPhoto = traceProject({ root: p.dir, file: 'photos [2024/a.jpg' });
    expect(matchPhoto.added.map((item) => item.path)).not.toContain('.claude/rules/badglob.md');

    // Frontmatter is removed from context cost for valid rules, and included for unterminated ones.
    const brokenRaw = p.read('.claude/rules/broken.md');
    expect(byPath.get('.claude/rules/broken.md')?.ownTokens).toBe(estimateTokens(stripHtmlComments(brokenRaw).text));
    const badpaths = byPath.get('.claude/rules/badpaths.md');
    expect(badpaths?.ownTokens).toBe(tokens('# Bad paths\n\nStill loads always-on.\n'));
    expect(badpaths?.ownLines).toBe(countLoadedLines('# Bad paths\n\nStill loads always-on.\n'));
  });
});

describe('scanProject: user scope', () => {
  function buildHome(): { home: TempProject; root: string } {
    const home = project('ctxscale-home-');
    home.write('.claude/CLAUDE.md', '# Personal\n\nAlways use pnpm for installs in every project.\n');
    home.write('.claude/rules/personal.md', '# Personal rules\n\nPrefer small, focused commits.\n');
    home.write('.claude/rules/src-only.md', '---\npaths:\n  - "src/**"\n---\n# Source rules\n\nAdd tests for every exported function.\n');
    home.write(
      '.claude/skills/review/SKILL.md',
      '---\nname: review\ndescription: Review a pull request for bugs and missing tests.\n---\n# Review\n\nRead the diff carefully.\n',
    );
    home.write('project/CLAUDE.md', '# Project\n\nRun `pnpm test` before committing.\n');
    return { home, root: path.join(home.dir, 'project') };
  }

  it('excludes user scope by default and includes it with includeUser', () => {
    const { home, root } = buildHome();
    const without = scanProject({ root, homeDir: home.dir });
    expect(without.files.every((file) => file.scope === 'project' || file.scope === 'rule')).toBe(true);
    expect(without.assets.every((asset) => asset.scope === 'project')).toBe(true);

    const withUser = scanProject({ root, homeDir: home.dir, includeUser: true });
    const launch = withUser.files.filter((file) => file.load === 'launch');
    expect(launch.map((file) => file.scope)).toEqual(['user', 'user-rule', 'project']);
    const conditional = withUser.files.filter((file) => file.load === 'conditional');
    expect(conditional).toHaveLength(1);
    expect(conditional[0]).toMatchObject({ scope: 'user-rule', paths: ['src/**'] });
    expect(withUser.assets).toHaveLength(1);
    expect(withUser.assets[0]).toMatchObject({ kind: 'skill', name: 'review', scope: 'user', visible: true });
    expect(withUser.totals.loadedFiles).toBe(3);
    expect(withUser.findings).toEqual([]);

    const withoutTokens = without.totals.launchTokens;
    const expectedUser = tokens('# Personal\n\nAlways use pnpm for installs in every project.\n') + tokens('# Personal rules\n\nPrefer small, focused commits.\n') + (withUser.assets[0]?.listingTokens ?? 0);
    expect(withUser.totals.launchTokens).toBe(withoutTokens + expectedUser);
    expect(withUser.totals.conditionalRuleTokens).toBe(tokens('# Source rules\n\nAdd tests for every exported function.\n'));

    const traceWithout = traceProject({ root, homeDir: home.dir, file: 'src/index.ts' });
    expect(traceWithout.added).toEqual([]);
    const traceWith = traceProject({ root, homeDir: home.dir, includeUser: true, file: 'src/index.ts' });
    expect(traceWith.baseTokens).toBe(withUser.totals.launchTokens);
    expect(traceWith.added.map((item) => item.path)).toEqual(['~/.claude/rules/src-only.md']);
    expect(traceWith.added[0]?.patterns).toEqual(['src/**']);
    expect(traceWith.totalTokens).toBe(traceWith.baseTokens + withUser.totals.conditionalRuleTokens);
  });
});

describe('scanProject: budgets, sizes, and empty files', () => {
  it('warns above the budget, errors above 2x, and can disable the budget', () => {
    const p = project();
    p.write('CLAUDE.md', `# Rules\n\n${'x'.repeat(589)}\n`); // exactly 600 chars -> 150 tokens
    const warn = scanProject({ root: p.dir, budget: 100 });
    const budgetWarning = only(warn, 'size/always-on-budget');
    expect(budgetWarning).toHaveLength(1);
    expect(budgetWarning[0]?.severity).toBe('warning');
    expect(budgetWarning[0]?.message).toContain('150 est. tokens');
    expect(budgetWarning[0]?.message).toContain('50 over the 100 token budget');
    expect(warn.status).toBe('pass');
    expect(warn.totals.budgetPct).toBeCloseTo(150, 5);

    const error = scanProject({ root: p.dir, budget: 70 });
    expect(only(error, 'size/always-on-budget')[0]?.severity).toBe('error');
    expect(error.status).toBe('fail');

    const disabled = scanProject({ root: p.dir, budget: 0 });
    expect(only(disabled, 'size/always-on-budget')).toHaveLength(0);
    expect(disabled.totals.budgetPct).toBe(0);
  });

  it('applies file line and character guidance', () => {
    const p = project();
    p.write('CLAUDE.md', repeatLines(205) + '\n');
    const linesResult = scanProject({ root: p.dir, budget: 0 });
    const lineFinding = only(linesResult, 'size/file-lines');
    expect(lineFinding).toHaveLength(1);
    expect(lineFinding[0]).toMatchObject({ file: 'CLAUDE.md', severity: 'warning' });
    expect(lineFinding[0]?.message).toContain('205');

    p.write('CLAUDE.md', `# Big\n\n${'a'.repeat(40100)}\n`);
    const charsResult = scanProject({ root: p.dir, budget: 0 });
    expect(only(charsResult, 'size/file-chars')).toHaveLength(1);
    expect(only(charsResult, 'size/file-lines')).toHaveLength(0);
  });

  it('flags instruction files that contribute zero tokens', () => {
    const p = project();
    p.write('CLAUDE.md', '<!-- only a note for humans -->\n');
    const result = scanProject({ root: p.dir });
    expect(only(result, 'content/empty-file')).toHaveLength(1);
    expect(result.files[0]).toMatchObject({ ownTokens: 0, tokens: 0, ownLines: 0 });
    expect(result.files[0]?.strippedChars).toBeGreaterThan(0);
    expect(result.totals.launchTokens).toBe(0);
    expect(result.status).toBe('pass');
  });
});

describe('scanProject: assets', () => {
  it('measures listing cost, caps entries, ignores hidden assets, and flags quality issues', () => {
    const p = project();
    p.write('CLAUDE.md', '# Project\n\nRun `pnpm test` before committing.\n');
    p.write('.claude/skills/good/SKILL.md', '---\nname: good\ndescription: Reviews a pull request and reports concrete risks.\n---\n# Review\n\nRead the diff carefully.\n');
    p.write('.claude/skills/desc/SKILL.md', '# No frontmatter\n\nSteps for a skill without metadata.\n');
    p.write('.claude/skills/hidden/SKILL.md', '---\nname: hidden\ndisable-model-invocation: true\n---\n# Hidden\n\nManual-only steps.\n');
    const longDescription = 'Reviews changed files and explains concrete risks. '.repeat(40).trim();
    p.write('.claude/skills/long/SKILL.md', `---\nname: long\ndescription: ${longDescription}\n---\n# Long\n\nBody.\n`);
    p.write('.claude/skills/broken/SKILL.md', '---\nname: broken\ndescription: missing closing fence\n# Broken\n\nBody.\n');
    p.write('.claude/skills/big/SKILL.md', `---\nname: big\ndescription: A skill with a large body.\n---\n${repeatLines(505)}\n`);
    p.write('.claude/commands/ship.md', '---\ndescription: Ship the current branch.\n---\n# Ship\n\nRun the release checklist.\n');
    p.write('.claude/agents/reviewer.md', '---\nname: reviewer\ndescription: Reviews diffs for bugs.\n---\n# Reviewer\n\nFind concrete bugs.\n');

    const result = scanProject({ root: p.dir });
    const byName = new Map(result.assets.map((asset) => [asset.name, asset]));
    expect(result.assets).toHaveLength(8);

    const good = byName.get('good');
    expect(good).toMatchObject({ kind: 'skill', visible: true, hasDescription: true });
    expect(good?.listingTokens).toBe(estimateTokens('good' + 'Reviews a pull request and reports concrete risks.'));

    const desc = byName.get('desc');
    expect(desc).toMatchObject({ kind: 'skill', visible: true, hasDescription: false, description: '' });
    expect(byName.get('hidden')).toMatchObject({ visible: false, listingTokens: 0, listedChars: 0 });
    expect(byName.get('hidden')?.bodyTokens).toBeGreaterThan(0);

    const long = byName.get('long');
    expect(long?.listedChars).toBe(SKILL_ENTRY_CHAR_CAP);
    expect(long?.combinedChars).toBeGreaterThan(SKILL_ENTRY_CHAR_CAP);
    expect(long?.listingTokens).toBe(Math.ceil(SKILL_ENTRY_CHAR_CAP / 4));

    const broken = byName.get('broken');
    expect(broken).toMatchObject({ visible: true, hasDescription: false });
    expect(byName.get('big')?.bodyLines).toBe(505);
    expect(byName.get('ship')).toMatchObject({ kind: 'command', name: 'ship', hasDescription: true });
    expect(byName.get('reviewer')).toMatchObject({ kind: 'agent', name: 'reviewer', hasDescription: true });

    const missingDesc = only(result, 'assets/missing-description');
    expect(missingDesc.map((finding) => finding.file).sort()).toEqual([
      '.claude/skills/broken/SKILL.md',
      '.claude/skills/desc/SKILL.md',
    ]);
    expect(only(result, 'assets/invalid-frontmatter')).toHaveLength(1);
    expect(only(result, 'assets/invalid-frontmatter')[0]?.file).toBe('.claude/skills/broken/SKILL.md');
    expect(only(result, 'assets/entry-too-long')).toHaveLength(1);
    expect(only(result, 'assets/entry-too-long')[0]?.file).toBe('.claude/skills/long/SKILL.md');
    expect(only(result, 'assets/body-large')).toHaveLength(1);
    expect(only(result, 'assets/body-large')[0]?.file).toBe('.claude/skills/big/SKILL.md');

    const visible = result.assets.filter((asset) => asset.visible && !['desc', 'broken'].includes(asset.name));
    const expectedListing = visible.reduce((sum, asset) => sum + asset.listingTokens, 0);
    // Missing-description assets still contribute their name to the listing.
    const allVisibleListing = result.assets.filter((asset) => asset.visible).reduce((sum, asset) => sum + asset.listingTokens, 0);
    expect(expectedListing).toBeGreaterThan(0);
    expect(result.totals.listingTokens).toBe(allVisibleListing);
    expect(result.totals.visibleListingCount).toBe(7);
    expect(result.totals.hiddenAssetCount).toBe(1);
    expect(result.totals.onDemandTokens).toBe(result.assets.reduce((sum, asset) => sum + asset.bodyTokens, 0));
  });
});

describe('scanProject: rule overrides and findings hygiene', () => {
  it('downgrades or disables findings through config, and every emitted id is in the catalog', () => {
    const p = project();
    p.write('CLAUDE.md', ['# Rules', 'Write clean code.', 'api_key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789'].join('\n'));
    p.write('.claude/rules/testing.md', '---\npaths: [src/**]\n---\nRun tests.\n');
    const plain = scanProject({ root: p.dir });
    expect(only(plain, 'secret/exposed')[0]?.severity).toBe('error');
    expect(plain.status).toBe('fail');
    for (const finding of plain.findings) expect(RULE_IDS).toContain(finding.ruleId);

    p.write('ctxscale.config.json', JSON.stringify({ rules: { 'secret/*': 'warning', 'content/*': 'off', 'size/always-on-budget': 'info' } }));
    const overridden = scanProject({ root: p.dir, budget: 1 });
    const secret = only(overridden, 'secret/exposed')[0];
    expect(secret?.severity).toBe('warning');
    expect(only(overridden, 'content/vague')).toHaveLength(0);
    expect(overridden.counts.error).toBe(0);
    expect(overridden.status).toBe('pass');
    expect(overridden.options.budgetSource).toBe('flag');
  });
});
