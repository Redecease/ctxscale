import type { Asset, Finding, LintDoc, RuleMeta, Severity } from '../types.js';
import { columnAt, lineAt, oneLine } from './text.js';

export const RULE_CATALOG: RuleMeta[] = [
  {
    id: 'size/always-on-budget',
    group: 'size',
    severity: 'warning',
    title: 'Always-on context exceeds the budget',
    description:
      'Total launch load (instruction files, their imports and, for Claude Code, visible asset listings) is above the configured token budget. Above 2x the budget it becomes an error.',
    hint: 'Move path-specific guidance into path-scoped rules or on-demand skills, and keep only what every session needs.',
  },
  {
    id: 'size/file-lines',
    group: 'size',
    severity: 'warning',
    title: 'Instruction file is over 200 loaded lines',
    description: 'Anthropic recommends keeping each CLAUDE.md under 200 lines; ctxscale applies the same guideline to every adapter\'s instruction files.',
    hint: 'Move procedures into on-demand skills and file-specific guidance into path-scoped rules.',
  },
  {
    id: 'size/file-chars',
    group: 'size',
    severity: 'warning',
    title: 'Instruction file is at or above 40,000 loaded characters',
    description: "Claude Code's own /status size warning starts at 40,000 characters per file at launch.",
    hint: 'Trim content the agent can derive from the repository, or scope it to the files where it matters.',
  },
  {
    id: 'import/missing',
    group: 'import',
    severity: 'error',
    title: 'Imported file does not exist',
    description: 'An @path import points to a missing file, so the guidance never reaches the agent context.',
    hint: 'Fix the path (relative to the importing file, forward slashes on Windows) or remove the import.',
  },
  {
    id: 'import/cycle',
    group: 'import',
    severity: 'error',
    title: 'Import cycle detected',
    description: 'A file imports one of its own ancestors.',
    hint: 'Remove the circular import; keep imports as a tree.',
  },
  {
    id: 'import/depth-exceeded',
    group: 'import',
    severity: 'warning',
    title: 'Import is beyond the depth limit',
    description: 'The import chain is deeper than the harness expands (Claude Code: four hops; Gemini CLI: five levels by default).',
    hint: 'Inline the content, flatten the import chain, or reference the file by backticked path instead.',
  },
  {
    id: 'import/duplicate',
    group: 'import',
    severity: 'info',
    title: 'File is imported more than once',
    description: 'The same resolved file appears twice in one import tree. It is counted once.',
    hint: 'Remove the duplicate import.',
  },
  {
    id: 'import/external',
    group: 'import',
    severity: 'info',
    title: 'Import points outside the project',
    description: 'External imports in shared project files need interactive approval once per project.',
    hint: 'Keep project imports inside the repository, or use a user-scope CLAUDE.md for personal imports.',
  },
  {
    id: 'import/expensive',
    group: 'import',
    severity: 'info',
    title: 'Expensive import loads every session',
    description: 'A top-level import contributes more than 1,000 estimated tokens to the always-on context. Imports do not save context.',
    hint: 'If the content is procedural or path-specific, move it into a skill or a path-scoped rule.',
  },
  {
    id: 'memory/agents-md-ignored',
    group: 'memory',
    severity: 'warning',
    title: 'AGENTS.md is not loaded alongside CLAUDE.md',
    description: 'Claude Code reads AGENTS.md at launch only when no CLAUDE.md or CLAUDE.local.md exists in the working directory or above it.',
    hint: 'Import it with @AGENTS.md from CLAUDE.md, delete the duplicate, or set Project instructions to claude-md-and-agents-md.',
  },
  {
    id: 'memory/local-not-ignored',
    group: 'memory',
    severity: 'warning',
    title: 'CLAUDE.local.md is not gitignored',
    description: 'CLAUDE.local.md is meant for personal notes and should not be committed.',
    hint: 'Add CLAUDE.local.md to .gitignore.',
  },
  {
    id: 'memory/both-locations',
    group: 'memory',
    severity: 'info',
    title: 'Both CLAUDE.md and .claude/CLAUDE.md exist',
    description: 'Claude Code accepts either location in a directory. Keeping both makes it unclear which is canonical.',
    hint: 'Pick one canonical file per directory. ctxscale counts both when both are present.',
  },
  {
    id: 'memory/no-instructions',
    group: 'memory',
    severity: 'info',
    title: 'No instruction files found',
    description: 'No instruction files for the active harness were found at launch scope.',
    hint: 'Run /init in your harness, or write a short instruction file with build commands and conventions the agent cannot infer.',
  },
  {
    id: 'rules/invalid-frontmatter',
    group: 'rules',
    severity: 'warning',
    title: 'Rule frontmatter is invalid',
    description: 'Claude Code ignores malformed YAML frontmatter on a rule and loads it as always-on, without path scoping.',
    hint: 'Fix the frontmatter. Use a YAML list or comma-separated string for paths:.',
  },
  {
    id: 'rules/invalid-path-pattern',
    group: 'rules',
    severity: 'warning',
    title: 'Invalid path glob in rule',
    description: 'A paths: pattern cannot be parsed, so it matches no files. Other patterns in the same rule still work.',
    hint: 'Fix the bracket expression. To match a literal [, escape it: photos \\[2024/**',
  },
  {
    id: 'secret/exposed',
    group: 'secret',
    severity: 'error',
    title: 'Possible credential in always-on context',
    description: 'A token, key, private key block, or credential assignment appears in a file Claude reads at launch.',
    hint: 'Remove it, rotate the credential, and reference an environment variable by name instead.',
  },
  {
    id: 'content/vague',
    group: 'content',
    severity: 'info',
    title: 'Vague instruction',
    description: 'The instruction cannot be verified. Concrete, checkable rules such as an exact command or style work better than general advice.',
    hint: 'Replace it with the exact command, convention, or check you want the agent to follow.',
  },
  {
    id: 'content/duplicate',
    group: 'content',
    severity: 'warning',
    title: 'Duplicate instruction',
    description: 'Very similar lines appear more than once across always-on files, which wastes context and drifts over time.',
    hint: 'Keep the instruction in one canonical file.',
  },
  {
    id: 'content/contradiction',
    group: 'content',
    severity: 'warning',
    title: 'Contradictory instructions',
    description: 'Two always-on instructions disagree. When rules conflict, the model may follow either one arbitrarily.',
    hint: 'Remove one, or scope each instruction to the paths where it applies with path-scoped rules.',
  },
  {
    id: 'content/empty-file',
    group: 'content',
    severity: 'warning',
    title: 'Instruction file adds no context',
    description: 'The file is empty, comments-only, or frontmatter-only, so it adds 0 tokens.',
    hint: 'Delete it or add the instructions it is meant to carry.',
  },
  {
    id: 'assets/missing-description',
    group: 'assets',
    severity: 'warning',
    title: 'Skill, command, or agent has no description',
    description: 'Claude uses the description to decide when an asset is relevant. Without one it may never be invoked.',
    hint: 'Add a frontmatter description that says what the asset does and when to use it.',
  },
  {
    id: 'assets/invalid-frontmatter',
    group: 'assets',
    severity: 'warning',
    title: 'Asset frontmatter is invalid',
    description: 'Malformed frontmatter means Claude loads the asset with empty metadata.',
    hint: 'Fix the YAML frontmatter, starting with a quoted description.',
  },
  {
    id: 'assets/entry-too-long',
    group: 'assets',
    severity: 'warning',
    title: 'Asset listing entry is over 1,536 characters',
    description: "Claude Code caps each entry's combined listing text (name, description, when_to_use) at 1,536 characters.",
    hint: 'Shorten description and when_to_use; move detail into the body.',
  },
  {
    id: 'assets/body-large',
    group: 'assets',
    severity: 'info',
    title: 'Skill body is large for on-demand loading',
    description: 'The body is not loaded until the skill runs, but a large body crowds context when it does. Anthropic recommends keeping SKILL.md under 500 lines.',
    hint: 'Move reference material into supporting files that the skill reads only when needed.',
  },
  {
    id: 'harness/limit-reached',
    group: 'harness',
    severity: 'warning',
    title: 'Harness instruction limit reached',
    description:
      'The harness stops adding instruction files once a documented size limit is reached (for example Codex stops at project_doc_max_bytes, 32 KiB by default).',
    hint: 'Trim earlier files or raise the limit in the harness config, then run ctxscale again.',
  },
  {
    id: 'harness/shadowed-file',
    group: 'harness',
    severity: 'info',
    title: 'Instruction file is shadowed',
    description: 'A lower-priority instruction file exists at the same level but the active harness does not load it.',
    hint: 'Remove the unused file or keep one canonical instruction file at that level.',
  },
  {
    id: 'harness/invalid-frontmatter',
    group: 'harness',
    severity: 'warning',
    title: 'Harness-specific frontmatter is invalid',
    description: 'Frontmatter that controls whether a Cursor .mdc or Copilot .instructions.md rule loads cannot be parsed, so ctxscale cannot count the rule automatically.',
    hint: 'Fix the YAML frontmatter, especially alwaysApply, globs and description.',
  },
  {
    id: 'harness/invalid-pattern',
    group: 'harness',
    severity: 'warning',
    title: 'Invalid path pattern in harness rule',
    description: 'A glob pattern (Cursor globs or Copilot applyTo) cannot be parsed and matches no files.',
    hint: 'Fix the glob pattern, then run ctxscale trace on a file that should match.',
  },
  {
    id: 'harness/not-counted',
    group: 'harness',
    severity: 'info',
    title: 'Instruction is not counted automatically',
    description:
      'A rule or configured instruction is agent-requested, manual, missing, or a remote URL. ctxscale is local-only and does not count these in launch totals.',
    hint: 'Move it into an always-applied file if it belongs in context at launch. Remote URLs are never fetched.',
  },
  {
    id: 'harness/invalid-config',
    group: 'harness',
    severity: 'warning',
    title: 'Harness configuration could not be read',
    description: 'A harness config file (such as opencode.jsonc, Codex config.toml or Gemini settings.json) failed to parse; ctxscale fell back to defaults for that file.',
    hint: 'Fix the config syntax and run ctxscale again.',
  },
];

export const RULE_IDS = RULE_CATALOG.map((rule) => rule.id);
const RULE_BY_ID = new Map(RULE_CATALOG.map((rule) => [rule.id, rule]));

export function ruleMetadata(id: string): RuleMeta | undefined {
  return RULE_BY_ID.get(id);
}

export const SKILL_ENTRY_CHAR_CAP = 1536;

export function resolveRuleSeverity(
  id: string,
  overrides: Record<string, Severity | 'off'>,
  fallback?: Severity,
): Severity | 'off' {
  const meta = RULE_BY_ID.get(id);
  const group = meta?.group ?? id.split('/')[0] ?? '';
  const specific = overrides[id];
  if (specific !== undefined) return specific;
  const wildcard = overrides[`${group}/*`];
  if (wildcard !== undefined) return wildcard;
  return fallback ?? meta?.severity ?? 'warning';
}

/* -------------------------------------------------------------------------- */
/* Line helpers                                                               */
/* -------------------------------------------------------------------------- */

interface DocLine {
  raw: string;
  /** Inline code spans replaced with spaces. */
  noCode: string;
  /** 1-based original file line. */
  line: number;
  fenced: boolean;
}

function stripInlineCode(line: string): string {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`') {
      out += line[i];
      i++;
      continue;
    }
    let run = 0;
    while (line[i + run] === '`') run++;
    const fence = '`'.repeat(run);
    const close = line.indexOf(fence, i + run);
    if (close === -1) {
      out += line.slice(i);
      break;
    }
    out += ' '.repeat(close + run - i);
    i = close + run;
  }
  return out;
}

function docLines(doc: LintDoc): DocLine[] {
  const rawLines = doc.text.split('\n');
  const result: DocLine[] = [];
  let open: { char: string; length: number } | null = null;
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i] ?? '';
    const withoutIndent = raw.replace(/^\s{0,3}/, '');
    if (open) {
      const close = /^(`{3,}|~{3,})[ \t]*$/.exec(withoutIndent);
      if (close?.[1] && close[1][0] === open.char && close[1].length >= open.length) open = null;
      result.push({ raw, noCode: '', line: doc.lineOffset + i + 1, fenced: true });
      continue;
    }
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(withoutIndent);
    if (fence?.[1] && (fence[1][0] === '~' || !(fence[2] ?? '').includes('`'))) {
      open = { char: fence[1][0] ?? '`', length: fence[1].length };
      result.push({ raw, noCode: '', line: doc.lineOffset + i + 1, fenced: true });
      continue;
    }
    result.push({ raw, noCode: stripInlineCode(raw), line: doc.lineOffset + i + 1, fenced: false });
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Secrets                                                                    */
/* -------------------------------------------------------------------------- */

interface SecretPattern {
  name: string;
  regex: RegExp;
  validate?: (match: RegExpExecArray) => boolean;
}

const GENERIC_PLACEHOLDER = /^(?:your|my|example|sample|placeholder|changeme|change_me|change-me|dummy|fake|test|todo|redacted|insert|replace|xxx+$)/i;

const SECRET_PATTERNS: SecretPattern[] = [
  { name: 'Anthropic API key', regex: /sk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: 'API secret key', regex: /\bsk-(?!ant-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}\b/g },
  { name: 'GitHub token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
  { name: 'GitHub fine-grained token', regex: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g },
  { name: 'AWS access key', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { name: 'Slack token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'Stripe secret key', regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'private key block', regex: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/g },
  {
    name: 'credential assignment',
    regex: /\b(api[_-]?key|secret|password|passwd|token|access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*["']?([A-Za-z0-9_\-./+]{12,})["']?/gi,
    validate: (match) => {
      const value = match[2] ?? '';
      if (GENERIC_PLACEHOLDER.test(value)) return false;
      if (/(?:example|placeholder|redacted|changeme|your[_-])/i.test(value)) return false;
      if (!/[A-Za-z]/.test(value)) return false;
      if (/^(?:process|env|os|config|settings|variable|value|string|number|boolean)\.?/i.test(value)) return false;
      return true;
    },
  },
];

function lintSecrets(doc: LintDoc): Finding[] {
  const findings: Finding[] = [];
  const hitLines = new Set<number>();
  for (const pattern of SECRET_PATTERNS) {
    pattern.regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.regex.exec(doc.text)) !== null) {
      if (match[0].length === 0) {
        pattern.regex.lastIndex++;
        continue;
      }
      if (pattern.validate && !pattern.validate(match)) continue;
      const index = match.index;
      const lineInDoc = lineAt(doc.text, index);
      const line = doc.lineOffset + lineInDoc;
      const column = columnAt(doc.text, index);
      hitLines.add(line);
      findings.push({
        ruleId: 'secret/exposed',
        severity: 'error',
        message: `Possible ${pattern.name} in always-on context.`,
        file: doc.path,
        line,
        column,
        hint: 'Remove it, rotate the credential, and reference an environment variable by name instead.',
      });
    }
  }
  // Generic assignments on a line that already matched a specific token add noise.
  return findings.filter((finding, index, all) => {
    const isGeneric = finding.message === 'Possible credential assignment in always-on context.';
    if (!isGeneric) return true;
    return !all.some((other, j) => j !== index && other.line === finding.line && other.message !== finding.message);
  });
}

/* -------------------------------------------------------------------------- */
/* Vague instructions                                                         */
/* -------------------------------------------------------------------------- */

interface VaguePattern {
  regex: RegExp;
  hint: string;
  skipIfCode?: boolean;
}

const VAGUE_PATTERNS: VaguePattern[] = [
  {
    regex: /\b(?:write|keep|produce)\s+(?:the\s+)?(?:code\s+)?(?:clean|readable|maintainable|organized|tidy|high[- ]quality)\b/i,
    hint: "Replace with a concrete convention (for example: 'Use 2-space indentation' or a linter command).",
  },
  {
    regex: /\b(?:write|produce)\s+(?:high[- ]quality|good|quality)\s+code\b/i,
    hint: "Replace with a concrete convention Claude can check or a formatter command.",
  },
  {
    regex: /\bfollow\s+(?:the\s+)?(?:best\s+)?practices\b/i,
    hint: "Name the practice or point to a specific document with @path.",
  },
  {
    regex: /\bformat(?:ting)?\s+(?:the\s+)?code\s+(?:properly|correctly|nicely|consistently)\b/i,
    hint: "Name the formatter command (for example: 'Run `npm run format` before committing').",
  },
  {
    regex: /\btest\s+(?:your|the)\s+changes\b/i,
    hint: "Name the exact test command (for example: 'Run `npm test` before committing').",
    skipIfCode: true,
  },
  {
    regex: /\bwrite\s+(?:good|proper|comprehensive|thorough)\s+(?:tests|documentation|docs)\b/i,
    hint: "State what must be tested or documented, or which command checks it.",
    skipIfCode: true,
  },
  {
    regex: /\b(?:be\s+(?:careful|helpful|thorough|concise|accurate|mindful)|don'?t\s+break\s+anything)\b/i,
    hint: "State the action or check you want (for example: 'Run `npm test` before committing').",
    skipIfCode: true,
  },
  {
    regex: /\b(?:ensure|make\s+sure)\s+(?:that\s+)?(?:everything\s+)?works\b/i,
    hint: "Name the command or check that proves it works.",
    skipIfCode: true,
  },
];

function lintVague(doc: LintDoc): Finding[] {
  const findings: Finding[] = [];
  const lines = docLines(doc);
  let count = 0;
  for (const line of lines) {
    if (line.fenced || count >= 6) continue;
    if (line.raw.trim().length === 0) continue;
    for (const pattern of VAGUE_PATTERNS) {
      if (pattern.skipIfCode && line.raw.includes('`')) continue;
      const match = pattern.regex.exec(line.noCode);
      if (!match) continue;
      findings.push({
        ruleId: 'content/vague',
        severity: 'info',
        message: `Vague instruction: "${oneLine(line.raw.trim(), 90)}"`,
        file: doc.path,
        line: line.line,
        column: (match.index ?? 0) + 1,
        hint: pattern.hint,
      });
      count++;
      break;
    }
  }
  return findings;
}

/* -------------------------------------------------------------------------- */
/* Duplicate lines                                                            */
/* -------------------------------------------------------------------------- */

function normalizeInstruction(raw: string): string {
  let s = raw.trim();
  s = s.replace(/^>\s*/, '');
  s = s.replace(/^(?:[-*+]|\d+[.)])\s+/, '');
  s = s.replace(/\*\*|__|`/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/[.!;:,]+$/, '');
  return s.toLowerCase();
}

function lintDuplicates(docs: LintDoc[]): Finding[] {
  const findings: Finding[] = [];
  const firstSeen = new Map<string, { file: string; line: number }>();
  const alreadyFlagged = new Set<string>();
  for (const doc of docs) {
    for (const line of docLines(doc)) {
      if (line.fenced) continue;
      const trimmed = line.raw.trim();
      if (trimmed.length === 0) continue;
      if (trimmed.startsWith('#') || trimmed.startsWith('|')) continue;
      if (/^@\S+$/.test(trimmed)) continue;
      const norm = normalizeInstruction(line.raw);
      if (norm.length < 30) continue;
      const existing = firstSeen.get(norm);
      if (!existing) {
        firstSeen.set(norm, { file: doc.path, line: line.line });
        continue;
      }
      if (alreadyFlagged.has(norm)) continue;
      alreadyFlagged.add(norm);
      if (findings.length >= 20) continue;
      findings.push({
        ruleId: 'content/duplicate',
        severity: 'warning',
        message: `Duplicate instruction (first at ${existing.file}:${existing.line}): "${oneLine(trimmed, 80)}"`,
        file: doc.path,
        line: line.line,
        hint: 'Keep the instruction in one canonical file.',
      });
    }
  }
  return findings;
}

/* -------------------------------------------------------------------------- */
/* Contradictions                                                             */
/* -------------------------------------------------------------------------- */

type Polarity = 'pos' | 'neg';

interface DirectiveSpec {
  topic: string;
  value: string;
  polarity: Polarity;
  label: string;
}

interface Directive extends DirectiveSpec {
  file: string;
  line: number;
  order: number;
}

const NEG_START =
  /^(?:no|not|never|do not|don't|avoid|without|omit|drop|remove|stop using|forbid(?:den)?|banned|must not|should not|shouldn't)\b/;

function normalizeSpaceCount(value: string): string {
  const words: Record<string, string> = { two: '2', three: '3', four: '4' };
  return words[value.toLowerCase()] ?? value;
}

function stripDoubleNegation(clause: string): string {
  return clause
    .replace(/^(?:do not|don't|never)\s+(?:forget|fail)\s+to\s+/, '')
    .replace(/^not\s+only\s+/, '');
}

function clauseDirectives(rawClause: string): DirectiveSpec[] {
  const clause = stripDoubleNegation(rawClause);
  const out: DirectiveSpec[] = [];
  const negative = NEG_START.test(clause);

  // Package manager. Only package-management policy counts, not arbitrary script commands
  // such as "run pnpm generate" or "run npm test", which are common even when installs use another tool.
  if (negative) {
    const negManager =
      /^(?:no|not|never|avoid|without|do not|don't)\s+(?:use|using|install(?:ing)?(?:\s+with)?|touch)\s+(npm|pnpm|yarn|bun)\b/.exec(clause) ??
      /^(?:no|not|never|avoid|without|do not|don't)\s+(npm|pnpm|yarn|bun)\b/.exec(clause) ??
      /^(?:no|not|never|avoid|without|do not|don't)\s+run\s+(npm|pnpm|yarn|bun)\s+(?:install|i|ci|add|remove|uninstall)\b/.exec(clause);
    if (negManager?.[1]) {
      out.push({ topic: 'package-manager', value: negManager[1], polarity: 'neg', label: `package manager: ${negManager[1]} (forbidden)` });
    }
  } else {
    const pos =
      /\b(?:use|uses|using|prefer|prefers|always use|package manager(?: is|:)?)\s+(npm|pnpm|yarn|bun)\b/.exec(clause) ??
      /\b(?:install|installs|installing)\s+(?:dependencies\s+|packages\s+|everything\s+)?with\s+(npm|pnpm|yarn|bun)\b/.exec(clause) ??
      /\b(?:run|runs)\s+(npm|pnpm|yarn|bun)\s+(?:install|i|ci|add|remove|uninstall)\b/.exec(clause) ??
      /\b(npm|pnpm|yarn|bun)\s+(?:only|is\s+(?:the\s+)?(?:only\s+)?(?:allowed\s+)?package manager|for\s+(?:all\s+)?(?:installs|dependencies|package management))\b/.exec(clause);
    if (pos?.[1]) {
      out.push({ topic: 'package-manager', value: pos[1], polarity: 'pos', label: `package manager: ${pos[1]}` });
    }
  }

  // Quotes
  if (negative) {
    const neg = /^(?:no|not|never|avoid|without|do not|don't|forbid|ban)\b.*\b(single|double)\s+quotes?\b/.exec(clause);
    if (neg?.[1]) {
      out.push({ topic: 'quotes', value: neg[1], polarity: 'neg', label: `${neg[1]} quotes (forbidden)` });
    }
  } else {
    const pos =
      /\b(?:use|uses|prefer|prefers|enforce|standardize on|always use|stick to)\s+(single|double)\s+quotes?\b/.exec(clause) ??
      /\b(single|double)\s+quotes?\s+(?:only|always|everywhere|for\s+(?:all\s+)?strings)\b/.exec(clause);
    if (pos?.[1]) {
      out.push({ topic: 'quotes', value: pos[1], polarity: 'pos', label: `${pos[1]} quotes` });
    }
  }

  // Semicolons
  const semicolonNeg =
    /^(?:no|not|never|avoid|without|omit|drop|remove|do not|don't)\b.*\bsemicolons?\b/.exec(clause) ??
    /\bsemicolons?\s+(?:are\s+|must\s+be\s+|should\s+be\s+)?(?:not\s+(?:required|allowed|used)|never\s+used|forbidden|banned|omitted)\b/.exec(clause);
  if (semicolonNeg) {
    out.push({ topic: 'semicolons', value: 'semicolons', polarity: 'neg', label: 'semicolons: forbidden' });
  } else {
    const semicolonPos =
      /\b(?:use|require|requires|always use|include|keep|add|enforce)\s+semicolons?\b/.exec(clause) ??
      /\bsemicolons?\s+(?:are\s+|must\s+be\s+|should\s+be\s+)?(?:required|mandatory|always used|enforced)\b/.exec(clause) ??
      /\balways\s+(?:end|terminate)\s+(?:statements|lines)\s+with\s+semicolons?\b/.exec(clause);
    if (semicolonPos) {
      out.push({ topic: 'semicolons', value: 'semicolons', polarity: 'pos', label: 'semicolons: required' });
    }
  }

  // Indentation
  if (negative && /\btabs?\b/.test(clause) && /\b(?:use|indent|with|tabs?)\b/.test(clause)) {
    out.push({ topic: 'indentation', value: 'tabs', polarity: 'neg', label: 'indentation: tabs (forbidden)' });
  } else if (!negative) {
    const tabPos =
      /\b(?:use|indent with|indent using|indentation\s*(?::|=|with|using)?)\s*tabs?\b/.exec(clause) ??
      /\btabs?\s+(?:for\s+indentation|only|are required|for indents)\b/.exec(clause);
    if (tabPos) {
      out.push({ topic: 'indentation', value: 'tabs', polarity: 'pos', label: 'indentation: tabs' });
    }
    const spacePos =
      /\b(?:use|indent with|indent using|prefer|standardize on)\s+(\d+|two|three|four)\s+spaces?\b/.exec(clause) ??
      /\b(\d+|two|three|four)[-\s]+spaces?\s+(?:for\s+)?indent(?:ation)?\b/.exec(clause) ??
      /\b(\d+|two|three|four)\s+spaces?\s+(?:per|for)\s+(?:indent|level)\b/.exec(clause) ??
      /\bindent(?:ation)?\s*(?::|=|with|using)?\s*(\d+|two|three|four)\s+spaces?\b/.exec(clause);
    if (spacePos?.[1]) {
      const count = normalizeSpaceCount(spacePos[1]);
      out.push({ topic: 'indentation', value: `${count}-spaces`, polarity: 'pos', label: `indentation: ${count} spaces` });
    }
  }

  // Lockfile commit policy
  const lockNeg =
    /^(?:do not|don't|never|avoid|no|not|forbid)\b.*\b(?:commit|committing|include|check in|track)\b.*\b(?:lockfiles?|lock files?|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)\b/.exec(clause) ??
    /\blockfiles?\s+(?:must|should)\s+(?:not\s+be|never\s+be)\s+(?:committed|checked in|tracked)\b/.exec(clause);
  if (lockNeg) {
    out.push({ topic: 'lockfile', value: 'lockfile', polarity: 'neg', label: 'do not commit the lockfile' });
  } else {
    const lockPos =
      /\b(?:commit|include|check in|keep|track)\s+(?:the\s+)?(?:lockfiles?|lock files?|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)\b/.exec(clause) ??
      /\blockfiles?\s+(?:must|should)\s+be\s+(?:committed|checked in|tracked)\b/.exec(clause);
    if (lockPos) {
      out.push({ topic: 'lockfile', value: 'lockfile', polarity: 'pos', label: 'commit the lockfile' });
    }
  }

  // Test runner
  const TEST_RUNNERS = /\b(vitest|jest|pytest|mocha|ava|node:test|jasmine|playwright|cypress)\b/g;
  if (negative && /\b(?:use|using|run|tests?|runner|with|via)\b/.test(clause)) {
    const seen = new Set<string>();
    for (const match of clause.matchAll(TEST_RUNNERS)) {
      const runner = match[1] ?? '';
      if (seen.has(runner)) continue;
      seen.add(runner);
      out.push({ topic: 'test-runner', value: runner, polarity: 'neg', label: `test runner: ${runner} (forbidden)` });
    }
  } else if (!negative) {
    const pos =
      /\b(?:use|using|run|test runner(?: is|:)?|run tests? with|run tests? using|test(?:s|ing)? with|test(?:s|ing)? using|test(?:s|ing)? via)\s+(vitest|jest|pytest|mocha|ava|node:test|jasmine|playwright|cypress)\b/.exec(clause);
    if (pos?.[1]) {
      out.push({ topic: 'test-runner', value: pos[1], polarity: 'pos', label: `test runner: ${pos[1]}` });
    }
  }

  // Generic "always X" / "never X" pairs when no specific detector matched.
  if (out.length === 0) {
    const generic = /^(always|never)\s+(.{8,90})$/.exec(clause);
    if (generic?.[1] && generic[2]) {
      const phrase = generic[2].replace(/\s+/g, ' ').trim();
      out.push({
        topic: `generic:${phrase}`,
        value: phrase,
        polarity: generic[1] === 'always' ? 'pos' : 'neg',
        label: `${generic[1]} ${phrase}`,
      });
    }
  }

  return out;
}

function splitClauses(raw: string): string[] {
  let s = raw.trim();
  if (s.length === 0) return [];
  s = s.replace(/^>\s*/, '').replace(/^(?:[-*+]|\d+[.)])\s+/, '');
  s = s.replace(/[*_`]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length === 0) return [];
  return s
    .split(/(?:[.;]\s+)|(?:\s*,\s*)|(?:\s+[—–]\s+)|(?:\s+but\s+)/i)
    .map((part) =>
      part
        .replace(/^(?:and|or|so|then|also|plus)\s+/i, '')
        .replace(/[.!;:,]+$/, '')
        .trim()
        .toLowerCase(),
    )
    .filter((part) => part.length > 0);
}

function lintContradictions(docs: LintDoc[]): Finding[] {
  const directives: Directive[] = [];
  let order = 0;
  for (const doc of docs) {
    for (const line of docLines(doc)) {
      if (line.fenced) continue;
      if (line.raw.trim().startsWith('#')) continue;
      for (const clause of splitClauses(line.raw)) {
        for (const spec of clauseDirectives(clause)) {
          directives.push({ ...spec, file: doc.path, line: line.line, order: order++ });
        }
      }
    }
  }

  const byTopic = new Map<string, Directive[]>();
  for (const directive of directives) {
    const list = byTopic.get(directive.topic);
    if (list) list.push(directive);
    else byTopic.set(directive.topic, [directive]);
  }

  const findings: Finding[] = [];
  const seenPairs = new Set<string>();
  for (const [topic, list] of byTopic) {
    if (list.length < 2) continue;
    const generic = topic.startsWith('generic:');
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (!a || !b) continue;
        let conflict = false;
        if (generic) {
          conflict = a.polarity !== b.polarity && a.value === b.value;
        } else if (a.polarity === 'pos' && b.polarity === 'pos') {
          conflict = a.value !== b.value;
        } else if (a.polarity !== b.polarity) {
          conflict = a.value === b.value;
        }
        if (!conflict) continue;
        if (a.file === b.file && a.line === b.line && a.label === b.label) continue;
        if (a.value === b.value && a.polarity === b.polarity) continue;
        const key = `${topic}|${a.file}:${a.line}|${b.file}:${b.line}|${a.label}|${b.label}`;
        if (seenPairs.has(key)) continue;
        seenPairs.add(key);
        if (findings.length >= 20) return findings;
        findings.push({
          ruleId: 'content/contradiction',
          severity: 'warning',
          message: `"${a.label}" (${a.file}:${a.line}) conflicts with "${b.label}" (${b.file}:${b.line}).`,
          file: b.file,
          line: b.line,
          hint: 'Remove one, or scope each instruction to the paths where it applies with .claude/rules/ paths: frontmatter. Conflicting rules let Claude pick either one.',
        });
      }
    }
  }
  return findings;
}

/* -------------------------------------------------------------------------- */
/* Public content lint + asset lint                                           */
/* -------------------------------------------------------------------------- */

export function lintContent(docs: LintDoc[]): Finding[] {
  const launchDocs = docs.filter((doc) => doc.launch);
  const findings: Finding[] = [];

  for (const doc of launchDocs) {
    if (doc.tokens === 0) {
      findings.push({
        ruleId: 'content/empty-file',
        severity: 'warning',
        message: 'File adds 0 tokens to context (empty, comments-only, or frontmatter-only).',
        file: doc.path,
        line: doc.lineOffset + 1,
        hint: 'Delete it or add the instructions it is meant to carry.',
      });
    }
  }
  for (const doc of launchDocs) findings.push(...lintSecrets(doc));
  for (const doc of launchDocs) findings.push(...lintVague(doc));
  findings.push(...lintDuplicates(launchDocs));
  findings.push(...lintContradictions(launchDocs));
  return findings;
}

export function lintAssets(assets: Asset[]): Finding[] {
  const findings: Finding[] = [];
  for (const asset of assets) {
    if (asset.visible && !asset.hasDescription) {
      findings.push({
        ruleId: 'assets/missing-description',
        severity: asset.kind === 'command' ? 'info' : 'warning',
        message: `${asset.kind === 'skill' ? 'Skill' : asset.kind === 'agent' ? 'Agent' : 'Command'} "${asset.name}" has no description, so Claude may never invoke it.`,
        file: asset.path,
        line: 1,
        hint: `Add a frontmatter description that says what it does and when to use it.`,
      });
    }
    if (asset.visible && asset.combinedChars > SKILL_ENTRY_CHAR_CAP) {
      findings.push({
        ruleId: 'assets/entry-too-long',
        severity: 'warning',
        message: `Listing entry is ${asset.combinedChars.toLocaleString('en-US')} characters; Claude Code caps it at ${SKILL_ENTRY_CHAR_CAP.toLocaleString('en-US')}.`,
        file: asset.path,
        line: 1,
        hint: 'Shorten description and when_to_use; move detail into the body.',
      });
    }
    if (asset.kind === 'skill' && (asset.bodyLines > 500 || asset.bodyTokens > 5000)) {
      findings.push({
        ruleId: 'assets/body-large',
        severity: 'info',
        message: `Skill body is ${asset.bodyLines.toLocaleString('en-US')} lines (~${asset.bodyTokens.toLocaleString('en-US')} tokens). It loads when the skill is invoked.`,
        file: asset.path,
        line: 1,
        hint: 'Keep SKILL.md under 500 lines and move reference material into supporting files.',
      });
    }
  }
  return findings;
}
