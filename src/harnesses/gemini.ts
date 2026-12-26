import path from 'node:path';
import { chainFromProjectRoot, harnessHint } from '../harness.js';
import { isFile } from '../fsutil.js';
import {
  addFinding,
  addInstruction,
  addNote,
  dirPattern,
  nestedNamedFiles,
  parseJsonc,
  readText,
  showPath,
  type HarnessContext,
} from './loader.js';

function readFileNameSetting(ctx: HarnessContext, settingsPath: string, current: string[]): string[] {
  if (!isFile(settingsPath)) return current;
  const shown = showPath(ctx, settingsPath);
  let parsed: unknown;
  try {
    parsed = parseJsonc(readText(settingsPath));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    addFinding(ctx, {
      ruleId: 'harness/invalid-config',
      severity: 'warning',
      message: `${shown} could not be parsed (${reason}); ctxscale keeps the previous context.fileName setting.`,
      file: shown,
      line: 1,
      hint: 'Fix the JSON syntax in Gemini CLI settings.json and run ctxscale again.',
    });
    return current;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return current;
  const context = (parsed as Record<string, unknown>).context;
  if (typeof context !== 'object' || context === null || Array.isArray(context)) return current;
  const fileName = (context as Record<string, unknown>).fileName;
  if (fileName === undefined) return current;

  let names: string[] | null = null;
  if (typeof fileName === 'string' && fileName.trim().length > 0) {
    names = [fileName.trim()];
  } else if (Array.isArray(fileName) && fileName.length > 0 && fileName.every((item) => typeof item === 'string' && item.trim().length > 0)) {
    names = (fileName as string[]).map((item) => item.trim());
  }
  if (!names) {
    addFinding(ctx, {
      ruleId: 'harness/invalid-config',
      severity: 'warning',
      message: `${shown}: context.fileName must be a non-empty string or an array of non-empty strings.`,
      file: shown,
      line: 1,
      hint: 'Example: { "context": { "fileName": ["GEMINI.md", "AGENTS.md"] } }',
    });
    return current;
  }
  return [...new Set(names)];
}

export function buildGemini(ctx: HarnessContext): void {
  const root = path.resolve(ctx.root);
  const geminiHome = path.join(ctx.homeDir, '.gemini');

  const chain = chainFromProjectRoot(root);
  let names = ['GEMINI.md'];
  names = readFileNameSetting(ctx, path.join(geminiHome, 'settings.json'), names);
  for (const dir of chain) {
    names = readFileNameSetting(ctx, path.join(dir, '.gemini', 'settings.json'), names);
  }

  const loadedLaunchAbs = new Set<string>();
  const load = (abs: string, scope: 'user' | 'project'): void => {
    if (loadedLaunchAbs.has(abs)) return;
    addInstruction(ctx, { absPath: abs, scope, kind: 'memory', launch: true, imports: 'gemini' });
    loadedLaunchAbs.add(abs);
  };

  // Global context file(s): ~/.gemini/<name>, only with --user.
  if (ctx.includeUser) {
    for (const name of names) {
      const abs = path.join(geminiHome, name);
      if (isFile(abs)) load(abs, 'user');
    }
  }

  // Environment/workspace hierarchy: project root down to cwd.
  for (const dir of chain) {
    for (const name of names) {
      const abs = path.join(dir, name);
      if (isFile(abs)) load(abs, 'project');
    }
  }

  // JIT context below cwd: loaded when a tool touches a file or directory inside it.
  for (const abs of nestedNamedFiles(root, names)) {
    if (loadedLaunchAbs.has(abs)) continue;
    addInstruction(ctx, {
      absPath: abs,
      scope: 'rule',
      kind: 'memory',
      launch: false,
      paths: [dirPattern(root, path.dirname(abs))],
      imports: 'gemini',
    });
  }

  if (ctx.rootFiles.length === 0) {
    addFinding(ctx, {
      ruleId: 'memory/no-instructions',
      severity: 'info',
      message: `No ${names.join(' / ')} instruction files were found at launch scope.`,
      hint: harnessHint('memory/no-instructions', 'gemini'),
    });
  }

  addNote(ctx, 'Nested GEMINI.md files below the working directory are modeled as loading when the agent reads files in those directories.');
}
