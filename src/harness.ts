import fs from 'node:fs';
import path from 'node:path';
import type { HarnessId, HarnessSetting } from './types.js';

export const HARNESS_IDS: readonly HarnessId[] = ['claude', 'codex', 'opencode', 'cursor', 'gemini', 'copilot', 'agents'];
export const HARNESS_SETTINGS: readonly HarnessSetting[] = ['auto', ...HARNESS_IDS];

export interface HarnessInfo {
  id: HarnessId;
  label: string;
  summary: string;
}

export const HARNESS_INFO: Record<HarnessId, HarnessInfo> = {
  claude: {
    id: 'claude',
    label: 'Claude Code',
    summary: 'CLAUDE.md hierarchy, AGENTS.md fallback, .claude/rules, @imports, and skill/command/agent listings.',
  },
  codex: {
    id: 'codex',
    label: 'Codex',
    summary: 'Global and project AGENTS.override.md / AGENTS.md chain with fallback filenames and the byte limit.',
  },
  opencode: {
    id: 'opencode',
    label: 'OpenCode',
    summary: 'Global and workspace AGENTS.md with CLAUDE.md fallback, opencode.json(c) instructions, and nested AGENTS.md.',
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor',
    summary: 'Always-applied and glob-scoped .cursor/rules/*.mdc, legacy .cursorrules, and AGENTS.md files.',
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini CLI',
    summary: 'GEMINI.md hierarchy, @imports up to five hops, and nested GEMINI.md files loaded on touch.',
  },
  copilot: {
    id: 'copilot',
    label: 'GitHub Copilot',
    summary: '.github/copilot-instructions.md, path-specific .instructions.md, and repository agent instructions.',
  },
  agents: {
    id: 'agents',
    label: 'AGENTS.md',
    summary: 'Portable baseline for harnesses that read AGENTS.md from the project root to the working directory.',
  },
};

export function isHarnessId(value: string): value is HarnessId {
  return (HARNESS_IDS as readonly string[]).includes(value);
}

export function isHarnessSetting(value: string): value is HarnessSetting {
  return (HARNESS_SETTINGS as readonly string[]).includes(value);
}

export function harnessLabel(id: HarnessId): string {
  return HARNESS_INFO[id].label;
}

function exists(absPath: string): boolean {
  try {
    return fs.existsSync(absPath);
  } catch {
    return false;
  }
}

function isDir(absPath: string): boolean {
  try {
    return fs.statSync(absPath).isDirectory();
  } catch {
    return false;
  }
}

/** Directory containing .git, walking up from startDir, or startDir itself when none exists. */
export function findProjectRoot(startDir: string): string {
  let current = path.resolve(startDir);
  for (;;) {
    if (exists(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(startDir);
    current = parent;
  }
}

/** Directories from projectRoot down to root, inclusive. */
export function chainFromProjectRoot(root: string): string[] {
  const target = path.resolve(root);
  const projectRoot = findProjectRoot(target);
  const dirs: string[] = [];
  let current = target;
  for (;;) {
    dirs.push(current);
    if (current === projectRoot) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return dirs.reverse();
}

export function hasAgentsInChain(root: string): boolean {
  return chainFromProjectRoot(root).some((dir) => exists(path.join(dir, 'AGENTS.md')));
}

/** Pick the harness adapter from project markers. Explicit CLI/config choices bypass this. */
export function detectHarness(root: string): HarnessId {
  const r = path.resolve(root);
  const p = (...parts: string[]) => path.join(r, ...parts);

  const hasClaude =
    exists(p('CLAUDE.md')) ||
    exists(p('.claude', 'CLAUDE.md')) ||
    exists(p('CLAUDE.local.md')) ||
    exists(p('.claude', 'AGENTS.md')) ||
    isDir(p('.claude', 'rules')) ||
    exists(p('.claude', 'settings.json')) ||
    exists(p('.claude', 'settings.local.json')) ||
    isDir(p('.claude-plugin'));
  if (hasClaude) return 'claude';

  const hasOpenCode = exists(p('opencode.json')) || exists(p('opencode.jsonc')) || isDir(p('.opencode'));
  if (hasOpenCode) return 'opencode';

  const hasCursor = isDir(p('.cursor', 'rules')) || exists(p('.cursorrules')) || isDir(p('.cursor'));
  if (hasCursor) return 'cursor';

  const hasCopilot = exists(p('.github', 'copilot-instructions.md')) || isDir(p('.github', 'instructions'));
  if (hasCopilot) return 'copilot';

  const hasGemini = exists(p('GEMINI.md')) || isDir(p('.gemini'));
  if (hasGemini) return 'gemini';

  const hasCodex = isDir(p('.codex')) || exists(p('AGENTS.override.md'));
  if (hasCodex) return 'codex';

  if (hasAgentsInChain(r)) return 'agents';

  return 'claude';
}

export function resolveHarnessId(root: string, setting: HarnessSetting): HarnessId {
  return setting === 'auto' ? detectHarness(root) : setting;
}

/**
 * Hints that differ from the Claude-specific catalog text when another harness is active.
 * Returned hints replace the catalog hint on findings for non-Claude adapters.
 */
export function harnessHint(ruleId: string, harness: HarnessId): string | undefined {
  if (harness === 'claude') return undefined;
  switch (ruleId) {
    case 'size/always-on-budget':
      return 'Move path-specific guidance into path-scoped rules or on-demand skills, and keep only what every session needs.';
    case 'size/file-lines':
      return 'Move procedures into on-demand skills and file-specific guidance into path-scoped rules.';
    case 'size/file-chars':
      return 'Trim content the agent can derive from the repository, or scope it to the files where it matters.';
    case 'content/contradiction':
      return 'Remove one, or scope each instruction to the files where it applies with path-scoped rules.';
    case 'content/empty-file':
      return 'Delete it or add the instructions it is meant to carry.';
    case 'secret/exposed':
      return 'Remove it, rotate the credential, and reference an environment variable by name instead.';
    case 'import/depth-exceeded':
      return 'Inline the content or flatten the import chain.';
    case 'import/cycle':
      return 'Remove the circular import; keep imports as a tree.';
    case 'import/missing':
      return 'Fix the path relative to the importing file, or remove the import.';
    case 'memory/no-instructions':
      return 'Write a short AGENTS.md or harness instruction file with the build commands and conventions the agent cannot infer.';
    default:
      return undefined;
  }
}
