import path from 'node:path';
import type { Asset, Finding, ImportNode, LintDoc, LoadedFile, Scope } from '../types.js';
import { CtxscaleError } from '../config.js';
import { looksLikeFilePath, parseImports } from '../core/imports.js';
import { matchGlob } from '../core/glob.js';
import { countLoadedLines, estimateTokens, loadedChars, stripHtmlComments } from '../core/text.js';
import { displayPath, isDirectory, isFile, readTextFile, resolveImportPath, toPosix, walkFiles } from '../fsutil.js';

export const GEMINI_IMPORT_DEPTH = 5;

export interface HarnessContext {
  root: string;
  homeDir: string;
  env: NodeJS.ProcessEnv;
  includeUser: boolean;
  docs: LintDoc[];
  rootFiles: LoadedFile[];
  assets: Asset[];
  findings: Finding[];
  notes: string[];
}

export function createHarnessContext(input: {
  root: string;
  homeDir: string;
  env: NodeJS.ProcessEnv;
  includeUser: boolean;
}): HarnessContext {
  return {
    root: path.resolve(input.root),
    homeDir: path.resolve(input.homeDir),
    env: input.env,
    includeUser: input.includeUser,
    docs: [],
    rootFiles: [],
    assets: [],
    findings: [],
    notes: [],
  };
}

export function addFinding(ctx: HarnessContext, finding: Finding): void {
  ctx.findings.push(finding);
}

export function addNote(ctx: HarnessContext, note: string): void {
  if (!ctx.notes.includes(note)) ctx.notes.push(note);
}

export function showPath(ctx: HarnessContext, absPath: string): string {
  return displayPath(absPath, ctx.root, ctx.homeDir);
}

export function readText(absPath: string): string {
  try {
    return readTextFile(absPath);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CtxscaleError(`Could not read ${absPath}: ${reason}`);
  }
}

export function fileExists(absPath: string): boolean {
  return isFile(absPath);
}

export function dirExists(absPath: string): boolean {
  return isDirectory(absPath);
}

export interface InstructionSpec {
  absPath: string;
  display?: string;
  kind?: 'memory' | 'rule';
  scope: Scope;
  launch: boolean;
  paths?: string[];
  /** Raw file content if the caller already read it. */
  raw?: string;
  /** Body to load when frontmatter or other leading metadata should be stripped. */
  body?: string;
  /** 1-based line where body starts minus one, so findings map to original line numbers. */
  lineOffset?: number;
  imports?: 'none' | 'gemini';
  maxImportDepth?: number;
  note?: string;
}

function importHint(ruleId: string): string | undefined {
  switch (ruleId) {
    case 'import/missing':
      return 'Fix the path relative to the importing file, or remove the import.';
    case 'import/cycle':
      return 'Remove the circular import; keep imports as a tree.';
    case 'import/depth-exceeded':
      return 'Inline the content or flatten the import chain.';
    case 'import/duplicate':
      return 'Remove the duplicate import.';
    case 'import/expensive':
      return 'If the content is procedural or path-specific, move it into a skill or split the file.';
    default:
      return undefined;
  }
}

/** Add one root instruction file to the harness model, optionally expanding Gemini CLI @imports. */
export function addInstruction(ctx: HarnessContext, spec: InstructionSpec): LoadedFile {
  const raw = spec.raw ?? readText(spec.absPath);
  const body = spec.body ?? raw;
  const lineOffset = spec.lineOffset ?? 0;
  const display = spec.display ?? showPath(ctx, spec.absPath);
  const kind = spec.kind ?? 'memory';
  const stripped = stripHtmlComments(body);
  const text = stripped.text;
  const ownTokens = estimateTokens(text);
  const ownChars = loadedChars(text);
  const ownLines = countLoadedLines(text);

  const imports: ImportNode[] = [];
  const importedDocs: LintDoc[] = [];

  if (spec.imports === 'gemini') {
    const maxDepth = spec.maxImportDepth ?? GEMINI_IMPORT_DEPTH;
    const stack = new Set<string>([spec.absPath]);
    const seen = new Set<string>([spec.absPath]);

    const resolveNodes = (current: {
      absPath: string;
      display: string;
      text: string;
      lineOffset: number;
      depth: number;
    }): ImportNode[] => {
      const nodes: ImportNode[] = [];
      for (const occurrence of parseImports(current.text)) {
        const line = current.lineOffset + occurrence.line;
        const nextDepth = current.depth + 1;
        const base = { specifier: occurrence.specifier, depth: nextDepth, line, tokens: 0, chars: 0, children: [] as ImportNode[] };

        if (nextDepth > maxDepth) {
          addFinding(ctx, {
            ruleId: 'import/depth-exceeded',
            severity: 'warning',
            message: `Import "@${occurrence.specifier}" is ${nextDepth} hops deep; Gemini CLI expands imports to ${maxDepth} levels by default, so this file is not loaded.`,
            file: current.display,
            line,
            column: occurrence.column,
            hint: importHint('import/depth-exceeded'),
          });
          nodes.push({ ...base, status: 'depth-limit' });
          continue;
        }

        const resolved = resolveImportPath(occurrence.specifier, current.absPath, ctx.homeDir);
        const resolvedDisplay = showPath(ctx, resolved);

        if (!isFile(resolved)) {
          if (!looksLikeFilePath(occurrence.specifier)) continue;
          addFinding(ctx, {
            ruleId: 'import/missing',
            severity: 'error',
            message: `Import "@${occurrence.specifier}" does not exist (looked for ${resolvedDisplay}). Gemini CLI inserts an error comment where the content would be.`,
            file: current.display,
            line,
            column: occurrence.column,
            hint: importHint('import/missing'),
          });
          nodes.push({ ...base, path: resolvedDisplay, status: 'missing' });
          continue;
        }

        if (stack.has(resolved)) {
          addFinding(ctx, {
            ruleId: 'import/cycle',
            severity: 'error',
            message: `Import "@${occurrence.specifier}" creates a cycle back to ${resolvedDisplay}.`,
            file: current.display,
            line,
            column: occurrence.column,
            hint: importHint('import/cycle'),
          });
          nodes.push({ ...base, path: resolvedDisplay, status: 'cycle' });
          continue;
        }

        if (seen.has(resolved)) {
          addFinding(ctx, {
            ruleId: 'import/duplicate',
            severity: 'info',
            message: `Import "@${occurrence.specifier}" resolves to ${resolvedDisplay}, already loaded in this import tree; counted once.`,
            file: current.display,
            line,
            column: occurrence.column,
            hint: importHint('import/duplicate'),
          });
          nodes.push({ ...base, path: resolvedDisplay, status: 'duplicate' });
          continue;
        }

        let importText: string;
        try {
          importText = stripHtmlComments(readTextFile(resolved)).text;
        } catch {
          addFinding(ctx, {
            ruleId: 'import/missing',
            severity: 'error',
            message: `Import "@${occurrence.specifier}" exists at ${resolvedDisplay} but could not be read.`,
            file: current.display,
            line,
            column: occurrence.column,
            hint: importHint('import/missing'),
          });
          nodes.push({ ...base, path: resolvedDisplay, status: 'missing' });
          continue;
        }

        seen.add(resolved);
        const importTokens = estimateTokens(importText);
        const importChars = loadedChars(importText);
        const importLines = countLoadedLines(importText);
        const node: ImportNode = {
          ...base,
          path: resolvedDisplay,
          status: 'loaded',
          tokens: importTokens,
          chars: importChars,
          ownTokens: importTokens,
          ownChars: importChars,
          ownLines: importLines,
        };

        importedDocs.push({
          path: resolvedDisplay,
          kind,
          scope: spec.scope,
          launch: spec.launch,
          lineOffset: 0,
          text: importText,
          tokens: importTokens,
          chars: importChars,
          lines: importLines,
        });

        stack.add(resolved);
        node.children = resolveNodes({
          absPath: resolved,
          display: resolvedDisplay,
          text: importText,
          lineOffset: 0,
          depth: nextDepth,
        });
        stack.delete(resolved);

        for (const child of node.children) {
          if (child.status !== 'loaded') continue;
          node.tokens += child.tokens;
          node.chars += child.chars;
        }
        nodes.push(node);
      }
      return nodes;
    };

    imports.push(...resolveNodes({ absPath: spec.absPath, display, text, lineOffset, depth: 0 }));

    for (const node of imports) {
      if (node.status === 'loaded' && node.tokens > 1000) {
        addFinding(ctx, {
          ruleId: 'import/expensive',
          severity: 'info',
          message: `Import "@${node.specifier}" adds ~${node.tokens.toLocaleString('en-US')} est. tokens whenever this file loads.`,
          file: display,
          line: node.line,
          hint: importHint('import/expensive'),
        });
      }
    }
  }

  let totalTokens = ownTokens;
  let totalChars = ownChars;
  for (const node of imports) {
    if (node.status !== 'loaded') continue;
    totalTokens += node.tokens;
    totalChars += node.chars;
  }

  const file: LoadedFile = {
    path: display,
    kind,
    scope: spec.scope,
    load: spec.launch ? 'launch' : 'conditional',
    ...(spec.paths && spec.paths.length > 0 ? { paths: [...spec.paths] } : {}),
    tokens: totalTokens,
    chars: totalChars,
    ownTokens,
    ownChars,
    ownLines,
    rawChars: raw.length,
    strippedChars: Math.max(0, raw.length - ownChars),
    imports,
    ...(spec.note ? { note: spec.note } : {}),
  };

  ctx.rootFiles.push(file);
  ctx.docs.push({
    path: display,
    kind,
    scope: spec.scope,
    launch: spec.launch,
    lineOffset,
    text,
    tokens: ownTokens,
    chars: ownChars,
    lines: ownLines,
  });
  ctx.docs.push(...importedDocs);
  return file;
}

/** Skip empty instruction files, treating whitespace-only files as empty. */
export function readNonEmpty(absPath: string): string | null {
  if (!isFile(absPath)) return null;
  const text = readText(absPath);
  return text.trim().length > 0 ? text : null;
}

/** All files below root whose basename is one of names, excluding files directly in root. */
export function nestedNamedFiles(root: string, names: readonly string[]): string[] {
  const wanted = new Set(names);
  return walkFiles(root).filter((abs) => wanted.has(path.basename(abs)) && path.dirname(abs) !== path.resolve(root));
}

/** Directory-scoped glob for a directory relative to root: `dir/**` or `**` for root itself. */
export function dirPattern(root: string, absDir: string): string {
  const rel = toPosix(path.relative(path.resolve(root), path.resolve(absDir)));
  return rel === '' || rel === '.' ? '**' : `${rel}/**`;
}

export function hasGlobMagic(value: string): boolean {
  return /[*?[\]{}]/.test(value);
}

export function resolveEnvPath(value: string | undefined, root: string, homeDir: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  let expanded = trimmed;
  if (expanded === '~') expanded = homeDir;
  else if (expanded.startsWith('~/') || expanded.startsWith('~\\')) expanded = path.join(homeDir, expanded.slice(2));
  return path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(root, expanded);
}

/** Line of a needle inside YAML frontmatter (file line numbers: first fence is line 1). */
export function frontmatterLineOf(frontmatter: { raw: string | null; present: boolean }, raw: string, needle: string): number {
  if (frontmatter.present && frontmatter.raw !== null) {
    const lines = frontmatter.raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i] ?? '').includes(needle)) return i + 2;
    }
  }
  return lineOf(raw, needle);
}

export function lineOf(text: string, needle: string): number {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i] ?? '').includes(needle)) return i + 1;
  }
  return 1;
}

/** Resolve one filesystem path or glob (already absolute) to files. */
export function resolveFileGlob(patternAbs: string): string[] {
  const patternPosix = toPosix(path.resolve(patternAbs));
  if (!hasGlobMagic(patternPosix)) return isFile(patternAbs) ? [path.resolve(patternAbs)] : [];

  const segments = patternPosix.split('/');
  const staticSegments: string[] = [];
  for (const segment of segments) {
    if (hasGlobMagic(segment)) break;
    staticSegments.push(segment);
  }
  let base: string;
  if (staticSegments.length === 0) base = path.resolve('.');
  else {
    const joined = staticSegments.join('/');
    if (/^[A-Za-z]:$/.test(joined)) base = `${joined}${path.sep}`;
    else base = path.resolve(joined === '' ? '/' : joined);
  }
  if (!isDirectory(base)) return [];

  const matches: string[] = [];
  for (const abs of walkFiles(base)) {
    if (matchGlob(patternPosix, toPosix(abs))) matches.push(abs);
  }
  return matches;
}

/** Strip // and block comments plus trailing commas from JSONC. */
export function parseJsonc(text: string): unknown {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i] ?? '';
    const next = text[i + 1] ?? '';
    if (inString) {
      out += ch;
      if (ch === '\\') {
        out += next;
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
        if (text[i] === '\n') out += '\n';
        i++;
      }
      i++;
      continue;
    }
    out += ch;
  }
  // Remove trailing commas outside strings.
  let cleaned = '';
  inString = false;
  for (let i = 0; i < out.length; i++) {
    const ch = out[i] ?? '';
    if (inString) {
      cleaned += ch;
      if (ch === '\\') {
        cleaned += out[i + 1] ?? '';
        i++;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      cleaned += ch;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < out.length && /\s/.test(out[j] ?? '')) j++;
      if (out[j] === '}' || out[j] === ']') continue;
    }
    cleaned += ch;
  }
  return JSON.parse(cleaned);
}

export function readJsoncFile(absPath: string): unknown {
  return parseJsonc(readText(absPath));
}
