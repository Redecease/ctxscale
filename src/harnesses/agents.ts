import path from 'node:path';
import { chainFromProjectRoot, harnessHint } from '../harness.js';
import { isFile } from '../fsutil.js';
import { addFinding, addInstruction, addNote, type HarnessContext } from './loader.js';

/** Portable baseline for harnesses that read AGENTS.md from the project root to the working directory. */
export function buildAgents(ctx: HarnessContext): void {
  const root = path.resolve(ctx.root);
  for (const dir of chainFromProjectRoot(root)) {
    const abs = path.join(dir, 'AGENTS.md');
    if (isFile(abs)) addInstruction(ctx, { absPath: abs, scope: 'project', kind: 'memory', launch: true });
  }

  if (ctx.rootFiles.length === 0) {
    addFinding(ctx, {
      ruleId: 'memory/no-instructions',
      severity: 'info',
      message: 'No AGENTS.md instruction files were found from the project root to the working directory.',
      hint: harnessHint('memory/no-instructions', 'agents'),
    });
  }

  addNote(ctx, 'Portable mode counts only AGENTS.md files from the project root to the working directory. Use --harness codex, opencode, cursor, gemini or copilot for that harness\'s extra files and limits.');
}
