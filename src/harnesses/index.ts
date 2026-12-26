import type { HarnessId } from '../types.js';
import type { HarnessContext } from './loader.js';
import { buildAgents } from './agents.js';
import { buildCodex } from './codex.js';
import { buildCopilot } from './copilot.js';
import { buildCursor } from './cursor.js';
import { buildGemini } from './gemini.js';
import { buildOpenCode } from './opencode.js';

/** Populate a HarnessContext for every adapter except the Claude Code adapter (which lives in scanner.ts). */
export function buildHarnessContext(harness: Exclude<HarnessId, 'claude'>, ctx: HarnessContext): void {
  switch (harness) {
    case 'codex':
      buildCodex(ctx);
      break;
    case 'opencode':
      buildOpenCode(ctx);
      break;
    case 'cursor':
      buildCursor(ctx);
      break;
    case 'gemini':
      buildGemini(ctx);
      break;
    case 'copilot':
      buildCopilot(ctx);
      break;
    case 'agents':
      buildAgents(ctx);
      break;
  }
}
