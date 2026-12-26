import path from 'node:path';
import type { TraceResult } from './types.js';
import { analyzeModel } from './core/analyze.js';
import { toPosix } from './fsutil.js';
import { harnessLabel } from './harness.js';
import { buildScanModel, matchConditionalRules, type ScanProjectInput } from './scanner.js';
import { TOOL_NAME, VERSION } from './version.js';

export interface TraceProjectInput extends ScanProjectInput {
  /** File Claude will touch, relative to root (or absolute). */
  file: string;
}

export function traceProject(input: TraceProjectInput): TraceResult {
  const model = buildScanModel(input);
  const result = analyzeModel(model);
  const matches = matchConditionalRules(model, input.file);
  const relative = toPosix(path.relative(model.root, path.resolve(model.root, input.file)));

  const baseFiles = model.rootFiles
    .filter((file) => file.load === 'launch')
    .map((file) => ({ path: file.path, tokens: file.tokens }));
  const listingLabel = `Asset listing (${result.totals.visibleListingCount} visible)`;
  if (result.totals.listingTokens > 0) {
    baseFiles.push({ path: listingLabel, tokens: result.totals.listingTokens });
  }

  const added = matches.map((match) => ({
    path: match.file.path,
    tokens: match.file.tokens,
    ownTokens: match.file.ownTokens,
    patterns: match.patterns,
  }));
  const baseTokens = result.totals.launchTokens;
  const addedTokens = added.reduce((sum, item) => sum + item.tokens, 0);
  const totalTokens = baseTokens + addedTokens;

  const harnessNote =
    model.harness === 'claude'
      ? "Excludes Claude Code's system prompt, built-in tools, MCP servers, auto memory and the conversation itself."
      : model.harness === 'agents'
        ? "Excludes the harness's system prompt, built-in tool schemas, MCP servers, memories and the conversation itself."
        : `Excludes ${harnessLabel(model.harness)}'s system prompt, built-in tool schemas, MCP servers, memories and the conversation itself.`;
  const notes = [harnessNote, ...model.notes];
  if (!model.includeUser) notes.push('User scope not included; pass --user to include global instruction files.');

  return {
    tool: TOOL_NAME,
    version: VERSION,
    harness: model.harness,
    root: model.root,
    file: relative,
    generatedAt: new Date().toISOString(),
    contextWindow: model.contextWindow,
    baseTokens,
    addedTokens,
    totalTokens,
    totalPct: model.contextWindow > 0 ? (totalTokens / model.contextWindow) * 100 : 0,
    baseFiles,
    added,
    notes,
  };
}
