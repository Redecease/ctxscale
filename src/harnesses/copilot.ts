import path from 'node:path';
import { parseFrontmatter, type FrontmatterValue } from '../core/frontmatter.js';
import { validateGlob } from '../core/glob.js';
import { harnessHint } from '../harness.js';
import { isFile, walkFiles } from '../fsutil.js';
import {
  addFinding,
  addInstruction,
  addNote,
  frontmatterLineOf,
  lineOf,
  readText,
  showPath,
  type HarnessContext,
} from './loader.js';

function parseApplyTo(value: FrontmatterValue | undefined): string[] {
  const raw = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return raw
    .flatMap((item) => item.split(','))
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function buildCopilot(ctx: HarnessContext): void {
  const root = path.resolve(ctx.root);

  const repoWide = path.join(root, '.github', 'copilot-instructions.md');
  if (isFile(repoWide)) {
    addInstruction(ctx, { absPath: repoWide, scope: 'project', kind: 'memory', launch: true });
  }

  const instructionsDir = path.join(root, '.github', 'instructions');
  for (const abs of walkFiles(instructionsDir, { suffix: '.instructions.md' })) {
    const shown = showPath(ctx, abs);
    const raw = readText(abs);
    const fm = parseFrontmatter(raw);

    if (fm.present && !fm.closed) {
      addFinding(ctx, {
        ruleId: 'harness/invalid-frontmatter',
        severity: 'warning',
        message: 'Path-specific instruction has malformed frontmatter (missing closing ---); it is not counted automatically.',
        file: shown,
        line: 1,
        hint: 'Fix the YAML frontmatter and include applyTo: "glob" (separate multiple patterns with commas).',
      });
      continue;
    }
    if (!fm.present) {
      addFinding(ctx, {
        ruleId: 'harness/invalid-frontmatter',
        severity: 'warning',
        message: 'Path-specific instruction has no applyTo frontmatter; GitHub Copilot requires applyTo, so ctxscale does not count it.',
        file: shown,
        line: 1,
        hint: 'Add YAML frontmatter with applyTo: "src/**/*.ts" at the top of the file.',
      });
      continue;
    }

    const patterns = parseApplyTo(fm.fields.applyTo);
    if (patterns.length === 0) {
      addFinding(ctx, {
        ruleId: 'harness/invalid-frontmatter',
        severity: 'warning',
        message: 'Path-specific instruction has no usable applyTo patterns, so ctxscale cannot match it to files and does not count it.',
        file: shown,
        line: lineOf(raw, 'applyTo'),
        hint: 'Set applyTo to a glob or comma-separated globs, such as "app/models/**/*.rb".',
      });
      continue;
    }

    for (const pattern of patterns) {
      const error = validateGlob(pattern);
      if (error) {
        addFinding(ctx, {
          ruleId: 'harness/invalid-pattern',
          severity: 'warning',
          message: `applyTo pattern "${pattern}" is invalid (${error}) and matches no files.`,
          file: shown,
          line: frontmatterLineOf(fm, raw, pattern),
          hint: 'Fix the glob pattern in applyTo.',
        });
      }
    }

    addInstruction(ctx, {
      absPath: abs,
      display: shown,
      kind: 'rule',
      scope: 'rule',
      launch: false,
      paths: patterns,
      raw,
      body: fm.body,
      lineOffset: fm.bodyStartLine - 1,
    });
  }

  // Agent instructions: root AGENTS.md, or a single root CLAUDE.md / GEMINI.md.
  const agents = path.join(root, 'AGENTS.md');
  const claude = path.join(root, 'CLAUDE.md');
  const gemini = path.join(root, 'GEMINI.md');
  if (isFile(agents)) {
    addInstruction(ctx, { absPath: agents, scope: 'project', kind: 'memory', launch: true });
    for (const alternative of [claude, gemini]) {
      if (!isFile(alternative)) continue;
      addFinding(ctx, {
        ruleId: 'harness/shadowed-file',
        severity: 'info',
        message: `${showPath(ctx, alternative)} is not counted because AGENTS.md is present; GitHub Copilot agent instructions use AGENTS.md at the repository root.`,
        file: showPath(ctx, alternative),
        line: 1,
        hint: 'Use one agent instructions file at the repository root.',
      });
    }
  } else if (isFile(claude)) {
    addInstruction(ctx, { absPath: claude, scope: 'project', kind: 'memory', launch: true });
    if (isFile(gemini)) {
      addFinding(ctx, {
        ruleId: 'harness/shadowed-file',
        severity: 'info',
        message: `${showPath(ctx, gemini)} is not counted because CLAUDE.md is present; Copilot agent instructions use a single CLAUDE.md or GEMINI.md at the repository root.`,
        file: showPath(ctx, gemini),
        line: 1,
        hint: 'Use one agent instructions file at the repository root.',
      });
    }
  } else if (isFile(gemini)) {
    addInstruction(ctx, { absPath: gemini, scope: 'project', kind: 'memory', launch: true });
  }

  if (ctx.rootFiles.length === 0) {
    addFinding(ctx, {
      ruleId: 'memory/no-instructions',
      severity: 'info',
      message: 'No GitHub Copilot instruction files were found at launch scope.',
      hint: harnessHint('memory/no-instructions', 'copilot'),
    });
  }

  addNote(ctx, 'Copilot modeling covers .github/copilot-instructions.md, .github/instructions/**/*.instructions.md and root AGENTS.md / CLAUDE.md / GEMINI.md. Nested AGENTS.md precedence is not counted yet.');
}
