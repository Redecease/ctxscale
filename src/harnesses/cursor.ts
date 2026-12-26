import path from 'node:path';
import { parseFrontmatter, type FrontmatterValue } from '../core/frontmatter.js';
import { validateGlob } from '../core/glob.js';
import { harnessHint } from '../harness.js';
import { isFile, walkFiles } from '../fsutil.js';
import {
  addFinding,
  addInstruction,
  addNote,
  dirPattern,
  frontmatterLineOf,
  nestedNamedFiles,
  readText,
  showPath,
  type HarnessContext,
} from './loader.js';

function parseGlobs(value: FrontmatterValue | undefined): string[] {
  if (Array.isArray(value)) return value.map((item) => item.trim()).filter((item) => item.length > 0);
  if (typeof value === 'string') return value.split(',').map((item) => item.trim()).filter((item) => item.length > 0);
  return [];
}

export function buildCursor(ctx: HarnessContext): void {
  const root = path.resolve(ctx.root);
  const loadedLaunchAbs = new Set<string>();

  const legacy = path.join(root, '.cursorrules');
  if (isFile(legacy)) {
    addInstruction(ctx, { absPath: legacy, scope: 'project', kind: 'memory', launch: true });
    loadedLaunchAbs.add(legacy);
  }

  const rootAgents = path.join(root, 'AGENTS.md');
  if (isFile(rootAgents)) {
    addInstruction(ctx, { absPath: rootAgents, scope: 'project', kind: 'memory', launch: true });
    loadedLaunchAbs.add(rootAgents);
  }

  const rulesDir = path.join(root, '.cursor', 'rules');
  for (const abs of walkFiles(rulesDir, { suffix: '.mdc' })) {
    const shown = showPath(ctx, abs);
    const raw = readText(abs);
    const fm = parseFrontmatter(raw);

    if (fm.present && !fm.closed) {
      addFinding(ctx, {
        ruleId: 'harness/invalid-frontmatter',
        severity: 'warning',
        message: 'Cursor rule has malformed frontmatter (missing closing ---); its metadata cannot be read, so it is not counted automatically.',
        file: shown,
        line: 1,
        hint: 'Fix the YAML frontmatter (alwaysApply, globs, description) or recreate the rule in Cursor.',
      });
      continue;
    }
    if (!fm.present) {
      addFinding(ctx, {
        ruleId: 'harness/not-counted',
        severity: 'info',
        message: 'Cursor .mdc rule has no frontmatter; Cursor only applies rules with metadata automatically.',
        file: shown,
        line: 1,
        hint: 'Add frontmatter with alwaysApply: true or globs: to have the rule applied without @-mentioning it.',
      });
      continue;
    }

    const alwaysApply = fm.fields.alwaysApply === true || fm.fields.alwaysApply === 'true';
    const globs = parseGlobs(fm.fields.globs);
    const common = {
      absPath: abs,
      display: shown,
      kind: 'rule' as const,
      scope: 'rule' as const,
      raw,
      body: fm.body,
      lineOffset: fm.bodyStartLine - 1,
    };

    if (alwaysApply) {
      addInstruction(ctx, { ...common, launch: true });
      loadedLaunchAbs.add(abs);
      continue;
    }

    if (globs.length > 0) {
      for (const pattern of globs) {
        const error = validateGlob(pattern);
        if (error) {
          addFinding(ctx, {
            ruleId: 'harness/invalid-pattern',
            severity: 'warning',
            message: `globs pattern "${pattern}" is invalid (${error}) and matches no files.`,
            file: shown,
            line: frontmatterLineOf(fm, raw, pattern),
            hint: 'Fix the pattern or remove it from globs.',
          });
        }
      }
      addInstruction(ctx, { ...common, launch: false, paths: globs });
      continue;
    }

    addFinding(ctx, {
      ruleId: 'harness/not-counted',
      severity: 'info',
      message: 'Rule has no alwaysApply: true and no globs; Cursor loads it only when the agent chooses it or you @-mention it, so it is not counted in launch totals.',
      file: shown,
      line: 1,
      hint: 'Set alwaysApply: true if it must load every session, or add globs to attach it by file pattern.',
    });
  }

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

  if (ctx.rootFiles.length === 0) {
    addFinding(ctx, {
      ruleId: 'memory/no-instructions',
      severity: 'info',
      message: 'No Cursor rules, .cursorrules or AGENTS.md files were found at launch scope.',
      hint: harnessHint('memory/no-instructions', 'cursor'),
    });
  }

  addNote(ctx, 'Cursor modeling follows project rules: .cursor/rules/**/*.mdc plus root AGENTS.md and legacy .cursorrules. Plain .md files in .cursor/rules and user/team rules are not counted.');
}
