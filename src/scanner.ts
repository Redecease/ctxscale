import os from 'node:os';
import path from 'node:path';
import type {
  Asset,
  Finding,
  ImportNode,
  LintDoc,
  LoadedFile,
  ScanModel,
  ScanResult,
  Scope,
} from './types.js';
import { analyzeModel } from './core/analyze.js';
import { parseFrontmatter, getStringField, getBooleanField, type ParsedFrontmatter } from './core/frontmatter.js';
import { validateGlob, matchGlob } from './core/glob.js';
import { looksLikeFilePath, parseImports } from './core/imports.js';
import { RULE_CATALOG, SKILL_ENTRY_CHAR_CAP } from './core/rules.js';
import {
  countLoadedLines,
  estimateTokens,
  loadedChars,
  stripHtmlComments,
} from './core/text.js';
import { CtxscaleError, resolveOptions, type OptionFlags } from './config.js';
import { buildHarnessContext } from './harnesses/index.js';
import { createHarnessContext } from './harnesses/loader.js';
import { resolveHarnessId } from './harness.js';
import {
  displayPath,
  isDirectory,
  isFile,
  isOutsideRoot,
  readDirSorted,
  readTextFile,
  resolveImportPath,
  safeRealpath,
  toPosix,
  walkFiles,
} from './fsutil.js';

export interface ScanProjectInput extends OptionFlags {
  root: string;
  homeDir?: string;
  configDir?: string;
  /** Environment used for harness paths and feature flags. Defaults to process.env. */
  env?: NodeJS.ProcessEnv;
}

interface ScanContext {
  root: string;
  homeDir: string;
  configDir: string;
  includeUser: boolean;
  findings: Finding[];
  docs: LintDoc[];
  rootFiles: LoadedFile[];
  assets: Asset[];
  assetPaths: Set<string>;
}

interface RootDocSpec {
  absPath: string;
  display: string;
  kind: 'memory' | 'rule';
  scope: Scope;
  launch: boolean;
  paths?: string[];
  raw: string;
  body: string;
  lineOffset: number;
  note?: string;
}

const MAX_IMPORT_DEPTH = 4;
const EXPENSIVE_IMPORT_TOKENS = 1000;

function addFinding(ctx: ScanContext, finding: Finding): void {
  ctx.findings.push(finding);
}

function ruleHint(ruleId: string): string | undefined {
  return RULE_CATALOG.find((rule) => rule.id === ruleId)?.hint;
}

function resolveHome(input: ScanProjectInput): string {
  return path.resolve(input.homeDir ?? os.homedir());
}

function resolveConfigDir(input: ScanProjectInput, homeDir: string, env: NodeJS.ProcessEnv): string {
  if (input.configDir) return path.resolve(input.configDir);
  const envDir = env.CLAUDE_CONFIG_DIR;
  if (envDir && envDir.trim() !== '') {
    const expanded = envDir === '~' ? homeDir : envDir.startsWith('~/') || envDir.startsWith('~\\') ? path.join(homeDir, envDir.slice(2)) : envDir;
    return path.resolve(expanded);
  }
  return path.join(homeDir, '.claude');
}

/** Directories from the top-most ancestor down to the working directory, excluding the filesystem root. */
export function chainDirs(root: string): string[] {
  const dirs: string[] = [];
  let current = path.resolve(root);
  for (;;) {
    dirs.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  dirs.reverse();
  return dirs.filter((dir, index) => {
    const isFsRoot = path.dirname(dir) === dir;
    return !isFsRoot || (index === dirs.length - 1 && dir === path.resolve(root));
  });
}

function readRequired(absPath: string): string {
  try {
    return readTextFile(absPath);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CtxscaleError(`Could not read ${absPath}: ${reason}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Loading instruction files and resolving imports                            */
/* -------------------------------------------------------------------------- */

function loadRootDoc(ctx: ScanContext, spec: RootDocSpec): { file: LoadedFile; loadedPaths: string[] } {
  const stripped = stripHtmlComments(spec.body);
  const text = stripped.text;
  const ownTokens = estimateTokens(text);
  const ownChars = loadedChars(text);
  const ownLines = countLoadedLines(text);

  const stack = new Set<string>([spec.absPath]);
  const seen = new Set<string>([spec.absPath]);
  const importedDocs: LintDoc[] = [];

  const resolveNodes = (current: {
    absPath: string;
    display: string;
    text: string;
    lineOffset: number;
    depth: number;
  }): ImportNode[] => {
    const occurrences = parseImports(current.text);
    const nodes: ImportNode[] = [];

    for (const occurrence of occurrences) {
      const line = current.lineOffset + occurrence.line;
      const nextDepth = current.depth + 1;
      const base = {
        specifier: occurrence.specifier,
        depth: nextDepth,
        line,
        tokens: 0,
        chars: 0,
        children: [] as ImportNode[],
      };

      if (nextDepth > MAX_IMPORT_DEPTH) {
        addFinding(ctx, {
          ruleId: 'import/depth-exceeded',
          severity: 'warning',
          message: `Import "@${occurrence.specifier}" is ${nextDepth} hops deep; Claude Code only expands imports up to ${MAX_IMPORT_DEPTH} hops, so this file is not loaded.`,
          file: current.display,
          line,
          column: occurrence.column,
          hint: ruleHint('import/depth-exceeded'),
        });
        nodes.push({ ...base, status: 'depth-limit' });
        continue;
      }

      const resolved = resolveImportPath(occurrence.specifier, current.absPath, ctx.homeDir);
      const resolvedDisplay = displayPath(resolved, ctx.root, ctx.homeDir);

      // Claude Code's docs are explicit: on Windows, imports with backslash-separated
      // paths are not loaded; forward slashes are required.
      if (process.platform === 'win32' && occurrence.specifier.includes('\\')) {
        addFinding(ctx, {
          ruleId: 'import/missing',
          severity: 'error',
          message: `Import "@${occurrence.specifier}" uses backslashes. Claude Code on Windows only loads import paths written with forward slashes.`,
          file: current.display,
          line,
          column: occurrence.column,
          hint: ruleHint('import/missing'),
        });
        nodes.push({ ...base, path: resolvedDisplay, status: 'missing' });
        continue;
      }

      if (!isFile(resolved)) {
        if (!looksLikeFilePath(occurrence.specifier)) continue;
        const directory = isDirectory(resolved);
        addFinding(ctx, {
          ruleId: 'import/missing',
          severity: 'error',
          message: directory
            ? `Import "@${occurrence.specifier}" points to a directory, not a file.`
            : `Import "@${occurrence.specifier}" does not exist (looked for ${resolvedDisplay}).`,
          file: current.display,
          line,
          column: occurrence.column,
          hint: ruleHint('import/missing'),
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
          hint: ruleHint('import/cycle'),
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
          hint: ruleHint('import/duplicate'),
        });
        nodes.push({ ...base, path: resolvedDisplay, status: 'duplicate' });
        continue;
      }

      let importRaw: string;
      try {
        importRaw = readTextFile(resolved);
      } catch {
        addFinding(ctx, {
          ruleId: 'import/missing',
          severity: 'error',
          message: `Import "@${occurrence.specifier}" exists at ${resolvedDisplay} but could not be read.`,
          file: current.display,
          line,
          column: occurrence.column,
          hint: ruleHint('import/missing'),
        });
        nodes.push({ ...base, path: resolvedDisplay, status: 'missing' });
        continue;
      }

      seen.add(resolved);
      const importStripped = stripHtmlComments(importRaw).text;
      const importOwnTokens = estimateTokens(importStripped);
      const importOwnChars = loadedChars(importStripped);
      const importOwnLines = countLoadedLines(importStripped);

      const projectScoped = spec.scope === 'project' || spec.scope === 'local' || spec.scope === 'rule';
      const external = projectScoped && isOutsideRoot(resolved, ctx.root);
      if (external) {
        addFinding(ctx, {
          ruleId: 'import/external',
          severity: 'info',
          message: `Import "@${occurrence.specifier}" resolves outside the project (${resolvedDisplay}); Claude Code asks for approval once per project.`,
          file: current.display,
          line,
          column: occurrence.column,
          hint: ruleHint('import/external'),
        });
      }

      const node: ImportNode = {
        ...base,
        path: resolvedDisplay,
        status: 'loaded',
        tokens: importOwnTokens,
        chars: importOwnChars,
        ownTokens: importOwnTokens,
        ownChars: importOwnChars,
        ownLines: importOwnLines,
        ...(external ? { external: true } : {}),
      };

      importedDocs.push({
        path: resolvedDisplay,
        kind: spec.kind,
        scope: spec.scope,
        launch: spec.launch,
        lineOffset: 0,
        text: importStripped,
        tokens: importOwnTokens,
        chars: importOwnChars,
        lines: importOwnLines,
      });

      stack.add(resolved);
      node.children = resolveNodes({
        absPath: resolved,
        display: resolvedDisplay,
        text: importStripped,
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

  const imports = resolveNodes({
    absPath: spec.absPath,
    display: spec.display,
    text,
    lineOffset: spec.lineOffset,
    depth: 0,
  });

  for (const node of imports) {
    if (node.status === 'loaded' && node.tokens > EXPENSIVE_IMPORT_TOKENS) {
      addFinding(ctx, {
        ruleId: 'import/expensive',
        severity: 'info',
        message: `Import "@${node.specifier}" adds ~${node.tokens.toLocaleString('en-US')} est. tokens to every session it loads in. Imports do not reduce context cost.`,
        file: spec.display,
        line: node.line,
        hint: ruleHint('import/expensive'),
      });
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
    path: spec.display,
    kind: spec.kind,
    scope: spec.scope,
    load: spec.launch ? 'launch' : 'conditional',
    ...(spec.paths && spec.paths.length > 0 ? { paths: [...spec.paths] } : {}),
    tokens: totalTokens,
    chars: totalChars,
    ownTokens,
    ownChars,
    ownLines,
    rawChars: spec.raw.length,
    strippedChars: Math.max(0, spec.raw.length - ownChars),
    imports,
    ...(spec.note ? { note: spec.note } : {}),
  };

  ctx.rootFiles.push(file);
  ctx.docs.push({
    path: spec.display,
    kind: spec.kind,
    scope: spec.scope,
    launch: spec.launch,
    lineOffset: spec.lineOffset,
    text,
    tokens: ownTokens,
    chars: ownChars,
    lines: ownLines,
  });
  ctx.docs.push(...importedDocs);

  return { file, loadedPaths: [...seen] };
}

function buildMemoryFile(
  ctx: ScanContext,
  absPath: string,
  scope: Scope,
  display?: string,
): { file: LoadedFile; loadedPaths: string[] } {
  const raw = readRequired(absPath);
  return loadRootDoc(ctx, {
    absPath,
    display: display ?? displayPath(absPath, ctx.root, ctx.homeDir),
    kind: 'memory',
    scope,
    launch: true,
    raw,
    body: raw,
    lineOffset: 0,
  });
}

function findFrontmatterLine(raw: string, needle: string): number {
  const lines = raw.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (line.replace(/\r$/, '').trimEnd() === '---') break;
    if (needle && line.includes(needle)) return i + 1;
  }
  return 1;
}

function buildRuleFile(
  ctx: ScanContext,
  absPath: string,
  scope: 'rule' | 'user-rule',
  display?: string,
): { file: LoadedFile; loadedPaths: string[] } {
  const raw = readRequired(absPath);
  const shown = display ?? displayPath(absPath, ctx.root, ctx.homeDir);
  const fm: ParsedFrontmatter = parseFrontmatter(raw);

  let body = raw;
  let lineOffset = 0;
  let launch = true;
  let paths: string[] | undefined;
  let note: string | undefined;

  if (fm.present && !fm.closed) {
    addFinding(ctx, {
      ruleId: 'rules/invalid-frontmatter',
      severity: 'warning',
      message: 'Malformed frontmatter: missing closing ---. Claude loads this rule as always-on, without path scoping.',
      file: shown,
      line: 1,
      hint: ruleHint('rules/invalid-frontmatter'),
    });
    note = 'invalid frontmatter; loaded as always-on';
  } else if (fm.present && fm.closed) {
    body = fm.body;
    lineOffset = fm.bodyStartLine - 1;
    if (fm.pathsError) {
      addFinding(ctx, {
        ruleId: 'rules/invalid-frontmatter',
        severity: 'warning',
        message: `Invalid paths field (${fm.pathsError}). Claude ignores the frontmatter and loads this rule as always-on.`,
        file: shown,
        line: findFrontmatterLine(raw, 'paths:'),
        hint: ruleHint('rules/invalid-frontmatter'),
      });
      note = 'invalid paths; loaded as always-on';
    } else if (fm.pathsKeyPresent && fm.paths && fm.paths.length > 0) {
      launch = false;
      paths = fm.paths;
      for (const pattern of paths) {
        const error = validateGlob(pattern);
        if (error) {
          addFinding(ctx, {
            ruleId: 'rules/invalid-path-pattern',
            severity: 'warning',
            message: `paths pattern "${pattern}" is invalid (${error}) and matches no files.`,
            file: shown,
            line: findFrontmatterLine(raw, pattern),
            hint: ruleHint('rules/invalid-path-pattern'),
          });
        }
      }
    }
  }

  return loadRootDoc(ctx, {
    absPath,
    display: shown,
    kind: 'rule',
    scope,
    launch,
    ...(paths ? { paths } : {}),
    raw,
    body,
    lineOffset,
    ...(note ? { note } : {}),
  });
}

/* -------------------------------------------------------------------------- */
/* Gitignore + AGENTS.md checks                                               */
/* -------------------------------------------------------------------------- */

function isGitignored(root: string, relativePath: string): boolean {
  const gitignore = path.join(root, '.gitignore');
  if (!isFile(gitignore)) return false;
  const lines = readTextFile(gitignore).split(/\r?\n/);
  let ignored = false;
  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    let negate = false;
    if (line.startsWith('!')) {
      negate = true;
      line = line.slice(1).trim();
    }
    if (line === '' || line.endsWith('/')) continue;
    if (matchGlob(line, relativePath)) ignored = !negate;
  }
  return ignored;
}

function checkAgentsMd(ctx: ScanContext, loadedPaths: string[]): void {
  const loadedReal = new Set<string>();
  for (const abs of loadedPaths) loadedReal.add(safeRealpath(abs));
  const candidates = [
    { abs: path.join(ctx.root, 'AGENTS.md'), label: 'AGENTS.md' },
    { abs: path.join(ctx.root, '.claude', 'AGENTS.md'), label: '.claude/AGENTS.md' },
  ];
  for (const candidate of candidates) {
    if (!isFile(candidate.abs)) continue;
    if (loadedReal.has(safeRealpath(candidate.abs))) continue;
    addFinding(ctx, {
      ruleId: 'memory/agents-md-ignored',
      severity: 'warning',
      message: `${candidate.label} is not loaded by default because a CLAUDE.md exists. Import it with @${candidate.label}, or remove the duplicate.`,
      file: candidate.label,
      line: 1,
      hint: ruleHint('memory/agents-md-ignored'),
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Assets: skills, legacy commands, agents                                    */
/* -------------------------------------------------------------------------- */

function addAsset(
  ctx: ScanContext,
  kind: Asset['kind'],
  absPath: string,
  fallbackName: string,
  scope: 'user' | 'project',
): void {
  if (ctx.assetPaths.has(absPath)) return;
  ctx.assetPaths.add(absPath);
  const raw = readRequired(absPath);
  const shown = displayPath(absPath, ctx.root, ctx.homeDir);
  const fm = parseFrontmatter(raw);

  if (fm.present && !fm.closed) {
    addFinding(ctx, {
      ruleId: 'assets/invalid-frontmatter',
      severity: 'warning',
      message: `Malformed frontmatter: ${fm.errors[0] ?? 'invalid YAML'}. Claude loads this ${kind} with empty metadata, so its description is unusable.`,
      file: shown,
      line: 1,
      hint: ruleHint('assets/invalid-frontmatter'),
    });
  }

  const frontmatterUsable = fm.present && fm.closed;
  // Command files do not support a frontmatter name field; their filename is the command.
  const fmName = kind === 'command' ? '' : frontmatterUsable ? getStringField(fm, 'name').trim() : '';
  const name = fmName || fallbackName;
  const description = frontmatterUsable ? getStringField(fm, 'description').trim() : '';
  const whenToUse = frontmatterUsable ? getStringField(fm, 'when_to_use').trim() : '';
  const hidden = frontmatterUsable && getBooleanField(fm, 'disable-model-invocation');
  const visible = !hidden;
  const body = frontmatterUsable ? fm.body : raw;
  const bodyText = stripHtmlComments(body).text;
  const bodyTokens = estimateTokens(bodyText);
  const bodyChars = loadedChars(bodyText);
  const bodyLines = countLoadedLines(bodyText);

  const combinedChars = name.length + description.length + whenToUse.length;
  const listedChars = visible ? Math.min(combinedChars, SKILL_ENTRY_CHAR_CAP) : 0;
  const listingTokens = visible ? Math.ceil(listedChars / 4) : 0;

  ctx.assets.push({
    kind,
    name,
    path: shown,
    scope,
    description,
    whenToUse,
    visible,
    listedChars,
    combinedChars,
    listingTokens,
    bodyTokens,
    bodyLines,
    bodyChars,
    hasDescription: description.length > 0,
  });
}

function scanAssetsForBase(ctx: ScanContext, baseDir: string, scope: 'user' | 'project'): void {
  // Skills: <base>/skills/<skill-name>/SKILL.md (directory name is the command name when frontmatter has none)
  const skillsDir = path.join(baseDir, 'skills');
  for (const entry of readDirSorted(skillsDir)) {
    if (entry.name === '.trash' || entry.name === 'synced') continue;
    const skillDir = path.join(skillsDir, entry.name);
    if (!isDirectory(skillDir)) continue;
    const skillFile = path.join(skillDir, 'SKILL.md');
    if (isFile(skillFile)) addAsset(ctx, 'skill', skillFile, entry.name, scope);
  }

  // Commands: legacy .claude/commands/**/*.md
  const commandsDir = path.join(baseDir, 'commands');
  for (const file of walkFiles(commandsDir, { suffix: '.md' })) {
    const rel = toPosix(path.relative(commandsDir, file)).replace(/\.md$/i, '');
    addAsset(ctx, 'command', file, rel.replace(/\//g, ':'), scope);
  }

  // Agents: .claude/agents/**/*.md
  const agentsDir = path.join(baseDir, 'agents');
  for (const file of walkFiles(agentsDir, { suffix: '.md' })) {
    const base = path.basename(file, path.extname(file));
    addAsset(ctx, 'agent', file, base, scope);
  }
}

/* -------------------------------------------------------------------------- */
/* Model building                                                             */
/* -------------------------------------------------------------------------- */

export function buildScanModel(input: ScanProjectInput): ScanModel {
  const root = path.resolve(input.root);
  if (!isDirectory(root)) throw new CtxscaleError(`Path is not a directory: ${input.root}`);
  const homeDir = resolveHome(input);
  const env = input.env ?? process.env;
  const options = resolveOptions(root, input);
  const harness = resolveHarnessId(root, options.harness);

  if (harness !== 'claude') {
    const hctx = createHarnessContext({ root, homeDir, env, includeUser: options.includeUser });
    buildHarnessContext(harness, hctx);
    return {
      harness,
      harnessSetting: options.harness,
      root,
      contextWindow: options.contextWindow,
      budget: options.budget,
      budgetSource: options.budgetSource,
      includeUser: options.includeUser,
      failOn: options.failOn,
      rules: options.rules,
      docs: hctx.docs,
      rootFiles: hctx.rootFiles,
      assets: hctx.assets,
      structuralFindings: hctx.findings,
      notes: hctx.notes,
    };
  }

  const configDir = resolveConfigDir(input, homeDir, env);
  const ctx: ScanContext = {
    root,
    homeDir,
    configDir,
    includeUser: options.includeUser,
    findings: [],
    docs: [],
    rootFiles: [],
    assets: [],
    assetPaths: new Set<string>(),
  };

  /* ---- User scope ---- */
  if (options.includeUser) {
    const userClaude = path.join(configDir, 'CLAUDE.md');
    if (isFile(userClaude)) buildMemoryFile(ctx, userClaude, 'user');
    const userRulesDir = path.join(configDir, 'rules');
    for (const file of walkFiles(userRulesDir, { suffix: '.md' })) {
      buildRuleFile(ctx, file, 'user-rule');
    }
    scanAssetsForBase(ctx, configDir, 'user');
  }

  /* ---- Project memory across ancestor chain, with AGENTS.md fallback ---- */
  const chain = chainDirs(root);
  const memoryLoadedPaths: string[] = [];
  const claudeCandidates: { abs: string; scope: Scope }[] = [];

  for (const dir of chain) {
    const rootClaude = path.join(dir, 'CLAUDE.md');
    const dotClaude = path.join(dir, '.claude', 'CLAUDE.md');
    const localClaude = path.join(dir, 'CLAUDE.local.md');
    const hasRootClaude = isFile(rootClaude);
    // Starting below the home directory, ~/.claude/CLAUDE.md is the user-scope file, not project memory.
    const isUserConfigFile = path.resolve(dotClaude) === path.resolve(path.join(configDir, 'CLAUDE.md'));
    const hasDotClaude = !isUserConfigFile && isFile(dotClaude);
    if (hasRootClaude && hasDotClaude) {
      const dirLabel = dir === root ? 'the project root' : displayPath(dir, root, homeDir);
      addFinding(ctx, {
        ruleId: 'memory/both-locations',
        severity: 'info',
        message: `Both CLAUDE.md and .claude/CLAUDE.md exist in ${dirLabel}; ctxscale counts both when both are present.`,
        file: displayPath(dotClaude, root, homeDir),
        line: 1,
        hint: ruleHint('memory/both-locations'),
      });
    }
    if (hasRootClaude) claudeCandidates.push({ abs: rootClaude, scope: 'project' });
    if (hasDotClaude) claudeCandidates.push({ abs: dotClaude, scope: 'project' });
    if (isFile(localClaude)) claudeCandidates.push({ abs: localClaude, scope: 'local' });
  }

  if (claudeCandidates.length > 0) {
    for (const candidate of claudeCandidates) {
      const result = buildMemoryFile(ctx, candidate.abs, candidate.scope);
      memoryLoadedPaths.push(...result.loadedPaths);
    }
    checkAgentsMd(ctx, memoryLoadedPaths);
  } else {
    let agentsFound = 0;
    for (const dir of chain) {
      for (const filename of ['AGENTS.md', path.join('.claude', 'AGENTS.md')]) {
        const abs = path.join(dir, filename);
        if (!isFile(abs)) continue;
        agentsFound++;
        const result = buildMemoryFile(ctx, abs, 'project');
        memoryLoadedPaths.push(...result.loadedPaths);
      }
    }
    // agentsFound === 0 falls through; memory/no-instructions is decided after rules are loaded.
  }

  // Root CLAUDE.local.md should be gitignored.
  const rootLocal = path.join(root, 'CLAUDE.local.md');
  if (isFile(rootLocal) && !isGitignored(root, 'CLAUDE.local.md')) {
    addFinding(ctx, {
      ruleId: 'memory/local-not-ignored',
      severity: 'warning',
      message: 'CLAUDE.local.md exists in the project root but is not matched by .gitignore.',
      file: displayPath(rootLocal, root, homeDir),
      line: 1,
      hint: ruleHint('memory/local-not-ignored'),
    });
  }

  /* ---- Project rules ---- */
  const rulesDir = path.join(root, '.claude', 'rules');
  for (const file of walkFiles(rulesDir, { suffix: '.md' })) {
    buildRuleFile(ctx, file, 'rule');
  }

  if (ctx.rootFiles.length === 0) {
    addFinding(ctx, {
      ruleId: 'memory/no-instructions',
      severity: 'info',
      message: 'No CLAUDE.md, CLAUDE.local.md, AGENTS.md or .claude/rules files were found at launch scope.',
      hint: ruleHint('memory/no-instructions'),
    });
  }

  /* ---- Project assets ---- */
  scanAssetsForBase(ctx, path.join(root, '.claude'), 'project');

  return {
    harness: 'claude',
    harnessSetting: options.harness,
    root,
    contextWindow: options.contextWindow,
    budget: options.budget,
    budgetSource: options.budgetSource,
    includeUser: options.includeUser,
    failOn: options.failOn,
    rules: options.rules,
    docs: ctx.docs,
    rootFiles: ctx.rootFiles,
    assets: ctx.assets,
    structuralFindings: ctx.findings,
    notes: [],
  };
}

export function scanProject(input: ScanProjectInput): ScanResult {
  const model = buildScanModel(input);
  return analyzeModel(model);
}

/** Find path-scoped rules that load when Claude works on the given file. */
export function matchConditionalRules(model: ScanModel, targetFile: string): { file: LoadedFile; patterns: string[] }[] {
  const relative = toPosix(path.relative(model.root, path.resolve(model.root, targetFile)));
  const matches: { file: LoadedFile; patterns: string[] }[] = [];
  for (const file of model.rootFiles) {
    if (file.load !== 'conditional' || !file.paths) continue;
    const patterns = file.paths.filter((pattern) => matchGlob(pattern, relative));
    if (patterns.length > 0) matches.push({ file, patterns });
  }
  return matches;
}
