#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FailOn, HarnessSetting, OutputFormat } from './types.js';
import { CtxscaleError, type OptionFlags } from './config.js';
import { HARNESS_INFO, HARNESS_IDS, HARNESS_SETTINGS, isHarnessSetting } from './harness.js';
import { RULE_CATALOG } from './core/rules.js';
import { initProject } from './init.js';
import { renderGithub, renderMarkdown, renderPretty, renderTracePretty } from './report.js';
import { renderHtmlReport } from './report-html.js';
import { scanProject } from './scanner.js';
import { safeRealpath } from './fsutil.js';
import { traceProject } from './trace.js';
import { TOOL_NAME, VERSION } from './version.js';

export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env: Record<string, string | undefined>;
  cwd: string;
  /** Whether stdout is an interactive terminal. */
  isTTY?: boolean;
  /** Force color on or off; when omitted, isTTY/NO_COLOR decides. */
  color?: boolean;
}

type Command = 'scan' | 'trace' | 'init' | 'rules' | 'harnesses' | 'help';
type SeenKey =
  | 'format'
  | 'html'
  | 'budget'
  | 'window'
  | 'failOn'
  | 'includeUser'
  | 'harness'
  | 'configPath'
  | 'noConfig'
  | 'color'
  | 'root'
  | 'force';

interface ParsedArgs {
  command: Command;
  positionals: string[];
  format?: string;
  html?: string;
  budget?: number;
  window?: number;
  failOn?: FailOn;
  includeUser?: boolean;
  harness?: HarnessSetting;
  configPath?: string;
  noConfig: boolean;
  color?: boolean;
  root?: string;
  force: boolean;
  help: boolean;
  version: boolean;
  seen: Set<SeenKey>;
}

class UsageError extends Error {}

const FAIL_ON_VALUES: readonly FailOn[] = ['error', 'warning', 'none'];
const SCAN_FORMATS: readonly string[] = ['pretty', 'markdown', 'github', 'json'];
const TRACE_FORMATS: readonly string[] = ['pretty', 'json'];

const OPTION_DISPLAY: Record<SeenKey, string> = {
  format: '--format / --json',
  html: '--html',
  budget: '--budget',
  window: '--window',
  failOn: '--fail-on',
  includeUser: '--user',
  harness: '--harness',
  configPath: '--config',
  noConfig: '--no-config',
  color: '--color / --no-color',
  root: '--root',
  force: '--force',
};

const ALLOWED: Record<Exclude<Command, 'help'>, SeenKey[]> = {
  scan: ['format', 'html', 'budget', 'window', 'failOn', 'includeUser', 'harness', 'configPath', 'noConfig', 'color'],
  trace: ['format', 'window', 'includeUser', 'harness', 'configPath', 'noConfig', 'color', 'root'],
  init: ['root', 'force'],
  rules: [],
  harnesses: [],
};

export function helpText(): string {
  return `${TOOL_NAME} ${VERSION} — X-ray what your coding agent loads before it answers.

USAGE
  ctxscale [scan] [path] [options]       Audit launch context and lint instruction files
  ctxscale trace <file> [options]        Show what loads at launch and when the agent touches <file>
  ctxscale init [path] [--force]         Add ctxscale.config.json and a GitHub workflow
  ctxscale rules                         List every built-in check
  ctxscale harnesses                     List supported harness adapters
  ctxscale --help | --version

SCAN OPTIONS
  --format <pretty|markdown|github|json> Output format (default: pretty)
  --json                                 Shorthand for --format json
  --markdown                             Shorthand for --format markdown
  --budget <tokens>                      Always-on token budget; 0 disables (default: 4000)
  --window <tokens>                      Context window size (default: 200000)
  --fail-on <error|warning|none>         When to exit 1 (default: error)
  --harness <auto|claude|codex|opencode|cursor|gemini|copilot|agents>
                                         Adapter to measure (default: auto, detects from project files)
  --user / --no-user                     Include or exclude user scope (global instruction files)
  --html <file>                          Also write a self-contained HTML report
  --config <file>                        Use a specific config file
  --no-config                            Ignore ctxscale.config.json
  --color / --no-color                   Force or disable ANSI color in pretty output

TRACE OPTIONS
  --root <dir>                           Project root (default: current directory)
  --format <pretty|json>                 Output format (default: pretty)
  --harness, --window, --user, --config, --no-config, --color

INIT OPTIONS
  --root <dir>                           Project root (alternative to the positional path)
  --force                                Overwrite existing files

EXAMPLES
  npx ctxscale
  npx ctxscale --harness codex
  npx ctxscale scan . --format markdown --fail-on warning
  npx ctxscale trace src/api/users.ts --harness cursor
  npx ctxscale harnesses
  npx ctxscale init

Exit codes: 0 pass, 1 findings reached --fail-on, 2 usage/config/runtime error.
Adapters: claude (Claude Code), codex (Codex), opencode (OpenCode), cursor (Cursor),
  gemini (Gemini CLI), copilot (GitHub Copilot), agents (portable AGENTS.md).
Estimated tokens use chars ÷ 4, not any provider's tokenizer. Not affiliated with any harness vendor.
`;
}

function parseNonNegativeInt(value: string, option: string): number {
  if (!/^\d+$/.test(value)) throw new UsageError(`${option} expects a non-negative integer, got "${value}".`);
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed)) throw new UsageError(`${option} is too large: "${value}".`);
  return parsed;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const seen = new Set<SeenKey>();
  let command: Command = 'scan';
  let index = 0;
  const first = argv[0];
  if (first === 'scan' || first === 'trace' || first === 'init' || first === 'rules' || first === 'harnesses' || first === 'help') {
    command = first;
    index = 1;
  }

  const parsed: ParsedArgs = {
    command,
    positionals: [],
    noConfig: false,
    force: false,
    help: false,
    version: false,
    seen,
  };

  const takeValue = (name: string, inline: string | undefined, args: string[], at: number): { value: string; next: number } => {
    if (inline !== undefined) {
      if (inline === '') throw new UsageError(`Option --${name} needs a value.`);
      return { value: inline, next: at };
    }
    const value = args[at + 1];
    if (value === undefined) throw new UsageError(`Option --${name} needs a value.`);
    return { value, next: at + 1 };
  };

  for (; index < argv.length; index++) {
    const arg = argv[index] ?? '';
    if (arg === '--') {
      for (let rest = index + 1; rest < argv.length; rest++) parsed.positionals.push(argv[rest] ?? '');
      break;
    }
    if (arg === '-h' || arg === '--help') {
      parsed.help = true;
      continue;
    }
    if (arg === '-v' || arg === '--version') {
      parsed.version = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
      const inline = eq === -1 ? undefined : arg.slice(eq + 1);
      const noInlineValue = (): void => {
        if (inline !== undefined) throw new UsageError(`Option --${name} does not take a value.`);
      };
      switch (name) {
        case 'json': {
          noInlineValue();
          parsed.format = 'json';
          seen.add('format');
          break;
        }
        case 'markdown': {
          noInlineValue();
          parsed.format = 'markdown';
          seen.add('format');
          break;
        }
        case 'format': {
          const taken = takeValue(name, inline, argv, index);
          parsed.format = taken.value;
          index = taken.next;
          seen.add('format');
          break;
        }
        case 'html': {
          const taken = takeValue(name, inline, argv, index);
          parsed.html = taken.value;
          index = taken.next;
          seen.add('html');
          break;
        }
        case 'budget': {
          const taken = takeValue(name, inline, argv, index);
          parsed.budget = parseNonNegativeInt(taken.value, '--budget');
          index = taken.next;
          seen.add('budget');
          break;
        }
        case 'window': {
          const taken = takeValue(name, inline, argv, index);
          parsed.window = parseNonNegativeInt(taken.value, '--window');
          if (parsed.window <= 0) throw new UsageError('--window must be greater than 0.');
          index = taken.next;
          seen.add('window');
          break;
        }
        case 'fail-on': {
          const taken = takeValue(name, inline, argv, index);
          if (!FAIL_ON_VALUES.includes(taken.value as FailOn)) {
            throw new UsageError(`--fail-on must be one of: error, warning, none. Got "${taken.value}".`);
          }
          parsed.failOn = taken.value as FailOn;
          index = taken.next;
          seen.add('failOn');
          break;
        }
        case 'harness': {
          const taken = takeValue(name, inline, argv, index);
          if (!isHarnessSetting(taken.value)) {
            throw new UsageError(`--harness must be one of: ${HARNESS_SETTINGS.join(', ')}. Got "${taken.value}".`);
          }
          parsed.harness = taken.value;
          index = taken.next;
          seen.add('harness');
          break;
        }
        case 'user': {
          noInlineValue();
          parsed.includeUser = true;
          seen.add('includeUser');
          break;
        }
        case 'no-user': {
          noInlineValue();
          parsed.includeUser = false;
          seen.add('includeUser');
          break;
        }
        case 'config': {
          const taken = takeValue(name, inline, argv, index);
          parsed.configPath = taken.value;
          index = taken.next;
          seen.add('configPath');
          break;
        }
        case 'no-config': {
          noInlineValue();
          parsed.noConfig = true;
          seen.add('noConfig');
          break;
        }
        case 'color': {
          noInlineValue();
          parsed.color = true;
          seen.add('color');
          break;
        }
        case 'no-color': {
          noInlineValue();
          parsed.color = false;
          seen.add('color');
          break;
        }
        case 'root': {
          const taken = takeValue(name, inline, argv, index);
          parsed.root = taken.value;
          index = taken.next;
          seen.add('root');
          break;
        }
        case 'force': {
          noInlineValue();
          parsed.force = true;
          seen.add('force');
          break;
        }
        default:
          throw new UsageError(`Unknown option: --${name}`);
      }
      continue;
    }
    if (arg.startsWith('-') && arg !== '-') {
      throw new UsageError(`Unknown option: ${arg}`);
    }
    parsed.positionals.push(arg);
  }

  return parsed;
}

function validateArgs(parsed: ParsedArgs): void {
  if (parsed.help || parsed.version || parsed.command === 'help') return;
  const allowed = ALLOWED[parsed.command];
  for (const key of parsed.seen) {
    if (!allowed.includes(key)) {
      throw new UsageError(`Option ${OPTION_DISPLAY[key]} is not supported by "${parsed.command}".`);
    }
  }
  switch (parsed.command) {
    case 'scan': {
      if (parsed.positionals.length > 1) throw new UsageError(`scan accepts at most one path, got ${parsed.positionals.length}.`);
      const format = parsed.format ?? 'pretty';
      if (!SCAN_FORMATS.includes(format)) throw new UsageError(`--format must be one of: pretty, markdown, github, json. Got "${format}".`);
      break;
    }
    case 'trace': {
      if (parsed.positionals.length !== 1) throw new UsageError('trace needs exactly one file: ctxscale trace <file>');
      const format = parsed.format ?? 'pretty';
      if (!TRACE_FORMATS.includes(format)) throw new UsageError(`trace --format must be pretty or json. Got "${format}".`);
      break;
    }
    case 'init': {
      if (parsed.positionals.length > 1) throw new UsageError('init accepts at most one path.');
      if (parsed.positionals.length === 1 && parsed.root !== undefined) throw new UsageError('Pass the project path either positionally or with --root, not both.');
      break;
    }
    case 'rules': {
      if (parsed.positionals.length > 0) throw new UsageError('rules does not take positional arguments.');
      break;
    }
    case 'harnesses': {
      if (parsed.positionals.length > 0) throw new UsageError('harnesses does not take positional arguments.');
      break;
    }
  }
}

function buildFlags(parsed: ParsedArgs, io: CliIO): OptionFlags {
  return {
    ...(parsed.budget !== undefined ? { budget: parsed.budget } : {}),
    ...(parsed.window !== undefined ? { contextWindow: parsed.window } : {}),
    ...(parsed.includeUser !== undefined ? { includeUser: parsed.includeUser } : {}),
    ...(parsed.failOn !== undefined ? { failOn: parsed.failOn } : {}),
    ...(parsed.harness !== undefined ? { harness: parsed.harness } : {}),
    ...(parsed.configPath !== undefined ? { configPath: path.resolve(io.cwd, parsed.configPath) } : {}),
    noConfig: parsed.noConfig,
  };
}

function resolveColor(parsed: ParsedArgs, io: CliIO): boolean {
  if (parsed.color !== undefined) return parsed.color;
  if (io.color !== undefined) return io.color;
  return Boolean(io.isTTY) && io.env.NO_COLOR === undefined && io.env.TERM !== 'dumb';
}

function renderRules(): string {
  const out: string[] = [];
  out.push('');
  out.push(`  ctxscale rules  ·  ${RULE_CATALOG.length} built-in checks`);
  out.push('');
  for (const rule of RULE_CATALOG) {
    out.push(`  ${rule.id}  [${rule.severity}]`);
    out.push(`    ${rule.title}. ${rule.description}`);
    out.push(`    fix: ${rule.hint}`);
    out.push('');
  }
  return out.join('\n');
}

function renderHarnesses(): string {
  const out: string[] = [];
  out.push('');
  out.push(`  ctxscale harnesses  ·  ${HARNESS_IDS.length} adapters`);
  out.push('');
  out.push('  auto        Detect from project files (default)');
  for (const id of HARNESS_IDS) {
    const info = HARNESS_INFO[id];
    out.push(`  ${id.padEnd(10)}  ${info.label}: ${info.summary}`);
  }
  out.push('');
  out.push('  Use --harness <id> or "harness" in ctxscale.config.json. Every adapter runs locally.');
  out.push('');
  return out.join('\n');
}

export function runCli(argv: string[], io: CliIO): number {
  try {
    const parsed = parseArgs(argv);
    if (parsed.help || parsed.command === 'help') {
      io.stdout(helpText());
      return 0;
    }
    if (parsed.version) {
      io.stdout(`${VERSION}\n`);
      return 0;
    }
    validateArgs(parsed);

    if (parsed.command === 'rules') {
      io.stdout(renderRules());
      return 0;
    }

    if (parsed.command === 'harnesses') {
      io.stdout(renderHarnesses());
      return 0;
    }

    if (parsed.command === 'init') {
      const rootArg = parsed.positionals[0] ?? parsed.root ?? '.';
      const result = initProject({ root: path.resolve(io.cwd, rootArg), force: parsed.force });
      for (const file of result.created) io.stdout(`Created ${file}\n`);
      for (const file of result.skipped) io.stdout(`Skipped ${file} (already exists; use --force to overwrite)\n`);
      if (result.created.length === 0 && result.skipped.length === 0) io.stdout('Nothing to do.\n');
      else if (result.created.length > 0) io.stdout('\nNext: run "npx ctxscale scan ." locally, then commit the files.\n');
      return 0;
    }

    const mergedEnv: NodeJS.ProcessEnv = { ...process.env, ...io.env };

    if (parsed.command === 'trace') {
      const root = parsed.root ? path.resolve(io.cwd, parsed.root) : io.cwd;
      const flags = buildFlags(parsed, io);
      const file = parsed.positionals[0] ?? '';
      const result = traceProject({ root, file, env: mergedEnv, ...flags });
      const format = parsed.format ?? 'pretty';
      if (format === 'json') io.stdout(`${JSON.stringify(result, null, 2)}\n`);
      else io.stdout(renderTracePretty(result, { color: resolveColor(parsed, io) }));
      return 0;
    }

    // scan
    const root = path.resolve(io.cwd, parsed.positionals[0] ?? '.');
    const flags = buildFlags(parsed, io);
    const result = scanProject({ root, env: mergedEnv, ...flags });
    const format = (parsed.format ?? 'pretty') as OutputFormat;
    const color = resolveColor(parsed, io);

    if (format === 'json') io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    else if (format === 'markdown') io.stdout(renderMarkdown(result));
    else if (format === 'github') io.stdout(renderGithub(result));
    else io.stdout(renderPretty(result, { color }));

    if (parsed.html) {
      const htmlAbs = path.resolve(io.cwd, parsed.html);
      try {
        fs.mkdirSync(path.dirname(htmlAbs), { recursive: true });
        fs.writeFileSync(htmlAbs, renderHtmlReport(result), 'utf8');
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new CtxscaleError(`Could not write HTML report to ${htmlAbs}: ${reason}`);
      }
      if (format === 'pretty') io.stdout(`\nHTML report written to ${path.relative(io.cwd, htmlAbs) || htmlAbs}\n`);
    }

    return result.status === 'fail' ? 1 : 0;
  } catch (error) {
    if (error instanceof UsageError) {
      io.stderr(`ctxscale: ${error.message}\nRun "ctxscale --help" for usage.\n`);
    } else if (error instanceof CtxscaleError) {
      io.stderr(`ctxscale: ${error.message}\n`);
    } else {
      const reason = error instanceof Error ? error.stack ?? error.message : String(error);
      io.stderr(`ctxscale: unexpected error: ${reason}\n`);
    }
    return 2;
  }
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return safeRealpath(entry) === safeRealpath(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  const code = runCli(process.argv.slice(2), {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    env: process.env,
    cwd: process.cwd(),
    isTTY: process.stdout.isTTY === true,
  });
  process.exitCode = code;
}
