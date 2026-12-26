import { TOOL_NAME, VERSION } from '../version.js';
import type {
  FailOn,
  Finding,
  RuleSetting,
  ScanCounts,
  ScanModel,
  ScanResult,
  ScanTotals,
  Severity,
} from '../types.js';
import { lintAssets, lintContent, resolveRuleSeverity, ruleMetadata } from './rules.js';
import { harnessHint } from '../harness.js';
import { countLoadedLines, estimateTokens, loadedChars, stripHtmlComments } from './text.js';

const SEVERITY_RANK: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function shouldFail(counts: ScanCounts, failOn: FailOn): boolean {
  if (failOn === 'none') return false;
  if (failOn === 'warning') return counts.error + counts.warning > 0;
  return counts.error > 0;
}

function hintFor(ruleId: string): string | undefined {
  return ruleMetadata(ruleId)?.hint;
}

function sizeFindings(model: ScanModel): Finding[] {
  const findings: Finding[] = [];
  const claude = model.harness === 'claude';
  for (const doc of model.docs) {
    if (!doc.launch) continue;
    if (doc.lines > 200) {
      findings.push({
        ruleId: 'size/file-lines',
        severity: 'warning',
        message: claude
          ? `File reaches ${doc.lines.toLocaleString('en-US')} loaded lines (Anthropic's target is under 200 per file).`
          : `File reaches ${doc.lines.toLocaleString('en-US')} loaded lines; keep instruction files under 200 lines.`,
        file: doc.path,
        line: 1,
        hint: hintFor('size/file-lines'),
      });
    }
    if (doc.chars >= 40_000) {
      findings.push({
        ruleId: 'size/file-chars',
        severity: 'warning',
        message: claude
          ? `File reaches ${doc.chars.toLocaleString('en-US')} loaded characters; Claude Code's own size warning starts at 40,000.`
          : `File reaches ${doc.chars.toLocaleString('en-US')} loaded characters; keep instruction files under 40,000 characters.`,
        file: doc.path,
        line: 1,
        hint: hintFor('size/file-chars'),
      });
    }
  }
  return findings;
}

function applyOverrides(findings: Finding[], overrides: Record<string, RuleSetting>): Finding[] {
  const out: Finding[] = [];
  for (const finding of findings) {
    const resolved = resolveRuleSeverity(finding.ruleId, overrides, finding.severity);
    if (resolved === 'off') continue;
    out.push({ ...finding, severity: resolved });
  }
  return out;
}

function sortFindings(findings: Finding[]): Finding[] {
  return findings
    .map((finding, index) => ({ finding, index }))
    .sort((a, b) => {
      const sev = SEVERITY_RANK[a.finding.severity] - SEVERITY_RANK[b.finding.severity];
      if (sev !== 0) return sev;
      if (a.finding.file !== b.finding.file) {
        if (a.finding.file === undefined) return -1;
        if (b.finding.file === undefined) return 1;
        return a.finding.file.localeCompare(b.finding.file);
      }
      const line = (a.finding.line ?? 0) - (b.finding.line ?? 0);
      if (line !== 0) return line;
      const rule = a.finding.ruleId.localeCompare(b.finding.ruleId);
      if (rule !== 0) return rule;
      return a.index - b.index;
    })
    .map((entry) => entry.finding);
}

function dedupeFindings(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const finding of findings) {
    const key = `${finding.ruleId}|${finding.file ?? ''}|${finding.line ?? ''}|${finding.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(finding);
  }
  return out;
}

export function analyzeModel(model: ScanModel): ScanResult {
  const launchFiles = model.rootFiles.filter((file) => file.load === 'launch');
  const conditionalFiles = model.rootFiles.filter((file) => file.load === 'conditional');

  const instructionTokens = launchFiles.reduce((sum, file) => sum + file.tokens, 0);
  const instructionChars = launchFiles.reduce((sum, file) => sum + file.chars, 0);
  const visibleAssets = model.assets.filter((asset) => asset.visible);
  const listingTokens = visibleAssets.reduce((sum, asset) => sum + asset.listingTokens, 0);
  const listingChars = visibleAssets.reduce((sum, asset) => sum + asset.listedChars, 0);
  const launchTokens = instructionTokens + listingTokens;
  const launchChars = instructionChars + listingChars;
  const onDemandTokens = model.assets.reduce((sum, asset) => sum + asset.bodyTokens, 0);
  const conditionalRuleTokens = conditionalFiles.reduce((sum, file) => sum + file.tokens, 0);

  const totals: ScanTotals = {
    launchTokens,
    instructionTokens,
    listingTokens,
    launchChars,
    launchPct: model.contextWindow > 0 ? (launchTokens / model.contextWindow) * 100 : 0,
    budgetPct: model.budget > 0 ? (launchTokens / model.budget) * 100 : 0,
    loadedFiles: launchFiles.length,
    conditionalRuleTokens,
    conditionalRuleCount: conditionalFiles.length,
    onDemandTokens,
    onDemandCount: model.assets.length,
    visibleListingCount: visibleAssets.length,
    hiddenAssetCount: model.assets.length - visibleAssets.length,
  };

  const rawFindings: Finding[] = [
    ...model.structuralFindings,
    ...sizeFindings(model),
    ...lintContent(model.docs),
    ...lintAssets(model.assets),
  ];

  if (model.budget > 0 && launchTokens > model.budget) {
    const overBy = launchTokens - model.budget;
    const ratio = launchTokens / model.budget;
    rawFindings.push({
      ruleId: 'size/always-on-budget',
      severity: ratio > 2 ? 'error' : 'warning',
      message: `Launch load is ${launchTokens.toLocaleString('en-US')} est. tokens: ${overBy.toLocaleString('en-US')} over the ${model.budget.toLocaleString('en-US')} token budget (${Math.round(totals.budgetPct)}%).`,
      hint: hintFor('size/always-on-budget'),
    });
  }

  let findings = dedupeFindings(applyOverrides(rawFindings, model.rules));
  if (model.harness !== 'claude') {
    findings = findings.map((finding) => {
      const hint = harnessHint(finding.ruleId, model.harness);
      return hint ? { ...finding, hint } : finding;
    });
  }
  findings = sortFindings(findings);
  const counts: ScanCounts = { error: 0, warning: 0, info: 0 };
  for (const finding of findings) counts[finding.severity]++;

  return {
    tool: TOOL_NAME,
    version: VERSION,
    harness: model.harness,
    root: model.root,
    generatedAt: new Date().toISOString(),
    options: {
      budget: model.budget,
      budgetSource: model.budgetSource,
      contextWindow: model.contextWindow,
      includeUser: model.includeUser,
      failOn: model.failOn,
      harness: model.harnessSetting,
      rules: model.rules,
    },
    status: shouldFail(counts, model.failOn) ? 'fail' : 'pass',
    totals,
    counts,
    files: model.rootFiles,
    assets: model.assets,
    findings,
    notes: [...model.notes],
  };
}

/**
 * Lint a single pasted instruction document with the same content rules the CLI uses.
 * Used by the browser demo and available for editor integrations. No filesystem access.
 */
export function lintText(
  text: string,
  options: { path?: string; lineOffset?: number; launch?: boolean } = {},
): Finding[] {
  const comments = stripHtmlComments(text);
  const docs = [
    {
      path: options.path ?? 'CLAUDE.md',
      kind: 'memory' as const,
      scope: 'project' as const,
      launch: options.launch ?? true,
      lineOffset: options.lineOffset ?? 0,
      text: comments.text,
      tokens: estimateTokens(comments.text),
      chars: loadedChars(comments.text),
      lines: countLoadedLines(comments.text),
    },
  ];
  return sortFindings(lintContent(docs));
}
