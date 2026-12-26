import path from 'node:path';
import { chainFromProjectRoot, findProjectRoot, harnessHint } from '../harness.js';
import { isDirectory, isFile } from '../fsutil.js';
import {
  addFinding,
  addInstruction,
  addNote,
  lineOf,
  readText,
  resolveEnvPath,
  showPath,
  type HarnessContext,
} from './loader.js';

export interface CodexConfig {
  fallbackFilenames: string[];
  maxBytes: number;
}

interface CodexConfigChunk {
  fallbackFilenames?: string[];
  maxBytes?: number;
}

function parseStringArray(body: string): string[] {
  const values: string[] = [];
  const cleaned = body.replace(/#[^\n]*/g, '');
  const re = /"((?:[^"\\]|\\.)*)"|'([^']*)'/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(cleaned)) !== null) {
    const value = (match[1] ?? match[2] ?? '').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
    if (value.trim().length > 0) values.push(value.trim());
  }
  return values;
}

/** Read the two Codex project-doc knobs from a TOML file, ignoring unrelated TOML. */
export function parseCodexConfig(text: string): { chunk: CodexConfigChunk; errors: string[] } {
  const chunk: CodexConfigChunk = {};
  const errors: string[] = [];

  const fallbackMatch = /^[ \t]*project_doc_fallback_filenames[ \t]*=[ \t]*\[([\s\S]*?)\][ \t]*(?:#[^\n]*)?$/m.exec(text);
  if (fallbackMatch) {
    const body = fallbackMatch[1] ?? '';
    if (!/^(?:[^\]"']|"(?:[^"\\]|\\.)*"|'(?:[^']*)')*$/.test(body)) {
      errors.push('project_doc_fallback_filenames is not a plain list of strings');
    } else {
      chunk.fallbackFilenames = parseStringArray(body);
    }
  } else if (/^[ \t]*project_doc_fallback_filenames[ \t]*=/m.test(text)) {
    errors.push('project_doc_fallback_filenames must be a single-line TOML array of strings');
  }

  const maxMatch = /^[ \t]*project_doc_max_bytes[ \t]*=[ \t]*(\d+)[ \t]*(?:#[^\n]*)?$/m.exec(text);
  if (maxMatch?.[1]) {
    const value = Number(maxMatch[1]);
    if (Number.isSafeInteger(value) && value > 0) chunk.maxBytes = value;
    else errors.push('project_doc_max_bytes must be a positive integer');
  } else if (/^[ \t]*project_doc_max_bytes[ \t]*=/m.test(text)) {
    errors.push('project_doc_max_bytes must be a positive integer');
  }

  return { chunk, errors };
}

function applyCodexConfig(ctx: HarnessContext, absPath: string, current: CodexConfig): void {
  if (!isFile(absPath)) return;
  const raw = readText(absPath);
  const { chunk, errors } = parseCodexConfig(raw);
  if (errors.length > 0) {
    addFinding(ctx, {
      ruleId: 'harness/invalid-config',
      severity: 'warning',
      message: `${showPath(ctx, absPath)}: ${errors[0]}. ctxscale uses defaults for that setting.`,
      file: showPath(ctx, absPath),
      line: lineOf(raw, 'project_doc_'),
      hint: 'Fix the TOML value (see Codex config docs) and run ctxscale again.',
    });
  }
  if (chunk.fallbackFilenames) current.fallbackFilenames = chunk.fallbackFilenames;
  if (chunk.maxBytes) current.maxBytes = chunk.maxBytes;
}

export function buildCodex(ctx: HarnessContext): void {
  const codexHome = resolveEnvPath(ctx.env.CODEX_HOME, ctx.root, ctx.homeDir) ?? path.join(ctx.homeDir, '.codex');
  const chain = chainFromProjectRoot(ctx.root);

  const config: CodexConfig = { fallbackFilenames: [], maxBytes: 32 * 1024 };
  applyCodexConfig(ctx, path.join(codexHome, 'config.toml'), config);
  for (const dir of chain) applyCodexConfig(ctx, path.join(dir, '.codex', 'config.toml'), config);

  const candidatesFor = (dir: string, names: string[]): { abs: string; raw: string; nonEmpty: boolean; bytes: number }[] =>
    names.flatMap((name) => {
      const abs = path.join(dir, name);
      if (!isFile(abs)) return [];
      const raw = readText(abs);
      return [{ abs, raw, nonEmpty: raw.trim().length > 0, bytes: Buffer.byteLength(raw, 'utf8') }];
    });

  let sawAnyNonEmpty = false;

  // Global scope (only with --user): first non-empty of AGENTS.override.md, AGENTS.md.
  if (ctx.includeUser && isDirectory(codexHome)) {
    const globalCandidates = candidatesFor(codexHome, ['AGENTS.override.md', 'AGENTS.md']);
    const chosen = globalCandidates.find((candidate) => candidate.nonEmpty);
    if (chosen) {
      sawAnyNonEmpty = true;
      addInstruction(ctx, { absPath: chosen.abs, raw: chosen.raw, scope: 'user', launch: true, kind: 'memory' });
      for (const candidate of globalCandidates) {
        if (candidate !== chosen && candidate.nonEmpty) {
          addFinding(ctx, {
            ruleId: 'harness/shadowed-file',
            severity: 'info',
            message: `${path.basename(candidate.abs)} in $CODEX_HOME is ignored because ${path.basename(chosen.abs)} is the first non-empty file there.`,
            file: showPath(ctx, candidate.abs),
            line: 1,
            hint: 'Keep the one you want Codex to read and delete or empty the other.',
          });
        }
      }
    }
  }

  // Project scope: project root down to cwd. At most one file per directory.
  const names = ['AGENTS.override.md', 'AGENTS.md', ...config.fallbackFilenames.filter((name) => name !== 'AGENTS.override.md' && name !== 'AGENTS.md')];
  let totalBytes = 0;
  let limitHit = false;

  for (const dir of chain) {
    if (limitHit) break;
    const candidates = candidatesFor(dir, names);
    const chosenIndex = candidates.findIndex((candidate) => candidate.nonEmpty);
    if (chosenIndex === -1) continue;
    const chosen = candidates[chosenIndex];
    if (!chosen) continue;
    sawAnyNonEmpty = true;

    if (totalBytes + chosen.bytes > config.maxBytes) {
      addFinding(ctx, {
        ruleId: 'harness/limit-reached',
        severity: 'warning',
        message: `Adding ${showPath(ctx, chosen.abs)} would bring combined project instructions past project_doc_max_bytes (${config.maxBytes.toLocaleString('en-US')} bytes). Codex stops adding files once the limit is reached, so this file and later ones are not counted.`,
        file: showPath(ctx, chosen.abs),
        line: 1,
        hint: 'Trim earlier files or raise project_doc_max_bytes in Codex config.toml, then run ctxscale again.',
      });
      limitHit = true;
      break;
    }

    addInstruction(ctx, { absPath: chosen.abs, raw: chosen.raw, scope: 'project', launch: true, kind: 'memory' });
    totalBytes += chosen.bytes;

    for (let i = chosenIndex + 1; i < candidates.length; i++) {
      const lower = candidates[i];
      if (!lower || !lower.nonEmpty) continue;
      addFinding(ctx, {
        ruleId: 'harness/shadowed-file',
        severity: 'info',
        message: `${path.basename(lower.abs)} is ignored because ${path.basename(chosen.abs)} is non-empty in the same directory and Codex loads at most one instruction file per directory.`,
        file: showPath(ctx, lower.abs),
        line: 1,
        hint: 'Remove the unused file or keep one instruction file per directory.',
      });
    }
  }

  if (!sawAnyNonEmpty) {
    addFinding(ctx, {
      ruleId: 'memory/no-instructions',
      severity: 'info',
      message: 'No non-empty Codex instruction files (AGENTS.override.md, AGENTS.md or fallbacks) were found at launch scope.',
      hint: harnessHint('memory/no-instructions', 'codex'),
    });
  }

  addNote(ctx, `Codex builds its instruction chain from ${showPath(ctx, path.join(findProjectRoot(ctx.root), 'AGENTS.md'))} down to the working directory, once per run.`);
}
