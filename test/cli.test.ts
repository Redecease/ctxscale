import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { RULE_CATALOG, RULE_IDS } from '../src/core/rules.js';
import { VERSION } from '../src/version.js';
import { invokeCli, makeTempDir, type TempProject } from './helpers.js';

const temps: TempProject[] = [];
function project(prefix?: string): TempProject {
  const temp = makeTempDir(prefix);
  temps.push(temp);
  return temp;
}
afterEach(() => {
  while (temps.length > 0) temps.pop()?.cleanup();
});

const SECRET = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
const DUPLICATE_LINE = 'Always run the full test suite with `pnpm test` before opening a pull request.';

function writeSecretProject(p: TempProject): void {
  p.write('CLAUDE.md', `# Rules\n\napi_key=${SECRET}\n`);
}

describe('CLI: help, version, and rules', () => {
  it('prints help, version, and the complete rule catalog', () => {
    const p = project();
    const help = invokeCli(['--help'], p.dir);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain('USAGE');
    expect(help.stdout).toContain('ctxscale trace <file>');
    expect(help.stdout).toContain('--fail-on');
    expect(help.stdout).toContain('Exit codes');

    const shortHelp = invokeCli(['-h'], p.dir);
    expect(shortHelp.code).toBe(0);
    expect(shortHelp.stdout).toContain('USAGE');

    const version = invokeCli(['--version'], p.dir);
    expect(version.code).toBe(0);
    expect(version.stdout.trim()).toBe(VERSION);

    const rules = invokeCli(['rules'], p.dir);
    expect(rules.code).toBe(0);
    expect(rules.stdout).toContain(`${RULE_CATALOG.length} built-in checks`);
    for (const id of RULE_IDS) expect(rules.stdout).toContain(id);
  });
});

describe('CLI: scan formats and exit codes', () => {
  it('fails by default on errors, emits GitHub annotations and markdown', () => {
    const p = project();
    writeSecretProject(p);
    const pretty = invokeCli(['scan', '.'], p.dir);
    expect(pretty.code).toBe(1);
    expect(pretty.stderr).toBe('');
    expect(pretty.stdout).toContain('FAIL');
    expect(pretty.stdout).toContain('secret/exposed');
    expect(pretty.stdout).toContain('CLAUDE.md:3:9');
    expect(pretty.stdout).not.toContain('\x1b[');

    const github = invokeCli(['scan', '.', '--format', 'github'], p.dir);
    expect(github.code).toBe(1);
    expect(github.stdout).toMatch(/^::notice title=ctxscale::FAIL /);
    expect(github.stdout).toContain('::error file=CLAUDE.md,line=3,col=9,title=secret/exposed::Possible Anthropic API key');

    const markdown = invokeCli(['scan', '.', '--markdown'], p.dir);
    expect(markdown.code).toBe(1);
    expect(markdown.stdout).toContain('# ctxscale report: FAIL');
    expect(markdown.stdout).toContain('| error | `secret/exposed` | `CLAUDE.md:3:9` |');
  });

  it('emits pure JSON and honors --fail-on none', () => {
    const p = project();
    writeSecretProject(p);
    const json = invokeCli(['scan', '.', '--json'], p.dir);
    expect(json.code).toBe(1);
    const parsed = JSON.parse(json.stdout);
    expect(parsed.tool).toBe('ctxscale');
    expect(parsed.status).toBe('fail');
    expect(parsed.counts.error).toBeGreaterThanOrEqual(1);
    expect(parsed.options.failOn).toBe('error');

    const ignored = invokeCli(['scan', '.', '--json', '--fail-on', 'none'], p.dir);
    expect(ignored.code).toBe(0);
    expect(JSON.parse(ignored.stdout).status).toBe('pass');
    expect(JSON.parse(ignored.stdout).counts.error).toBeGreaterThanOrEqual(1);
  });

  it('implements fail-on thresholds for warnings', () => {
    const p = project();
    p.write('CLAUDE.md', `# Rules\n\n${DUPLICATE_LINE}\n${DUPLICATE_LINE}\n`);
    const pass = invokeCli(['scan', '.', '--format', 'json'], p.dir);
    expect(pass.code).toBe(0);
    const passJson = JSON.parse(pass.stdout);
    expect(passJson.counts).toMatchObject({ error: 0, warning: 1 });
    expect(passJson.status).toBe('pass');

    const fail = invokeCli(['scan', '.', '--format', 'json', '--fail-on', 'warning'], p.dir);
    expect(fail.code).toBe(1);
    expect(JSON.parse(fail.stdout).status).toBe('fail');
  });

  it('supports path positionals, equals-form options, budgets, windows, and color flags', () => {
    const parent = project();
    parent.write('app/CLAUDE.md', '# App\n\nRun `pnpm test` before committing.\n');
    const result = invokeCli(['scan', 'app', '--json', '--budget=250', '--window=100000'], parent.dir);
    expect(result.code).toBe(0);
    const json = JSON.parse(result.stdout);
    expect(json.options.budget).toBe(250);
    expect(json.options.budgetSource).toBe('flag');
    expect(json.options.contextWindow).toBe(100000);
    expect(json.root).toBe(path.join(parent.dir, 'app'));

    const color = invokeCli(['scan', 'app', '--color'], parent.dir);
    expect(color.code).toBe(0);
    expect(color.stdout).toContain('\x1b[');
    const noColor = invokeCli(['scan', 'app', '--color', '--no-color'], parent.dir);
    expect(noColor.stdout).not.toContain('\x1b[');
  });

  it('writes an HTML report alongside pretty and JSON output without corrupting JSON', () => {
    const p = project();
    writeSecretProject(p);
    const pretty = invokeCli(['scan', '.', '--html', 'reports/ctxscale.html'], p.dir);
    expect(pretty.code).toBe(1);
    expect(pretty.stdout).toContain('HTML report written to');
    const htmlPath = path.join(p.dir, 'reports', 'ctxscale.html');
    expect(fs.existsSync(htmlPath)).toBe(true);
    const html = fs.readFileSync(htmlPath, 'utf8');
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('secret/exposed');
    expect(html).toContain('FAIL');

    const json = invokeCli(['scan', '.', '--json', '--html', 'reports/second.html'], p.dir);
    expect(json.code).toBe(1);
    expect(() => JSON.parse(json.stdout)).not.toThrow();
    expect(json.stdout).not.toContain('HTML report written');
    expect(fs.existsSync(path.join(p.dir, 'reports', 'second.html'))).toBe(true);
  });
});

describe('CLI: config integration', () => {
  it('loads ctxscale.config.json, allows flag overrides, and supports --no-config and --config', () => {
    const p = project();
    writeSecretProject(p);
    p.write(
      'ctxscale.config.json',
      JSON.stringify({ budget: 5000, failOn: 'warning', rules: { 'secret/exposed': 'warning' } }),
    );

    const fromConfig = invokeCli(['scan', '.', '--json'], p.dir);
    expect(fromConfig.code).toBe(1); // warning hits failOn: warning
    const configJson = JSON.parse(fromConfig.stdout);
    expect(configJson.counts).toMatchObject({ error: 0, warning: 1 });
    expect(configJson.options.budget).toBe(5000);
    expect(configJson.options.budgetSource).toBe('config');

    const overridden = invokeCli(['scan', '.', '--json', '--budget', '6000', '--fail-on', 'error'], p.dir);
    expect(overridden.code).toBe(0);
    const overriddenJson = JSON.parse(overridden.stdout);
    expect(overriddenJson.options.budget).toBe(6000);
    expect(overriddenJson.options.budgetSource).toBe('flag');
    expect(overriddenJson.status).toBe('pass');

    const ignored = invokeCli(['scan', '.', '--json', '--no-config'], p.dir);
    expect(ignored.code).toBe(1);
    const ignoredJson = JSON.parse(ignored.stdout);
    expect(ignoredJson.counts.error).toBe(1);
    expect(ignoredJson.options.budget).toBe(4000);

    p.write('other.json', JSON.stringify({ budget: 1234, rules: { 'secret/exposed': 'off' } }));
    const custom = invokeCli(['scan', '.', '--json', '--config', 'other.json'], p.dir);
    expect(custom.code).toBe(0);
    const customJson = JSON.parse(custom.stdout);
    expect(customJson.options.budget).toBe(1234);
    expect(customJson.counts.error).toBe(0);
    expect(customJson.findings).toEqual([]);

    const missing = invokeCli(['scan', '.', '--config', 'nope.json'], p.dir);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('Config file not found');
  });

  it('reports broken config files as usage errors', () => {
    const p = project();
    p.write('CLAUDE.md', '# Rules\n');
    p.write('ctxscale.config.json', '{ "budget": ');
    const broken = invokeCli(['scan', '.'], p.dir);
    expect(broken.code).toBe(2);
    expect(broken.stderr).toContain('Could not parse');

    p.write('ctxscale.config.json', JSON.stringify({ budgt: 5 }));
    const unknown = invokeCli(['scan', '.'], p.dir);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain('unknown option "budgt"');
  });

  it('includes user scope from config includeUser and lets --no-user override it', () => {
    const home = project('ctxscale-cli-home-');
    home.write('.claude/CLAUDE.md', '# Personal\n\nPersonal preference text.\n');
    home.write('project/CLAUDE.md', '# Project\n\nProject rules text.\n');
    home.write('project/ctxscale.config.json', JSON.stringify({ includeUser: true }));
    const root = path.join(home.dir, 'project');
    const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
    process.env.HOME = home.dir;
    process.env.USERPROFILE = home.dir;
    delete process.env.CLAUDE_CONFIG_DIR;
    try {
      const included = invokeCli(['scan', '.', '--json'], root);
      expect(included.code).toBe(0);
      const includedJson = JSON.parse(included.stdout);
      expect(includedJson.options.includeUser).toBe(true);
      expect(includedJson.files.some((file: { scope: string }) => file.scope === 'user')).toBe(true);

      const excluded = invokeCli(['scan', '.', '--json', '--no-user'], root);
      expect(excluded.code).toBe(0);
      const excludedJson = JSON.parse(excluded.stdout);
      expect(excludedJson.options.includeUser).toBe(false);
      expect(excludedJson.files.every((file: { scope: string }) => file.scope !== 'user')).toBe(true);
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});

describe('CLI: trace and init', () => {
  function buildTraceProject(): TempProject {
    const p = project();
    p.write('CLAUDE.md', '# Rules\n\nRun `pnpm test` before committing.\n');
    p.write('src/api/users.ts', 'export const users = [];\n');
    p.write('src/api/users.test.ts', 'test("users", () => {});\n');
    p.write('.claude/rules/api.md', '---\npaths:\n  - "src/api/**/*.ts"\n---\n# API rules\n\nValidate every request body before it reaches a handler.\n');
    p.write('.claude/skills/review/SKILL.md', '---\nname: review\ndescription: Review a change for bugs.\n---\n# Review\n\nRead the diff.\n');
    return p;
  }

  it('traces launch load plus matching path-scoped rules in pretty and JSON formats', () => {
    const p = buildTraceProject();
    const json = invokeCli(['trace', 'src/api/users.ts', '--format', 'json'], p.dir);
    expect(json.code).toBe(0);
    const trace = JSON.parse(json.stdout);
    expect(trace.tool).toBe('ctxscale');
    expect(trace.file).toBe('src/api/users.ts');
    expect(trace.added).toHaveLength(1);
    expect(trace.added[0].path).toBe('.claude/rules/api.md');
    expect(trace.added[0].patterns).toEqual(['src/api/**/*.ts']);
    expect(trace.totalTokens).toBe(trace.baseTokens + trace.addedTokens);
    expect(trace.baseFiles.some((file: { path: string }) => file.path.startsWith('Asset listing'))).toBe(true);

    const pretty = invokeCli(['trace', 'src/api/users.ts'], p.dir);
    expect(pretty.code).toBe(0);
    expect(pretty.stdout).toContain('trace');
    expect(pretty.stdout).toContain('src/api/users.ts');
    expect(pretty.stdout).toContain('.claude/rules/api.md');
    expect(pretty.stdout).toContain('MATCHED RULES');
    expect(pretty.stdout).toContain("Excludes Claude Code's system prompt");

    const none = invokeCli(['trace', 'docs/readme.md', '--json'], p.dir);
    expect(JSON.parse(none.stdout).added).toEqual([]);

    const fromParent = invokeCli(['trace', 'src/api/users.test.ts', '--json', '--root', p.dir], path.dirname(p.dir));
    expect(fromParent.code).toBe(0);
    expect(JSON.parse(fromParent.stdout).added[0].path).toBe('.claude/rules/api.md');
  });

  it('initializes config and workflow, skips existing files, and overwrites with --force', () => {
    const p = project();
    p.write('CLAUDE.md', '# Project\n\nRun `pnpm test` before committing.\n');
    const first = invokeCli(['init'], p.dir);
    expect(first.code).toBe(0);
    expect(first.stdout).toContain('Created ctxscale.config.json');
    expect(first.stdout).toContain('Created .github/workflows/ctxscale.yml');
    const config = JSON.parse(p.read('ctxscale.config.json'));
    expect(config).toEqual({ budget: 4000, contextWindow: 200000, failOn: 'error', harness: 'auto', rules: {} });
    const workflow = p.read('.github/workflows/ctxscale.yml');
    expect(workflow).toContain('npx --yes ctxscale@latest scan . --format github --fail-on error');
    expect(workflow).toContain('pull_request');

    p.write('ctxscale.config.json', JSON.stringify({ budget: 7777 }));
    const second = invokeCli(['init'], p.dir);
    expect(second.code).toBe(0);
    expect(second.stdout).toContain('Skipped ctxscale.config.json');
    expect(JSON.parse(p.read('ctxscale.config.json')).budget).toBe(7777);

    const forced = invokeCli(['init', '--force'], p.dir);
    expect(forced.code).toBe(0);
    expect(JSON.parse(p.read('ctxscale.config.json')).budget).toBe(4000);

    const scanned = invokeCli(['scan', '.', '--json'], p.dir);
    expect(scanned.code).toBe(0);
    expect(JSON.parse(scanned.stdout).options.budgetSource).toBe('config');
  });

  it('supports init with --root and rejects conflicting arguments', () => {
    const p = project();
    const viaRoot = invokeCli(['init', '--root', p.dir], path.dirname(p.dir));
    expect(viaRoot.code).toBe(0);
    expect(p.exists('ctxscale.config.json')).toBe(true);
    const both = invokeCli(['init', p.dir, '--root', p.dir], path.dirname(p.dir));
    expect(both.code).toBe(2);
    expect(both.stderr).toContain('not both');
    const missing = invokeCli(['init', path.join(p.dir, 'does-not-exist')], p.dir);
    expect(missing.code).toBe(2);
    expect(missing.stderr).toContain('not a directory');
  });
});

describe('CLI: argument validation', () => {
  const cases: [string, string[], RegExp][] = [
    ['unknown option', ['scan', '--wat'], /Unknown option: --wat/],
    ['unknown short option', ['-x'], /Unknown option: -x/],
    ['bad format', ['scan', '--format', 'xml'], /--format must be one of/],
    ['bad trace format', ['trace', 'a.ts', '--format', 'markdown'], /trace --format must be pretty or json/],
    ['negative budget', ['scan', '--budget', '-1'], /--budget expects a non-negative integer/],
    ['fractional budget', ['scan', '--budget=1.5'], /--budget expects a non-negative integer/],
    ['zero window', ['scan', '--window', '0'], /--window must be greater than 0/],
    ['bad fail-on', ['scan', '--fail-on', 'sometimes'], /--fail-on must be one of/],
    ['missing value', ['scan', '--format'], /Option --format needs a value/],
    ['value for boolean', ['scan', '--user=true'], /does not take a value/],
    ['two scan paths', ['scan', 'a', 'b'], /at most one path/],
    ['trace without file', ['trace'], /trace needs exactly one file/],
    ['trace two files', ['trace', 'a', 'b'], /trace needs exactly one file/],
    ['rules positional', ['rules', 'extra'], /does not take positional/],
    ['init unsupported option', ['init', '--budget', '5'], /not supported by "init"/],
    ['trace unsupported option', ['trace', 'a.ts', '--html', 'x.html'], /not supported by "trace"/],
    ['scan unsupported option', ['scan', '--root', '.'], /not supported by "scan"/],
    ['scan unsupported force', ['scan', '--force'], /not supported by "scan"/],
    ['missing directory', ['scan', 'no-such-dir'], /not a directory/],
  ];

  it.each(cases)('rejects %s', (_name, args, pattern) => {
    const p = project();
    const result = invokeCli(args, p.dir);
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(pattern);
    expect(result.stderr).toContain('ctxscale:');
  });

  it('treats a trailing -- as positional arguments and supports paths with spaces', () => {
    const p = project();
    p.write('my project/CLAUDE.md', '# Rules\n\nRun `pnpm test` before committing.\n');
    const result = invokeCli(['scan', '--json', '--', 'my project'], p.dir);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout).root).toBe(path.join(p.dir, 'my project'));
  });

  it('scans the current directory when no command or path is given', () => {
    const p = project();
    p.write('CLAUDE.md', '# Rules\n\nRun `pnpm test` before committing.\n');
    const result = invokeCli(['--json'], p.dir);
    expect(result.code).toBe(0);
    const json = JSON.parse(result.stdout);
    expect(json.root).toBe(p.dir);
    expect(json.files).toHaveLength(1);
  });
});
