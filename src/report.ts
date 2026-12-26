import type { Finding, HarnessId, ImportNode, ScanResult, Severity, TraceResult } from './types.js';
import { harnessLabel } from './harness.js';

export interface PrettyOptions {
  color?: boolean;
}

const WIDTH = 74;

function num(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function pct(value: number, digits = 1): string {
  return `${value.toFixed(digits)}%`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}

function visibleLength(text: string): number {
  return text.replace(/\x1b\[[0-9;]*m/g, '').length;
}

function truncateEnd(text: string, width: number): string {
  if (text.length <= width) return text;
  if (width <= 1) return '…';
  return `${text.slice(0, width - 1)}…`;
}

function truncateStart(text: string, width: number): string {
  if (text.length <= width) return text;
  if (width <= 1) return '…';
  return `…${text.slice(text.length - (width - 1))}`;
}

function padEndVisible(text: string, width: number): string {
  const length = visibleLength(text);
  return length >= width ? text : text + ' '.repeat(width - length);
}

function padStartVisible(text: string, width: number): string {
  const length = visibleLength(text);
  return length >= width ? text : ' '.repeat(width - length) + text;
}

function wrap(text: string, width: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (current.length === 0) {
      if (word.length <= width) current = word;
      else {
        lines.push(word.slice(0, width));
        let rest = word.slice(width);
        while (rest.length > width) {
          lines.push(rest.slice(0, width));
          rest = rest.slice(width);
        }
        current = rest;
      }
      continue;
    }
    if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      if (word.length <= width) current = word;
      else {
        lines.push(word.slice(0, width));
        let rest = word.slice(width);
        while (rest.length > width) {
          lines.push(rest.slice(0, width));
          rest = rest.slice(width);
        }
        current = rest;
      }
    }
  }
  if (current.length > 0) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

interface Style {
  red: (text: string) => string;
  yellow: (text: string) => string;
  green: (text: string) => string;
  cyan: (text: string) => string;
  dim: (text: string) => string;
  bold: (text: string) => string;
  magenta: (text: string) => string;
}

function createStyle(color: boolean): Style {
  const wrap = (code: string) => (text: string) => (color ? `\x1b[${code}m${text}\x1b[0m` : text);
  return {
    red: wrap('31'),
    yellow: wrap('33'),
    green: wrap('32'),
    cyan: wrap('36'),
    dim: wrap('2'),
    bold: wrap('1'),
    magenta: wrap('35'),
  };
}

function severityStyle(style: Style, severity: Severity): (text: string) => string {
  if (severity === 'error') return style.red;
  if (severity === 'warning') return style.yellow;
  return style.cyan;
}

function location(finding: Finding): string {
  if (!finding.file) return '';
  let out = finding.file;
  if (finding.line !== undefined) {
    out += `:${finding.line}`;
    if (finding.column !== undefined) out += `:${finding.column}`;
  }
  return out;
}

function renderImportTree(imports: ImportNode[], depth: number, style: Style, total: number, out: string[]): void {
  for (const node of imports) {
    const indent = '  '.repeat(depth + 1);
    let label = `${indent}↳ @${node.specifier}`;
    let right = '';
    let colored = false;
    if (node.status === 'loaded') {
      if (node.path && node.path !== node.specifier.replace(/\\ /g, ' ')) label += ` → ${node.path}`;
      if (node.external) label += ' (external)';
      right = num(node.tokens);
    } else if (node.status === 'missing') {
      right = 'missing';
      colored = true;
    } else if (node.status === 'cycle') {
      right = 'cycle';
      colored = true;
    } else if (node.status === 'duplicate') {
      right = 'already loaded';
    } else {
      right = 'beyond 4 hops';
    }
    const labelWidth = WIDTH - 15;
    let name = truncateEnd(label, labelWidth);
    if (colored) name = style.red(name);
    const line = node.status === 'loaded'
      ? `${padEndVisible(name, labelWidth)}${padStartVisible(right, 8)} ${padStartVisible(total > 0 ? pct((node.tokens / total) * 100) : '—', 6)}`
      : `${padEndVisible(name, labelWidth)}${padStartVisible(right, 8)} ${padStartVisible('', 6)}`;
    out.push(`  ${line}`);
    if (node.children.length > 0) renderImportTree(node.children, depth + 1, style, total, out);
  }
}

function sectionTitle(title: string, style: Style): string {
  return `  ${style.bold(title.toUpperCase())}`;
}

function ruleLine(style: Style): string {
  return `  ${style.dim('─'.repeat(WIDTH))}`;
}

function estimateNote(harness: HarnessId): string {
  return harness === 'claude'
    ? "est. tokens = chars ÷ 4, not Anthropic's tokenizer · not affiliated with Anthropic"
    : "est. tokens = chars ÷ 4, not the provider's tokenizer · independent project";
}

export function renderPretty(result: ScanResult, options: PrettyOptions = {}): string {
  const style = createStyle(options.color ?? false);
  const out: string[] = [];
  const totals = result.totals;
  const scope = result.options.includeUser ? 'project + user scope' : 'project scope';
  const rootDisplay = truncateStart(result.root, WIDTH - 10);

  out.push('');
  out.push(`  ${style.bold('ctxscale')} ${style.dim(result.version)}  ${style.dim('·')}  ${harnessLabel(result.harness)}  ${style.dim('·')}  ${scope}`);
  out.push(`  ${style.dim(rootDisplay)}`);
  out.push('');

  // Budget gauge
  const budgetEnabled = result.options.budget > 0;
  const ratio = budgetEnabled ? Math.min(1, totals.launchTokens / result.options.budget) : 0;
  const barWidth = 28;
  const filled = Math.round(ratio * barWidth);
  const overBudget = budgetEnabled && totals.launchTokens > result.options.budget;
  const barColor = overBudget ? style.red : ratio >= 0.8 ? style.yellow : style.green;
  const bar = barColor('█'.repeat(filled)) + style.dim('░'.repeat(Math.max(0, barWidth - filled)));
  out.push(sectionTitle('Context budget', style));
  if (budgetEnabled) {
    out.push(
      `  ${bar}  ${style.bold(num(totals.launchTokens))} ${style.dim('/')} ${num(result.options.budget)} est. tokens  ${style.dim(`(${Math.round(totals.budgetPct)}%)`)}`,
    );
  } else {
    out.push(`  ${style.bold(num(totals.launchTokens))} est. tokens  ${style.dim('(budget disabled)')}`);
  }
  const metaParts = [
    `${pct(totals.launchPct, 2)} of the ${num(result.options.contextWindow)}-token window`,
    `${totals.loadedFiles} ${plural(totals.loadedFiles, 'file')} at launch`,
  ];
  if (totals.visibleListingCount > 0) metaParts.push(`${totals.visibleListingCount} listed ${plural(totals.visibleListingCount, 'asset')}`);
  out.push(`  ${style.dim(metaParts.join(' · '))}`);
  out.push('');

  // Always-on table
  out.push(sectionTitle('Always on at launch', style));
  const labelWidth = WIDTH - 15;
  out.push(`  ${padEndVisible(style.dim('file'), labelWidth)}${padStartVisible(style.dim('tokens'), 8)} ${padStartVisible(style.dim('share'), 6)}`);
  const launchFiles = result.files.filter((file) => file.load === 'launch');
  if (launchFiles.length === 0 && totals.listingTokens === 0) {
    out.push(`  ${style.dim('(nothing loads at launch)')}`);
  }
  for (const file of launchFiles) {
    const scopeTag = file.scope === 'user' || file.scope === 'user-rule' ? ' (user)' : file.scope === 'local' ? ' (local)' : '';
    const label = truncateStart(`${file.path}${scopeTag}`, labelWidth);
    const share = totals.launchTokens > 0 ? pct((file.tokens / totals.launchTokens) * 100) : '—';
    out.push(`  ${padEndVisible(label, labelWidth)}${padStartVisible(num(file.tokens), 8)} ${padStartVisible(share, 6)}`);
    if (file.imports.length > 0) renderImportTree(file.imports, 0, style, totals.launchTokens, out);
  }
  if (totals.listingTokens > 0) {
    const label = truncateStart(`Asset listing (${totals.visibleListingCount} visible)`, labelWidth);
    const share = totals.launchTokens > 0 ? pct((totals.listingTokens / totals.launchTokens) * 100) : '—';
    out.push(`  ${padEndVisible(label, labelWidth)}${padStartVisible(num(totals.listingTokens), 8)} ${padStartVisible(share, 6)}`);
  }
  out.push('');

  // On demand: conditional rules + assets
  const conditional = result.files.filter((file) => file.load === 'conditional');
  const hasAssets = result.assets.length > 0;
  if (conditional.length > 0 || hasAssets) {
    out.push(sectionTitle('On demand', style));
    if (conditional.length > 0) {
      out.push(`  ${style.dim(`Path-scoped rules (${conditional.length}) — load only when a matching file is touched`)}`);
      for (const file of conditional) {
        const patterns = (file.paths ?? []).join(', ');
        const label = truncateStart(file.path, 32);
        // 4 indent + 32 label + 2 gap + 10 tokens + 2 gap + 24 pattern = 74 columns
        out.push(`    ${padEndVisible(label, 32)}  ${padStartVisible(`~${num(file.tokens)} tok`, 10)}  ${style.dim(`when: ${truncateEnd(patterns, 24)}`)}`);
      }
    }
    if (hasAssets) {
      const hiddenNote = totals.hiddenAssetCount > 0 ? `, ${totals.hiddenAssetCount} hidden` : '';
      out.push(`  ${style.dim(`Assets (${totals.visibleListingCount} listed${hiddenNote}) — bodies load only when invoked`)}`);
      const shown = result.assets.slice(0, 20);
      for (const asset of shown) {
        const kind = asset.kind.padEnd(7);
        const name = truncateEnd(asset.name, 20);
        const hidden = asset.visible ? '' : '  · hidden';
        const listing = asset.visible ? `listing ~${num(asset.listingTokens)} tok` : 'not listed';
        const body = `~${num(asset.bodyTokens)} tok when invoked`;
        out.push(`    ${style.dim(kind)} ${padEndVisible(name, 20)}  ${style.dim(`${truncateEnd(listing, 22)}  ·  ${body}${hidden}`)}`);
      }
      if (result.assets.length > shown.length) {
        out.push(`    ${style.dim(`… and ${result.assets.length - shown.length} more (use --format json for all)`)}`);
      }
    }
    out.push('');
  }

  // Findings
  out.push(sectionTitle('Findings', style));
  out.push(ruleLine(style));
  if (result.findings.length === 0) {
    out.push(`  ${style.green('✓')} No issues found.`);
  } else {
    for (const finding of result.findings) {
      const paint = severityStyle(style, finding.severity);
      const badge = paint(finding.severity.toUpperCase().padEnd(7));
      const loc = location(finding);
      const head = `${badge} ${style.magenta(finding.ruleId)}${loc ? `  ${style.dim(loc)}` : ''}`;
      out.push(`  ${head}`);
      for (const line of wrap(finding.message, WIDTH - 9)) out.push(`         ${line}`);
      if (finding.hint) {
        const wrapped = wrap(finding.hint, WIDTH - 16);
        wrapped.forEach((line, index) => {
          const prefix = index === 0 ? 'fix: ' : '     ';
          out.push(`         ${style.dim(`${prefix}${line}`)}`);
        });
      }
      out.push('');
    }
    if (out[out.length - 1] === '') out.pop();
  }
  out.push('');
  out.push(ruleLine(style));

  // Verdict
  const counts = result.counts;
  const summary = `${counts.error} ${plural(counts.error, 'error')}, ${counts.warning} ${plural(counts.warning, 'warning')}, ${counts.info} info`;
  if (result.status === 'pass') {
    out.push(`  ${style.green('PASS')}  ${summary}${result.options.failOn === 'none' ? style.dim('  (fail-on: none)') : ''}`);
  } else {
    out.push(`  ${style.red('FAIL')}  ${summary}  ${style.dim(`(fail-on: ${result.options.failOn})`)}`);
  }
  out.push(`  ${style.dim(estimateNote(result.harness))}`);
  out.push('');
  return out.join('\n');
}

function mdEscape(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function mdCode(text: string): string {
  return `\`${text.replace(/`/g, "'")}\``;
}

export function renderMarkdown(result: ScanResult): string {
  const totals = result.totals;
  const lines: string[] = [];
  lines.push(`# ctxscale report: ${result.status === 'pass' ? 'PASS' : 'FAIL'}`);
  lines.push('');
  const counts = result.counts;
  lines.push(`**${counts.error} ${plural(counts.error, 'error')} · ${counts.warning} ${plural(counts.warning, 'warning')} · ${counts.info} info**`);
  lines.push('');
  lines.push('| Metric | Value |');
  lines.push('| --- | --- |');
  lines.push(`| Harness | ${harnessLabel(result.harness)} (\`${result.harness}\`) |`);
  lines.push(`| Launch load | **${num(totals.launchTokens)} est. tokens** (${pct(totals.launchPct, 2)} of ${num(result.options.contextWindow)} window) |`);
  lines.push(
    `| Budget | ${result.options.budget > 0 ? `${num(result.options.budget)} tokens (${Math.round(totals.budgetPct)}% used)` : 'disabled'} |`,
  );
  lines.push(`| Instruction files | ${totals.loadedFiles} at launch · ${num(totals.instructionTokens)} tokens · ${num(totals.conditionalRuleCount)} path-scoped |`);
  lines.push(`| Asset listing | ${num(totals.listingTokens)} tokens · ${totals.visibleListingCount} visible · ${totals.hiddenAssetCount} hidden |`);
  lines.push(`| On-demand bodies | ${num(totals.onDemandTokens)} tokens across ${totals.onDemandCount} assets |`);
  lines.push('');

  lines.push('## Always on at launch');
  lines.push('');
  const launchFiles = result.files.filter((file) => file.load === 'launch');
  if (launchFiles.length === 0 && totals.listingTokens === 0) {
    lines.push('_Nothing loads at launch._');
  } else {
    lines.push('| File | Est. tokens | Share |');
    lines.push('| --- | ---: | ---: |');
    const addImportRows = (nodes: ImportNode[], depth: number): void => {
      for (const node of nodes) {
        const indent = '&nbsp;&nbsp;'.repeat(depth) + '↳ ';
        const status =
          node.status === 'loaded'
            ? `${mdCode(`@${node.specifier}`)}${node.path && node.path !== node.specifier ? ` → ${mdCode(node.path)}` : ''}${node.external ? ' _(external)_' : ''}`
            : `${mdCode(`@${node.specifier}`)} _(${node.status === 'duplicate' ? 'already loaded' : node.status === 'depth-limit' ? 'beyond 4 hops' : node.status})_`;
        const tokens = node.status === 'loaded' ? num(node.tokens) : '—';
        const share = node.status === 'loaded' && totals.launchTokens > 0 ? pct((node.tokens / totals.launchTokens) * 100) : '—';
        lines.push(`| ${indent}${status} | ${tokens} | ${share} |`);
        if (node.children.length > 0) addImportRows(node.children, depth + 1);
      }
    };
    for (const file of launchFiles) {
      const share = totals.launchTokens > 0 ? pct((file.tokens / totals.launchTokens) * 100) : '—';
      lines.push(`| ${mdCode(file.path)} | ${num(file.tokens)} | ${share} |`);
      if (file.imports.length > 0) addImportRows(file.imports, 1);
    }
    if (totals.listingTokens > 0) {
      const share = totals.launchTokens > 0 ? pct((totals.listingTokens / totals.launchTokens) * 100) : '—';
      lines.push(`| Asset listing (${totals.visibleListingCount} visible) | ${num(totals.listingTokens)} | ${share} |`);
    }
  }
  lines.push('');

  if (totals.conditionalRuleCount > 0) {
    lines.push('## Path-scoped rules');
    lines.push('');
    lines.push('| Rule | Est. tokens | Loads when |');
    lines.push('| --- | ---: | --- |');
    for (const file of result.files.filter((f) => f.load === 'conditional')) {
      lines.push(`| ${mdCode(file.path)} | ${num(file.tokens)} | ${(file.paths ?? []).map(mdCode).join(' or ')} |`);
    }
    lines.push('');
  }

  if (result.assets.length > 0) {
    lines.push('## On-demand assets');
    lines.push('');
    lines.push('| Asset | Kind | Listed | Listing tokens | Body tokens |');
    lines.push('| --- | --- | --- | ---: | ---: |');
    for (const asset of result.assets) {
      lines.push(
        `| ${mdCode(asset.name)} | ${asset.kind} | ${asset.visible ? 'yes' : 'hidden'} | ${asset.visible ? num(asset.listingTokens) : '—'} | ${num(asset.bodyTokens)} |`,
      );
    }
    lines.push('');
  }

  lines.push('## Findings');
  lines.push('');
  if (result.findings.length === 0) {
    lines.push('No issues found.');
  } else {
    lines.push('| Severity | Rule | Location | Finding | Fix |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const finding of result.findings) {
      lines.push(
        `| ${finding.severity} | ${mdCode(finding.ruleId)} | ${finding.file ? mdCode(location(finding)) : '—'} | ${mdEscape(finding.message)} | ${finding.hint ? mdEscape(finding.hint) : '—'} |`,
      );
    }
  }
  lines.push('');
  lines.push(
    result.harness === 'claude'
      ? "<sub>Estimated tokens use chars ÷ 4, not Anthropic's tokenizer. ctxscale is not affiliated with Anthropic.</sub>"
      : "<sub>Estimated tokens use chars ÷ 4, not the provider's tokenizer. ctxscale is an independent project, not affiliated with the harness vendor.</sub>",
  );
  lines.push('');
  return lines.join('\n');
}

function escapeGithubData(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeGithubProperty(text: string): string {
  return escapeGithubData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

function isRepoRelative(file: string | undefined): file is string {
  if (!file) return false;
  if (file.startsWith('~') || file.startsWith('/')) return false;
  if (/^[A-Za-z]:[\\/]/.test(file)) return false;
  if (file.startsWith('../') || file.startsWith('..\\')) return false;
  return true;
}

export function renderGithub(result: ScanResult): string {
  const totals = result.totals;
  const counts = result.counts;
  const lines: string[] = [];
  lines.push(
    `::notice title=ctxscale::${result.status === 'pass' ? 'PASS' : 'FAIL'} · ${num(totals.launchTokens)} est. tokens (${Math.round(totals.budgetPct)}% of budget, ${pct(totals.launchPct, 2)} of window) · ${counts.error} errors, ${counts.warning} warnings, ${counts.info} info`,
  );
  if (result.findings.length === 0) {
    lines.push('::notice title=ctxscale::No issues found.');
    return lines.join('\n') + '\n';
  }
  for (const finding of result.findings) {
    const level = finding.severity === 'error' ? 'error' : finding.severity === 'warning' ? 'warning' : 'notice';
    const properties: string[] = [];
    if (isRepoRelative(finding.file)) {
      properties.push(`file=${escapeGithubProperty(finding.file)}`);
      if (finding.line !== undefined) properties.push(`line=${finding.line}`);
      if (finding.column !== undefined) properties.push(`col=${finding.column}`);
    }
    properties.push(`title=${escapeGithubProperty(finding.ruleId)}`);
    const message = escapeGithubData(finding.hint ? `${finding.message} Fix: ${finding.hint}` : finding.message);
    lines.push(`::${level} ${properties.join(',')}::${message}`);
  }
  return lines.join('\n') + '\n';
}

export function renderTracePretty(result: TraceResult, options: PrettyOptions = {}): string {
  const style = createStyle(options.color ?? false);
  const out: string[] = [];
  out.push('');
  out.push(`  ${style.bold('ctxscale')} ${style.dim(result.version)}  ${style.dim('·')}  ${harnessLabel(result.harness)}  ${style.dim('·')}  trace  ${style.dim('·')}  ${style.bold(result.file)}`);
  out.push(`  ${style.dim(truncateStart(result.root, WIDTH - 2))}`);
  out.push('');
  const actor = result.harness === 'claude' ? 'Claude' : result.harness === 'agents' ? 'your agent' : harnessLabel(result.harness);
  out.push(sectionTitle(`When ${actor} touches this file`, style));
  out.push(ruleLine(style));
  out.push(`  ${padEndVisible('Loaded at launch', 34)}${padStartVisible(`${num(result.baseTokens)} tok`, 12)}  ${style.dim(`(${pct((result.baseTokens / Math.max(1, result.contextWindow)) * 100, 2)} of window)`)}`);
  out.push(`  ${padEndVisible('Path-scoped rules that now load', 34)}${padStartVisible(`+${num(result.addedTokens)} tok`, 12)}  ${style.dim(`(${result.added.length} ${plural(result.added.length, 'rule')})`)}`);
  out.push(`  ${style.dim('─'.repeat(WIDTH))}`);
  out.push(`  ${style.bold(padEndVisible('Total for this file', 34))}${padStartVisible(style.bold(`${num(result.totalTokens)} tok`), 12)}  ${style.dim(`(${pct(result.totalPct, 2)} of ${num(result.contextWindow)} window)`)}`);
  out.push('');
  out.push(sectionTitle('Matched rules', style));
  if (result.added.length === 0) {
    out.push(`  ${style.dim('No path-scoped rule matches this file. Only the launch load applies.')}`);
  } else {
    for (const item of result.added) {
      out.push(`  ${padEndVisible(truncateStart(item.path, 44), 44)}${padStartVisible(`+${num(item.tokens)} tok`, 11)}  ${style.dim(`when: ${item.patterns.join(' or ')}`)}`);
    }
  }
  out.push('');
  for (const note of result.notes) out.push(`  ${style.dim(`· ${note}`)}`);
  if (result.harness === 'claude') out.push(`  ${style.dim('· Skills and commands load when relevant or invoked, not by file path.')}`);
  out.push('');
  return out.join('\n');
}

export type { Style };
