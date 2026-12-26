import path from 'node:path';
import type { Scope } from '../types.js';
import { chainFromProjectRoot, findProjectRoot, harnessHint } from '../harness.js';
import { isFile, isOutsideRoot } from '../fsutil.js';
import {
  addFinding,
  addInstruction,
  addNote,
  dirPattern,
  nestedNamedFiles,
  parseJsonc,
  readText,
  resolveEnvPath,
  resolveFileGlob,
  showPath,
  type HarnessContext,
} from './loader.js';

interface InstructionEntry {
  value: string;
  source: string;
}

function flagEnabled(value: string | undefined): boolean {
  return value === '1' || value === 'true';
}

function globalConfigDir(ctx: HarnessContext): string {
  const xdg = resolveEnvPath(ctx.env.XDG_CONFIG_HOME, ctx.root, ctx.homeDir);
  return xdg ? path.join(xdg, 'opencode') : path.join(ctx.homeDir, '.config', 'opencode');
}

/** Directories from the workspace up toward home (inside home) or to the project root (outside home). */
export function openCodeWorkspaceDirs(ctx: HarnessContext): string[] {
  const root = path.resolve(ctx.root);
  const home = path.resolve(ctx.homeDir);
  const dirs = [root];
  if (root === home) return dirs;

  const relToHome = path.relative(home, root);
  const insideHome = relToHome !== '' && !relToHome.startsWith('..') && !path.isAbsolute(relToHome);
  if (insideHome) {
    let current = root;
    for (;;) {
      const parent = path.dirname(current);
      if (parent === current || parent === home) break;
      dirs.push(parent);
      current = parent;
    }
    return dirs;
  }

  const projectRoot = findProjectRoot(root);
  let current = root;
  while (current !== projectRoot) {
    const parent = path.dirname(current);
    if (parent === current) break;
    dirs.push(parent);
    current = parent;
  }
  return dirs;
}

function configFileIn(dir: string): string | null {
  const jsonc = path.join(dir, 'opencode.jsonc');
  const json = path.join(dir, 'opencode.json');
  if (isFile(jsonc)) return jsonc;
  if (isFile(json)) return json;
  return null;
}

function readConfigInstructions(ctx: HarnessContext, configPath: string, entries: InstructionEntry[]): void {
  const shown = showPath(ctx, configPath);
  let raw: string;
  try {
    raw = readText(configPath);
  } catch {
    addFinding(ctx, {
      ruleId: 'harness/invalid-config',
      severity: 'warning',
      message: `${shown} could not be read; its instructions are ignored.`,
      file: shown,
      line: 1,
    });
    return;
  }
  let parsed: unknown;
  try {
    parsed = parseJsonc(raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    addFinding(ctx, {
      ruleId: 'harness/invalid-config',
      severity: 'warning',
      message: `${shown} could not be parsed as JSON/JSONC (${reason}); its instructions are ignored.`,
      file: shown,
      line: 1,
      hint: 'Fix the JSONC syntax and run ctxscale again.',
    });
    return;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
  const record = parsed as Record<string, unknown>;
  if (!('instructions' in record)) return;
  const list = record.instructions;
  if (!Array.isArray(list)) {
    addFinding(ctx, {
      ruleId: 'harness/invalid-config',
      severity: 'warning',
      message: `${shown}: "instructions" must be an array of paths, globs or URLs.`,
      file: shown,
      line: 1,
      hint: 'Change "instructions" to an array such as ["CONTRIBUTING.md", "docs/guidelines/*.md"].',
    });
    return;
  }
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const value = item.trim();
    if (value.length > 0) entries.push({ value, source: configPath });
  }
}

function resolveConfiguredEntry(ctx: HarnessContext, entry: string, searchDirs: string[]): string[] {
  if (/^https?:\/\//i.test(entry)) return [];
  if (entry === '~' || entry.startsWith('~/') || entry.startsWith('~\\')) {
    const target = entry === '~' ? ctx.homeDir : path.join(ctx.homeDir, entry.slice(2));
    return resolveFileGlob(target);
  }
  if (path.isAbsolute(entry)) return resolveFileGlob(entry);
  const matches: string[] = [];
  for (const dir of searchDirs) matches.push(...resolveFileGlob(path.join(dir, entry)));
  return matches;
}

export function buildOpenCode(ctx: HarnessContext): void {
  const root = path.resolve(ctx.root);
  const globalDir = globalConfigDir(ctx);
  const projectConfigDisabled = flagEnabled(ctx.env.OPENCODE_DISABLE_PROJECT_CONFIG);
  const claudeDisabled =
    flagEnabled(ctx.env.OPENCODE_DISABLE_CLAUDE_CODE_PROMPT) || flagEnabled(ctx.env.OPENCODE_DISABLE_CLAUDE_CODE);

  const entries: InstructionEntry[] = [];

  // Config discovery, lowest to highest precedence:
  // global -> direct project configs farthest to closest -> .opencode configs farthest to closest.
  const projectRoot = findProjectRoot(root);
  const configDirs: string[] = [];
  {
    let current = projectRoot;
    // collect projectRoot..root in order root -> projectRoot then reverse
    const down: string[] = [];
    const seen = new Set<string>();
    let cursor = root;
    for (;;) {
      if (!seen.has(cursor)) {
        seen.add(cursor);
        down.push(cursor);
      }
      if (cursor === projectRoot) break;
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
    configDirs.push(...down.reverse());
  }

  if (ctx.includeUser) {
    const globalConfig = configFileIn(globalDir);
    if (globalConfig) readConfigInstructions(ctx, globalConfig, entries);
  }
  if (!projectConfigDisabled) {
    for (const dir of configDirs) {
      const direct = configFileIn(dir);
      if (direct) readConfigInstructions(ctx, direct, entries);
    }
    for (const dir of configDirs) {
      const nested = configFileIn(path.join(dir, '.opencode'));
      if (nested) readConfigInstructions(ctx, nested, entries);
    }
  }

  const loadedLaunchAbs = new Set<string>();
  const load = (absPath: string, scope: Scope, kind: 'memory' | 'rule' = 'memory'): void => {
    if (loadedLaunchAbs.has(absPath)) return;
    addInstruction(ctx, { absPath, scope, kind, launch: true });
    loadedLaunchAbs.add(absPath);
  };

  // Global scope: AGENTS.md, or ~/.claude/CLAUDE.md when no global AGENTS.md exists.
  if (ctx.includeUser) {
    const globalAgents = path.join(globalDir, 'AGENTS.md');
    const globalClaude = path.join(ctx.homeDir, '.claude', 'CLAUDE.md');
    if (isFile(globalAgents)) {
      load(globalAgents, 'user');
      if (!claudeDisabled && isFile(globalClaude)) {
        addFinding(ctx, {
          ruleId: 'harness/shadowed-file',
          severity: 'info',
          message: '~/.claude/CLAUDE.md is not read by OpenCode because a global AGENTS.md exists.',
          file: showPath(ctx, globalClaude),
          line: 1,
          hint: 'Keep the global file you want OpenCode to read.',
        });
      }
    } else if (!claudeDisabled && isFile(globalClaude)) {
      load(globalClaude, 'user');
    }
  }

  const workspaceDirs = projectConfigDisabled ? [] : openCodeWorkspaceDirs(ctx);

  // Project scope: each directory in workspace-to-root order; AGENTS.md wins over CLAUDE.md.
  for (const dir of workspaceDirs) {
    const agents = path.join(dir, 'AGENTS.md');
    const claude = path.join(dir, 'CLAUDE.md');
    if (isFile(agents)) {
      load(agents, 'project');
      if (!claudeDisabled && isFile(claude)) {
        addFinding(ctx, {
          ruleId: 'harness/shadowed-file',
          severity: 'info',
          message: `${showPath(ctx, claude)} is not read by OpenCode because AGENTS.md exists in the same directory.`,
          file: showPath(ctx, claude),
          line: 1,
          hint: "OpenCode reads a directory's CLAUDE.md only when that directory has no AGENTS.md.",
        });
      }
    } else if (!claudeDisabled && isFile(claude)) {
      load(claude, 'project');
    }
  }

  // Configured "instructions" entries load after AGENTS.md / CLAUDE.md files, in config order.
  const searchDirs = projectConfigDisabled
    ? [globalDir]
    : chainFromProjectRoot(root).slice().reverse();
  for (const entry of entries) {
    const shownConfig = showPath(ctx, entry.source);
    if (/^https?:\/\//i.test(entry.value)) {
      addFinding(ctx, {
        ruleId: 'harness/not-counted',
        severity: 'info',
        message: `Remote instruction URL "${entry.value}" is not fetched or counted by ctxscale, which is local-only.`,
        file: shownConfig,
        line: 1,
        hint: 'Fetch the content into a local file if it must be measured.',
      });
      continue;
    }
    const matches = resolveConfiguredEntry(ctx, entry.value, searchDirs);
    if (matches.length === 0) {
      addFinding(ctx, {
        ruleId: 'harness/not-counted',
        severity: 'info',
        message: `Configured instruction "${entry.value}" matched no files; OpenCode skips missing entries, so it is not counted.`,
        file: shownConfig,
        line: 1,
        hint: 'Check the path or glob relative to the workspace, or make it absolute / ~/-prefixed.',
      });
      continue;
    }
    for (const abs of matches) {
      if (!isFile(abs)) continue;
      load(abs, isOutsideRoot(abs, root) ? 'user' : 'project');
    }
  }

  // Nested AGENTS.md below the workspace load later, when the agent reads files in those directories.
  if (!projectConfigDisabled) {
    for (const abs of nestedNamedFiles(root, ['AGENTS.md'])) {
      if (loadedLaunchAbs.has(abs)) continue;
      addInstruction(ctx, {
        absPath: abs,
        scope: 'rule',
        kind: 'memory',
        launch: false,
        paths: [dirPattern(root, path.dirname(abs))],
      });
    }
  }

  if (ctx.rootFiles.length === 0) {
    addFinding(ctx, {
      ruleId: 'memory/no-instructions',
      severity: 'info',
      message: 'No OpenCode instruction files were found at launch scope.',
      hint: harnessHint('memory/no-instructions', 'opencode'),
    });
  }

  addNote(ctx, 'OpenCode combines AGENTS.md files from the workspace toward your home directory (or project root outside home); nested AGENTS.md files load on demand.');
}
