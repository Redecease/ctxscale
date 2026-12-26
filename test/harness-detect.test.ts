import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanProject } from '../src/scanner.js';
import { traceProject } from '../src/trace.js';
import { HARNESS_IDS, HARNESS_INFO, HARNESS_SETTINGS, detectHarness, resolveHarnessId, harnessLabel } from '../src/harness.js';
import { invokeCli, makeTempDir, type TempProject } from './helpers.js';

const temps: TempProject[] = [];
function temp(prefix?: string): TempProject {
  const dir = makeTempDir(prefix);
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length > 0) temps.pop()?.cleanup();
});

describe('harness auto-detection', () => {
  it('defaults to Claude Code for an empty project and detects Claude markers first', () => {
    const p = temp();
    expect(detectHarness(p.dir)).toBe('claude');
    p.write('CLAUDE.md', '# Claude\n\nRun `pnpm test` before committing.\n');
    p.write('AGENTS.md', '# Agents\n\nRun `pnpm test` before committing.\n');
    p.write('opencode.json', '{}');
    expect(detectHarness(p.dir)).toBe('claude');
    expect(resolveHarnessId(p.dir, 'auto')).toBe('claude');
    expect(resolveHarnessId(p.dir, 'opencode')).toBe('opencode');

    const claudePlugin = temp();
    claudePlugin.write('.claude-plugin/marketplace.json', '{}');
    expect(detectHarness(claudePlugin.dir)).toBe('claude');

    const claudeAgents = temp();
    claudeAgents.write('.claude/AGENTS.md', '# Claude agents\n\nRun tests.\n');
    expect(detectHarness(claudeAgents.dir)).toBe('claude');
  });

  const markers: [string, string[], string][] = [
    ['opencode.json', ['opencode.json'], 'opencode'],
    ['opencode.jsonc', ['opencode.jsonc'], 'opencode'],
    ['.opencode config dir', ['.opencode/opencode.json'], 'opencode'],
    ['.cursor/rules dir', ['.cursor/rules/a.mdc'], 'cursor'],
    ['.cursorrules file', ['.cursorrules'], 'cursor'],
    ['GEMINI.md file', ['GEMINI.md'], 'gemini'],
    ['.gemini settings dir', ['.gemini/settings.json'], 'gemini'],
    ['copilot-instructions.md', ['.github/copilot-instructions.md'], 'copilot'],
    ['.github/instructions dir', ['.github/instructions/a.instructions.md'], 'copilot'],
    ['.codex config dir', ['.codex/config.toml'], 'codex'],
    ['AGENTS.override.md', ['AGENTS.override.md'], 'codex'],
    ['AGENTS.md only', ['AGENTS.md'], 'agents'],
  ];

  it.each(markers)('detects %s as %s', (_name, files, expected) => {
    const p = temp();
    for (const file of files) p.write(file, '# Marker\n\nSome instructions.\n');
    expect(detectHarness(p.dir)).toBe(expected);
  });

  it('uses a fixed priority when several harnesses have markers', () => {
    const openVsCursor = temp();
    openVsCursor.write('opencode.json', '{}');
    openVsCursor.write('.cursor/rules/a.mdc', '---\nalwaysApply: true\n---\nRule.\n');
    expect(detectHarness(openVsCursor.dir)).toBe('opencode');

    const cursorVsCopilot = temp();
    cursorVsCopilot.write('.cursor/rules/a.mdc', '---\nalwaysApply: true\n---\nRule.\n');
    cursorVsCopilot.write('.github/copilot-instructions.md', '# Copilot\n\nRun tests.\n');
    expect(detectHarness(cursorVsCopilot.dir)).toBe('cursor');

    const copilotVsGemini = temp();
    copilotVsGemini.write('.github/copilot-instructions.md', '# Copilot\n\nRun tests.\n');
    copilotVsGemini.write('GEMINI.md', '# Gemini\n\nRun tests.\n');
    expect(detectHarness(copilotVsGemini.dir)).toBe('copilot');

    const geminiVsCodex = temp();
    geminiVsCodex.write('GEMINI.md', '# Gemini\n\nRun tests.\n');
    geminiVsCodex.write('.codex/config.toml', 'model = "x"\n');
    expect(detectHarness(geminiVsCodex.dir)).toBe('gemini');

    const opencodeWithClaudeSkills = temp();
    opencodeWithClaudeSkills.write('opencode.json', '{}');
    opencodeWithClaudeSkills.write('.claude/skills/review/SKILL.md', '---\nname: review\ndescription: Review code.\n---\nReview.\n');
    expect(detectHarness(opencodeWithClaudeSkills.dir)).toBe('opencode');
  });

  it('detects the portable AGENTS.md mode from an ancestor inside the project', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/AGENTS.md', '# Repo\n\nUse pnpm for installs.\n');
    home.write('repo/app/AGENTS.md', '# App\n\nRun `pnpm test` before committing.\n');
    const root = path.join(home.dir, 'repo', 'app');
    expect(detectHarness(root)).toBe('agents');

    const result = scanProject({ root, homeDir: home.dir, env: {} });
    expect(result.harness).toBe('agents');
    expect(result.options.harness).toBe('auto');
    expect(result.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['~/repo/AGENTS.md', 'AGENTS.md']);

    const trace = traceProject({ root, homeDir: home.dir, env: {}, file: 'src/index.ts' });
    expect(trace.harness).toBe('agents');
    expect(trace.added).toEqual([]);
    expect(trace.notes[0]).toContain("Excludes the harness's system prompt");
  });

  it('portable AGENTS.md mode ignores override files and files below the working directory', () => {
    const home = temp('ctxscale-home-');
    home.write('repo/.git/HEAD', 'ref: refs/heads/main\n');
    home.write('repo/AGENTS.md', '# Repo\n\nUse pnpm for installs.\n');
    home.write('repo/AGENTS.override.md', '# Override\n\nRun `pnpm test` before committing.\n');
    home.write('repo/sub/AGENTS.md', '# Sub\n\nKeep helpers small.\n');
    const root = path.join(home.dir, 'repo');

    const portable = scanProject({ root, homeDir: home.dir, env: {}, harness: 'agents' });
    expect(portable.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['AGENTS.md']);
    const codex = scanProject({ root, homeDir: home.dir, env: {}, harness: 'codex' });
    expect(codex.files.filter((file) => file.load === 'launch').map((file) => file.path)).toEqual(['AGENTS.override.md']);
  });
});

describe('harness setting through config and CLI', () => {
  it('exposes the catalog of supported harnesses', () => {
    expect(HARNESS_IDS).toEqual(['claude', 'codex', 'opencode', 'cursor', 'gemini', 'copilot', 'agents']);
    expect(HARNESS_SETTINGS).toEqual(['auto', ...HARNESS_IDS]);
    for (const id of HARNESS_IDS) {
      expect(HARNESS_INFO[id].label.length).toBeGreaterThan(0);
      expect(harnessLabel(id)).toBe(HARNESS_INFO[id].label);
    }
    const p = temp();
    for (const id of HARNESS_IDS) expect(harnessLabel(id)).toBe(HARNESS_INFO[id].label);
  });

  it('lets config.harness and --harness override auto-detection', () => {
    const p = temp();
    p.write('CLAUDE.md', '# Claude\n\nRun `pnpm test` before committing.\n');
    p.write('.cursor/rules/style.mdc', '---\nalwaysApply: true\n---\n# Style\n\nUse single quotes.\n');
    p.write('ctxscale.config.json', JSON.stringify({ harness: 'cursor' }));

    const fromConfig = invokeCli(['scan', '.', '--json'], p.dir);
    expect(fromConfig.code).toBe(0);
    const configJson = JSON.parse(fromConfig.stdout);
    expect(configJson.harness).toBe('cursor');
    expect(configJson.options.harness).toBe('cursor');
    expect(configJson.files.map((file: { path: string }) => file.path)).toEqual(['.cursor/rules/style.mdc']);

    const fromFlag = invokeCli(['scan', '.', '--json', '--harness', 'claude'], p.dir);
    const flagJson = JSON.parse(fromFlag.stdout);
    expect(flagJson.harness).toBe('claude');
    expect(flagJson.options.harness).toBe('claude');
    expect(flagJson.files.map((file: { path: string }) => file.path)).toEqual(['CLAUDE.md']);

    const auto = invokeCli(['scan', '.', '--json', '--harness', 'auto'], p.dir);
    expect(JSON.parse(auto.stdout).harness).toBe('claude'); // CLAUDE.md beats .cursor/rules in auto detection
  });

  it('lists harnesses from the CLI and validates --harness / config values', () => {
    const p = temp();
    const list = invokeCli(['harnesses'], p.dir);
    expect(list.code).toBe(0);
    for (const id of HARNESS_IDS) expect(list.stdout).toContain(id);
    for (const info of Object.values(HARNESS_INFO)) expect(list.stdout).toContain(info.label);
    expect(list.stdout).toContain('7 adapters');

    const invalidFlag = invokeCli(['scan', '.', '--harness', 'gemini-cli'], p.dir);
    expect(invalidFlag.code).toBe(2);
    expect(invalidFlag.stderr).toContain('--harness must be one of');
    expect(invalidFlag.stderr).toContain('opencode');

    const initFlag = invokeCli(['init', '--harness', 'codex'], p.dir);
    expect(initFlag.code).toBe(2);
    expect(initFlag.stderr).toContain('not supported by "init"');

    const harnessesExtra = invokeCli(['harnesses', 'extra'], p.dir);
    expect(harnessesExtra.code).toBe(2);
    expect(harnessesExtra.stderr).toContain('harnesses does not take positional arguments');

    p.write('ctxscale.config.json', JSON.stringify({ harness: 'gemini-cli' }));
    const invalidConfig = invokeCli(['scan', '.'], p.dir);
    expect(invalidConfig.code).toBe(2);
    expect(invalidConfig.stderr).toContain('"harness" must be one of');
  });

  it('runs trace for a non-Claude harness and rejects unsupported values', () => {
    const p = temp();
    p.write('opencode.json', JSON.stringify({ instructions: ['docs/extra.md'] }));
    p.write('docs/extra.md', '# Extra\n\nUse named exports.\n');
    p.write('nested/AGENTS.md', '# Nested\n\nKeep handlers small.\n');
    const trace = invokeCli(['trace', 'nested/x.ts', '--harness', 'opencode', '--json'], p.dir);
    expect(trace.code).toBe(0);
    const parsed = JSON.parse(trace.stdout);
    expect(parsed.harness).toBe('opencode');
    expect(parsed.baseTokens).toBeGreaterThan(0);
    expect(parsed.added.map((item: { path: string }) => item.path)).toEqual(['nested/AGENTS.md']);

    const pretty = invokeCli(['trace', 'nested/x.ts', '--harness', 'opencode'], p.dir);
    expect(pretty.code).toBe(0);
    expect(pretty.stdout).toContain('OpenCode');
    expect(pretty.stdout).toContain('trace');
    expect(pretty.stdout).toContain('nested/x.ts');
  });
});
