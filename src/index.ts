export { VERSION, TOOL_NAME } from './version.js';
export type {
  Asset,
  Config,
  FailOn,
  Finding,
  HarnessId,
  HarnessSetting,
  ImportNode,
  LintDoc,
  LoadedFile,
  OutputFormat,
  ResolvedOptions,
  RuleMeta,
  RuleSetting,
  ScanCounts,
  ScanModel,
  ScanResult,
  ScanTotals,
  Scope,
  Severity,
  TraceResult,
} from './types.js';
export { analyzeModel, lintText, shouldFail } from './core/analyze.js';
export { RULE_CATALOG, RULE_IDS, ruleMetadata, resolveRuleSeverity, lintContent, lintAssets } from './core/rules.js';
export { parseFrontmatter } from './core/frontmatter.js';
export { matchGlob, validateGlob, expandBraces, anyGlobMatch } from './core/glob.js';
export { parseImports, looksLikeFilePath } from './core/imports.js';
export {
  countLoadedLines,
  estimateTokens,
  stripHtmlComments,
  findCodeRanges,
  maskCode,
} from './core/text.js';
export {
  HARNESS_IDS,
  HARNESS_SETTINGS,
  HARNESS_INFO,
  harnessLabel,
  detectHarness,
  resolveHarnessId,
  isHarnessId,
  isHarnessSetting,
  findProjectRoot,
  chainFromProjectRoot,
  type HarnessInfo,
} from './harness.js';
export { parseJsonc } from './harnesses/loader.js';
export { parseCodexConfig } from './harnesses/codex.js';
export { scanProject, buildScanModel, matchConditionalRules, chainDirs, type ScanProjectInput } from './scanner.js';
export { traceProject, type TraceProjectInput } from './trace.js';
export { initProject, type InitResult } from './init.js';
export { loadConfig, resolveOptions, validateConfig, CtxscaleError, DEFAULT_BUDGET, DEFAULT_CONTEXT_WINDOW, CONFIG_FILENAME } from './config.js';
export { renderPretty, renderMarkdown, renderGithub, renderTracePretty, type PrettyOptions } from './report.js';
export { renderHtmlReport } from './report-html.js';
export { runCli, helpText, parseArgs, type CliIO } from './cli.js';
