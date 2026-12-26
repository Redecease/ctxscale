export type Severity = 'error' | 'warning' | 'info';
export type RuleSetting = Severity | 'off';
export type FailOn = 'error' | 'warning' | 'none';
export type OutputFormat = 'pretty' | 'json' | 'markdown' | 'github';
export type HarnessId = 'claude' | 'codex' | 'opencode' | 'cursor' | 'gemini' | 'copilot' | 'agents';
export type HarnessSetting = 'auto' | HarnessId;
export type Scope = 'user' | 'project' | 'local' | 'rule' | 'user-rule';
export type LoadMode = 'launch' | 'conditional';

export interface RuleMeta {
  id: string;
  group: string;
  severity: Severity;
  title: string;
  description: string;
  hint: string;
}

export interface ImportNode {
  /** Path as written in the import, without the leading @. */
  specifier: string;
  /** Display path of the resolved file, when it exists. */
  path?: string;
  status: 'loaded' | 'missing' | 'cycle' | 'duplicate' | 'depth-limit';
  depth: number;
  line: number;
  external?: boolean;
  /** Tokens for this file and everything it imports. */
  tokens: number;
  /** Characters for this file and everything it imports. */
  chars: number;
  ownTokens?: number;
  ownChars?: number;
  ownLines?: number;
  children: ImportNode[];
}

export interface LoadedFile {
  /** Display path: relative to the project root with forward slashes, ~/... or absolute. */
  path: string;
  kind: 'memory' | 'rule';
  scope: Scope;
  load: LoadMode;
  /** Glob patterns when load is "conditional". */
  paths?: string[];
  /** Estimated tokens for this file plus every import it loads. */
  tokens: number;
  /** Context characters for this file plus every import it loads. */
  chars: number;
  /** Estimated tokens for this file alone, excluding imports. */
  ownTokens: number;
  /** Context characters for this file alone, excluding imports and stripped comments. */
  ownChars: number;
  /** Lines of this file that reach Claude's context (comments/frontmatter excluded). */
  ownLines: number;
  rawChars: number;
  /** Characters removed before the file reaches Claude (comments, rule frontmatter). */
  strippedChars: number;
  imports: ImportNode[];
  note?: string;
}

export interface Asset {
  kind: 'skill' | 'command' | 'agent';
  name: string;
  path: string;
  scope: 'user' | 'project';
  description: string;
  whenToUse: string;
  /** False when disable-model-invocation is true, so the asset is not listed to Claude. */
  visible: boolean;
  /** Characters this entry contributes to Claude's listing, after the per-entry cap. */
  listedChars: number;
  /** Name + description + when_to_use, before the cap. */
  combinedChars: number;
  listingTokens: number;
  bodyTokens: number;
  bodyLines: number;
  bodyChars: number;
  hasDescription: boolean;
}

export interface Finding {
  ruleId: string;
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
  column?: number;
  hint?: string;
}

export interface ScanTotals {
  /** Always-on instruction files plus visible asset listings. */
  launchTokens: number;
  /** Always-on instruction files only (includes resolved imports). */
  instructionTokens: number;
  listingTokens: number;
  launchChars: number;
  /** launchTokens as a percentage of the context window. */
  launchPct: number;
  /** launchTokens as a percentage of the configured budget (0 when budget is disabled). */
  budgetPct: number;
  loadedFiles: number;
  conditionalRuleTokens: number;
  conditionalRuleCount: number;
  onDemandTokens: number;
  onDemandCount: number;
  visibleListingCount: number;
  hiddenAssetCount: number;
}

export interface ScanCounts {
  error: number;
  warning: number;
  info: number;
}

export interface ResolvedOptions {
  budget: number;
  budgetSource: 'default' | 'flag' | 'config';
  contextWindow: number;
  includeUser: boolean;
  failOn: FailOn;
  /** Requested harness setting. The resolved harness is on ScanResult.harness. */
  harness: HarnessSetting;
  rules: Record<string, RuleSetting>;
}

export interface ScanResult {
  tool: 'ctxscale';
  version: string;
  /** Harness whose documented loading behavior was measured. */
  harness: HarnessId;
  root: string;
  generatedAt: string;
  options: ResolvedOptions;
  status: 'pass' | 'fail';
  totals: ScanTotals;
  counts: ScanCounts;
  files: LoadedFile[];
  assets: Asset[];
  findings: Finding[];
  notes: string[];
}

export interface Config {
  budget?: number;
  contextWindow?: number;
  failOn?: FailOn;
  harness?: HarnessSetting;
  rules?: Record<string, RuleSetting>;
  includeUser?: boolean;
}

export interface TraceResult {
  tool: 'ctxscale';
  version: string;
  harness: HarnessId;
  root: string;
  file: string;
  generatedAt: string;
  contextWindow: number;
  baseTokens: number;
  addedTokens: number;
  totalTokens: number;
  totalPct: number;
  baseFiles: { path: string; tokens: number }[];
  added: { path: string; tokens: number; ownTokens: number; patterns: string[] }[];
  notes: string[];
}

/** In-memory document passed to content lint rules. */
export interface LintDoc {
  path: string;
  kind: 'memory' | 'rule';
  scope: Scope;
  /** True when the document (or the rule that imports it) loads at session start. */
  launch: boolean;
  /** Add to 0-based lintText line numbers to get 1-based lines in the original file. */
  lineOffset: number;
  /** Loaded content: comments stripped, rule frontmatter stripped, newlines preserved. */
  text: string;
  tokens: number;
  chars: number;
  lines: number;
}

export interface ScanModel {
  harness: HarnessId;
  harnessSetting: HarnessSetting;
  root: string;
  contextWindow: number;
  budget: number;
  budgetSource: 'default' | 'flag' | 'config';
  includeUser: boolean;
  failOn: FailOn;
  rules: Record<string, RuleSetting>;
  docs: LintDoc[];
  rootFiles: LoadedFile[];
  assets: Asset[];
  structuralFindings: Finding[];
  notes: string[];
}
