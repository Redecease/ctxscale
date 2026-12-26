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

describe('GitHub Copilot adapter', () => {
  it('counts repo-wide, path-specific and AGENTS.md instructions, and reports invalid or shadowed files', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/.github/copilot-instructions.md', '# Copilot\n\nUse pnpm for installs.\n');
    home.write(
      'repo/.github/instructions/api.instructions.md',
      ['---', 'applyTo: "src/api/**/*.ts,src/api/**/*.tsx"', '---', '# API', '', 'Validate request bodies before handlers run.', ''].join('\n'),
    );
    home.write(
      'repo/.github/instructions/tests.instructions.md',
      ['---', 'applyTo:', '  - "tests/**"', '  - "**/*.test.ts"', 'excludeAgent: "code-review"', '---', '# Tests', '', 'Keep tests next to the code they cover.', ''].join('\n'),
    );
    home.write(
      'repo/.github/instructions/frontend/components.instructions.md',
      ['---', 'applyTo: "src/components/**/*.tsx"', '---', '# Components', '', 'Prefer small components with explicit props.', ''].join('\n'),
    );
    home.write('repo/.github/instructions/nofm.instructions.md', '# No metadata\n\nThis file has no frontmatter.\n');
    home.write('repo/.github/instructions/nokey.instructions.md', ['---', 'description: Missing applyTo', '---', '# No key', '', 'Nothing applies this.', ''].join('\n'));
    home.write('repo/.github/instructions/unclosed.instructions.md', ['---', 'applyTo: "src/**"', '# Missing close', '', 'Broken.', ''].join('\n'));
    home.write(
      'repo/.github/instructions/badglob.instructions.md',
      ['---', 'applyTo: "src/[bad/**"', '---', '# Bad glob', '', 'Broken pattern.', ''].join('\n'),
    );
    home.write('repo/AGENTS.md', '# Agents\n\nRun `pnpm test` before committing.\n');
    home.write('repo/CLAUDE.md', '# Claude alt\n\nThis alternative should not be counted.\n');
    home.write('repo/GEMINI.md', '# Gemini alt\n\nThis alternative should not be counted either.\n');
    const root = path.join(home.dir, 'repo');

    const result = scanProject({ root, homeDir: home.dir, env: {}, harness: 'copilot' });
    expect(result.harness).toBe('copilot');
    const launch = result.files.filter((file) => file.load === 'launch');
    expect(launch.map((file) => file.path)).toEqual(['.github/copilot-instructions.md', 'AGENTS.md']);
    expect(launch.map((file) => file.ownTokens)).toEqual([
      tokens('# Copilot\n\nUse pnpm for installs.\n'),
      tokens('# Agents\n\nRun `pnpm test` before committing.\n'),
    ]);

    const conditional = result.files.filter((file) => file.load === 'conditional');
    expect(conditional.map((file) => [file.path, file.paths])).toEqual([
      ['.github/instructions/api.instructions.md', ['src/api/**/*.ts', 'src/api/**/*.tsx']],
      ['.github/instructions/badglob.instructions.md', ['src/[bad/**']],
      ['.github/instructions/frontend/components.instructions.md', ['src/components/**/*.tsx']],
      ['.github/instructions/tests.instructions.md', ['tests/**', '**/*.test.ts']],
    ]);
    expect(conditional[0]?.ownTokens).toBe(tokens('# API\n\nValidate request bodies before handlers run.\n'));
    expect(conditional[3]?.ownTokens).toBe(tokens('# Tests\n\nKeep tests next to the code they cover.\n'));

    const invalidFm = result.findings.filter((finding) => finding.ruleId === 'harness/invalid-frontmatter');
    expect(invalidFm.map((finding) => finding.file).sort()).toEqual([
      '.github/instructions/nofm.instructions.md',
      '.github/instructions/nokey.instructions.md',
      '.github/instructions/unclosed.instructions.md',
    ]);
    expect(invalidFm.every((finding) => finding.severity === 'warning')).toBe(true);

    const invalidPattern = result.findings.filter((finding) => finding.ruleId === 'harness/invalid-pattern');
    expect(invalidPattern).toHaveLength(1);
    expect(invalidPattern[0]).toMatchObject({ file: '.github/instructions/badglob.instructions.md', line: 2, severity: 'warning' });

    const shadowed = result.findings.filter((finding) => finding.ruleId === 'harness/shadowed-file');
    expect(shadowed.map((finding) => finding.file).sort()).toEqual(['CLAUDE.md', 'GEMINI.md']);
    expect(shadowed.every((finding) => finding.severity === 'info')).toBe(true);

    const expectedTokens = tokens('# Copilot\n\nUse pnpm for installs.\n') + tokens('# Agents\n\nRun `pnpm test` before committing.\n');
    expect(result.totals.launchTokens).toBe(expectedTokens);

    const api = traceProject({ root, homeDir: home.dir, env: {}, harness: 'copilot', file: 'src/api/users.ts' });
    expect(api.added.map((item) => item.path)).toEqual(['.github/instructions/api.instructions.md']);
    expect(api.added[0]?.patterns).toEqual(['src/api/**/*.ts']);

    const tests = traceProject({ root, homeDir: home.dir, env: {}, harness: 'copilot', file: 'tests/foo.test.ts' });
    expect(tests.added[0]?.patterns).toEqual(['tests/**', '**/*.test.ts']);

    const component = traceProject({ root, homeDir: home.dir, env: {}, harness: 'copilot', file: 'src/components/Button.tsx' });
    expect(component.added.map((item) => item.path)).toEqual(['.github/instructions/frontend/components.instructions.md']);

    const none = traceProject({ root, homeDir: home.dir, env: {}, harness: 'copilot', file: 'README.md' });
    expect(none.added).toEqual([]);
    expect(none.baseTokens).toBe(result.totals.launchTokens);
  });

  it('uses CLAUDE.md or GEMINI.md at the repository root only when AGENTS.md is absent', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/CLAUDE.md', '# Claude instructions\n\nUse pnpm for installs.\n');
    home.write('repo/GEMINI.md', '# Gemini instructions\n\nShould be shadowed by CLAUDE.md.\n');
    const root = path.join(home.dir, 'repo');

    const claude = scanProject({ root, homeDir: home.dir, env: {}, harness: 'copilot' });
    expect(claude.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['CLAUDE.md']);
    const shadowed = claude.findings.filter((finding) => finding.ruleId === 'harness/shadowed-file');
    expect(shadowed.map((finding) => finding.file)).toEqual(['GEMINI.md']);

    // A fresh directory with only GEMINI.md falls back to GEMINI.md.
    const home2 = temp('ctxscale-home-');
    home2.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home2.write('repo/GEMINI.md', '# Gemini instructions\n\nRun `pnpm test` before committing.\n');
    const gemini = scanProject({ root: path.join(home2.dir, 'repo'), homeDir: home2.dir, env: {}, harness: 'copilot' });
    expect(gemini.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['GEMINI.md']);
  });

  it('reports no instruction files for an empty Copilot project and leaves nested AGENTS.md uncounted', () => {
    const home = temp('ctxscale-home-');
    home.write('empty/.git/HEAD', 'ref: refs/heads/main\n');
    const empty = scanProject({ root: path.join(home.dir, 'empty'), homeDir: home.dir, env: {}, harness: 'copilot' });
    expect(empty.files).toEqual([]);
    expect(empty.findings.map((finding) => finding.ruleId)).toEqual(['memory/no-instructions']);
    expect(empty.findings[0]?.message).toContain('Copilot');

    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/AGENTS.md', '# Root\n\nUse pnpm for installs.\n');
    home.write('repo/packages/AGENTS.md', '# Packages\n\nKeep packages self-contained.\n');
    const nested = scanProject({ root: path.join(home.dir, 'repo'), homeDir: home.dir, env: {}, harness: 'copilot' });
    expect(nested.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['AGENTS.md']);
    expect(nested.files.filter((file) => file.load === 'conditional')).toEqual([]);
    expect(nested.notes.some((note) => note.includes('Nested AGENTS.md'))).toBe(true);
  });
});
