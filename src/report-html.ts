import type { HarnessId, ImportNode, ScanResult, Severity } from './types.js';
import { harnessLabel } from './harness.js';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function num(value: number): string {
  return Math.round(value).toLocaleString('en-US');
}

function pct(value: number, digits = 1): string {
  return `${value.toFixed(digits)}%`;
}

function plural(count: number, one: string, many = `${one}s`): string {
  return count === 1 ? one : many;
}

function severityLabel(severity: Severity): string {
  return severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'info';
}

function estimateFootnote(harness: HarnessId): string {
  return harness === 'claude'
    ? "est. tokens = chars ÷ 4, not Anthropic's tokenizer · not affiliated with Anthropic"
    : "est. tokens = chars ÷ 4, not the provider's tokenizer · independent project";
}

function renderImports(nodes: ImportNode[], total: number, depth = 0): string {
  let html = '';
  for (const node of nodes) {
    const badge =
      node.status === 'loaded'
        ? node.external
          ? '<span class="cs-tag">external</span>'
          : ''
        : `<span class="cs-tag cs-tag--warn">${esc(
            node.status === 'duplicate' ? 'already loaded' : node.status === 'depth-limit' ? 'beyond 4 hops' : node.status,
          )}</span>`;
    const tokens = node.status === 'loaded' ? num(node.tokens) : '—';
    const share = node.status === 'loaded' && total > 0 ? pct((node.tokens / total) * 100) : '—';
    html += `<tr class="cs-import cs-import--d${Math.min(depth, 3)}">
      <td><span class="cs-arrow" aria-hidden="true">↳</span><code>@${esc(node.specifier)}</code>${
        node.status === 'loaded' && node.path && node.path !== node.specifier ? ` <span class="cs-muted">→ ${esc(node.path)}</span>` : ''
      } ${badge}</td>
      <td class="cs-num">${tokens}</td>
      <td class="cs-num cs-muted">${share}</td>
    </tr>`;
    if (node.children.length > 0) html += renderImports(node.children, total, depth + 1);
  }
  return html;
}

const REPORT_CSS = `
:root{--yellow:#ffd52e;--ink:#14130f;--ink-2:#0d0c09;--paper:#fffdf7;--paper-dim:#f4efe2;--cobalt:#2547ff;--red:#c92d1d;--green:#0f7a4f;--amber:#a86400;--muted:#5e5a4e;--line:#d9d3c4;--sans:"Archivo","Helvetica Neue",Helvetica,Arial,sans-serif;--mono:"Spline Sans Mono",ui-monospace,"Cascadia Code",Consolas,monospace}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;padding:34px 20px 48px;background-color:var(--yellow);background-image:radial-gradient(rgba(20,19,15,.15) 1.1px,transparent 1.2px);background-size:22px 22px;color:var(--ink);font-family:var(--sans);font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased}
.cs-page{max-width:1120px;margin:0 auto;background:var(--paper);border:2.5px solid var(--ink);border-radius:16px;box-shadow:12px 12px 0 var(--ink);overflow:hidden}
.cs-sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.cs-top{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 28px;border-bottom:2.5px solid var(--ink);background:var(--paper)}
.cs-brand{display:flex;align-items:center;gap:10px;font-weight:800;font-stretch:112%;font-size:1.36rem;letter-spacing:-.03em;line-height:1;text-decoration:none;color:inherit}
.cs-brand svg{width:34px;height:34px;flex:none}
.cs-top-meta{font-family:var(--mono);font-size:11px;line-height:1.6;color:var(--muted);text-align:right;overflow-wrap:anywhere}
.cs-hero{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:30px;align-items:center;padding:32px 28px 34px;background-color:var(--yellow);background-image:radial-gradient(rgba(20,19,15,.13) 1px,transparent 1.1px);background-size:22px 22px;border-bottom:2.5px solid var(--ink)}
.cs-eyebrow{margin:0 0 8px;font-family:var(--mono);font-size:12px;font-weight:600;color:#3f3a26}
.cs-bignum{display:flex;align-items:baseline;gap:10px;font-weight:900;font-stretch:125%;font-size:clamp(4.2rem,9vw,7rem);line-height:.82;letter-spacing:-.05em;font-variant-numeric:tabular-nums}
.cs-bignum span{font-family:var(--mono);font-size:13px;font-weight:600;letter-spacing:0;color:#3f3a26}
.cs-lede{max-width:46ch;margin:16px 0 16px;font-size:16.5px;line-height:1.5;font-weight:500}
.cs-status-row{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.cs-status{display:inline-flex;align-items:center;gap:7px;padding:6px 12px;border:2px solid var(--ink);border-radius:999px;font-family:var(--mono);font-size:12px;font-weight:700;letter-spacing:.02em}
.cs-status--pass{background:var(--green);color:#fff}
.cs-status--fail{background:var(--red);color:#fff}
.cs-counts{font-family:var(--mono);font-size:12px;color:#3f3a26}
.cs-hero-side{background:var(--paper);border:2.5px solid var(--ink);border-radius:12px;box-shadow:7px 7px 0 var(--ink);padding:18px 18px 16px}
.cs-meter-head{display:flex;justify-content:space-between;gap:10px;margin-bottom:9px;font-family:var(--mono);font-size:12px;font-weight:600}
.cs-meter-head span:first-child{color:var(--muted)}
.cs-meter{height:20px;background:#f1ebdc;border:2px solid var(--ink);border-radius:999px;overflow:hidden}
.cs-meter-fill{height:100%;min-width:3px;background-color:var(--cobalt);background-image:repeating-linear-gradient(-45deg,rgba(255,255,255,.22) 0 7px,transparent 7px 14px);border-radius:999px}
.cs-meter-fill--warn{background-color:var(--ink)}
.cs-meter-fill--over{background-color:var(--red)}
.cs-facts{display:grid;grid-template-columns:1fr 1fr;margin-top:16px;border:2px solid var(--ink);border-radius:8px;overflow:hidden}
.cs-fact{padding:9px 11px;background:var(--paper)}
.cs-fact:nth-child(2n){border-left:2px solid var(--ink)}
.cs-fact:nth-child(n+3){border-top:2px solid var(--ink)}
.cs-fact b{display:block;font-weight:900;font-stretch:118%;font-size:1.32rem;line-height:1.05;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.cs-fact span{display:block;margin-top:2px;font-family:var(--mono);font-size:10.5px;line-height:1.4;color:var(--muted)}
.cs-body{padding:6px 28px 28px}
.cs-section{margin-top:26px}
.cs-section-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding-bottom:8px;border-bottom:2.5px solid var(--ink)}
.cs-section-head h2{margin:0;font-size:1.25rem;font-weight:900;font-stretch:116%;letter-spacing:-.025em;line-height:1.1}
.cs-section-head>span{font-family:var(--mono);font-size:11.5px;color:var(--muted);text-align:right}
.cs-scroll:focus-visible{outline:3px solid var(--cobalt);outline-offset:2px}
.cs-table{width:100%;border-collapse:collapse;font-size:14px}
.cs-table th{padding:10px 8px 8px;border-bottom:1.5px solid var(--line);font-family:var(--mono);font-size:10.5px;font-weight:600;color:var(--muted);text-align:left}
.cs-table td{padding:11px 8px;border-bottom:1px solid var(--line);vertical-align:top}
.cs-table th:first-child,.cs-table td:first-child{padding-left:2px}
.cs-table th:last-child,.cs-table td:last-child{padding-right:2px}
.cs-table th.cs-num,.cs-table td.cs-num{text-align:right;white-space:nowrap}
.cs-table td.cs-num{font-family:var(--mono);font-size:12.5px;font-variant-numeric:tabular-nums}
.cs-table tr:last-child td{border-bottom:0}
.cs-file{font-family:var(--mono);font-size:12.5px;font-weight:700;overflow-wrap:anywhere}
.cs-import td{padding-top:8px;padding-bottom:8px;background:rgba(20,19,15,.035);font-size:13px}
.cs-import--d1 td:first-child{padding-left:26px}
.cs-import--d2 td:first-child{padding-left:46px}
.cs-import--d3 td:first-child{padding-left:66px}
.cs-arrow{margin-right:3px;color:var(--muted)}
.cs-muted{color:var(--muted)}
.cs-tag{display:inline-block;padding:1px 6px;border:1.5px solid var(--muted);border-radius:4px;color:var(--muted);font-family:var(--mono);font-size:10px;font-weight:600;vertical-align:1px;white-space:nowrap}
.cs-tag--warn{border-color:var(--red);color:var(--red)}
code{font-family:var(--mono);font-size:.9em;padding:1px 5px;background:rgba(20,19,15,.07);border-radius:4px}
.cs-empty{padding:16px 4px;color:var(--muted);font-size:14px}
.cs-cols{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:16px}
.cs-panel{padding:16px 18px;background:var(--paper-dim);border:2px solid var(--ink);border-radius:10px}
.cs-panel h3{margin:0 0 8px;font-family:var(--mono);font-size:11px;font-weight:700;letter-spacing:.02em;color:var(--muted)}
.cs-rule-row{display:flex;justify-content:space-between;align-items:baseline;gap:14px;padding:9px 0;border-top:1.5px dashed var(--line);font-size:13px}
.cs-rule-row:first-of-type{border-top:0}
.cs-rule-row>div:first-child{min-width:0}
.cs-rule-row code{background:var(--paper);border:1px solid var(--line);overflow-wrap:anywhere}
.cs-rule-row small{display:block;margin-top:3px;color:var(--muted);font-family:var(--mono);font-size:10.5px;line-height:1.5;overflow-wrap:anywhere}
.cs-panel .cs-num{flex:none;font-family:var(--mono);font-size:12px;white-space:nowrap}
.cs-finding{padding:13px 16px 14px;background:var(--paper);border:2px solid var(--ink);border-left-width:7px;border-radius:8px;margin-top:10px}
.cs-finding--error{border-left-color:var(--red)}
.cs-finding--warning{border-left-color:var(--amber)}
.cs-finding--info{border-left-color:var(--cobalt)}
.cs-finding-top{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;margin-bottom:7px;font-family:var(--mono);font-size:11px}
.cs-badge{padding:2px 6px;border-radius:4px;font-weight:700;font-size:10px;line-height:1.35;color:#fff}
.cs-badge--error{background:var(--red)}
.cs-badge--warning{background:var(--yellow);color:var(--ink);border:1.5px solid var(--ink);padding:1px 5px}
.cs-badge--info{background:var(--cobalt)}
.cs-rule-id{padding:2px 6px;background:var(--ink);border-radius:4px;color:var(--yellow);font-weight:700;overflow-wrap:anywhere}
.cs-loc{color:var(--muted);overflow-wrap:anywhere}
.cs-finding p{margin:0;font-size:14px;line-height:1.5}
.cs-hint{margin-top:6px!important;color:var(--muted);font-size:12.5px!important}
.cs-hint b{display:inline-block;margin-right:5px;padding:0 4px;background:var(--yellow);border:1.5px solid var(--ink);border-radius:3px;color:var(--ink);font-family:var(--mono);font-size:10px;font-weight:700;line-height:1.45}
.cs-ok{display:flex;align-items:center;gap:12px;margin-top:14px;padding:15px 16px;background:var(--paper-dim);border:2px solid var(--ink);border-left:7px solid var(--green);border-radius:8px;font-size:14.5px;font-weight:500}
.cs-ok-mark{display:inline-grid;place-items:center;flex:none;width:28px;height:28px;background:var(--green);border-radius:50%;color:#fff;font-family:var(--mono);font-weight:700;font-size:13px}
.cs-footer{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px 18px;padding:15px 28px 17px;border-top:2.5px solid var(--ink);background:var(--paper-dim);font-family:var(--mono);font-size:10.5px;line-height:1.6;color:var(--muted)}
@media(max-width:820px){.cs-hero{grid-template-columns:1fr;gap:22px}.cs-cols{grid-template-columns:1fr}}
@media(max-width:620px){body{padding:14px 12px 28px}.cs-page{border-radius:12px;box-shadow:6px 6px 0 var(--ink)}.cs-top{align-items:flex-start;padding:14px 16px}.cs-top-meta{max-width:56%;font-size:10px}.cs-hero{padding:22px 16px 24px}.cs-body{padding:2px 16px 20px}.cs-footer{padding:14px 16px 16px}.cs-section-head{flex-wrap:wrap;gap:4px 12px}.cs-table th,.cs-table td{padding-left:5px;padding-right:5px}.cs-import--d1 td:first-child{padding-left:18px}.cs-import--d2 td:first-child{padding-left:30px}.cs-import--d3 td:first-child{padding-left:42px}.cs-facts{grid-template-columns:1fr 1fr}}
@media print{body{padding:0;background:#fff}.cs-page{max-width:none;border:0;border-radius:0;box-shadow:none}.cs-hero{background:#fff}.cs-finding,.cs-panel,.cs-hero-side{break-inside:avoid}}
`;

export function renderHtmlReport(result: ScanResult): string {
  const t = result.totals;
  const statusClass = result.status === 'pass' ? 'pass' : 'fail';
  const countsLine = `${result.counts.error} ${plural(result.counts.error, 'error')}, ${result.counts.warning} ${plural(result.counts.warning, 'warning')}, ${result.counts.info} info`;
  const ratio = result.options.budget > 0 ? t.launchTokens / result.options.budget : 0;
  const over = result.options.budget > 0 && t.launchTokens > result.options.budget;
  const meterWidth = result.options.budget > 0 ? Math.min(100, Math.round(ratio * 100)) : 0;
  const meterClass = over ? ' cs-meter-fill--over' : ratio >= 0.8 ? ' cs-meter-fill--warn' : '';

  const launchFiles = result.files.filter((file) => file.load === 'launch');
  let launchRows = '';
  for (const file of launchFiles) {
    const share = t.launchTokens > 0 ? pct((file.tokens / t.launchTokens) * 100) : '—';
    const tag =
      file.scope === 'user' || file.scope === 'user-rule'
        ? ' <span class="cs-tag">user</span>'
        : file.scope === 'local'
          ? ' <span class="cs-tag">local</span>'
          : '';
    launchRows += `<tr><td><span class="cs-file">${esc(file.path)}</span>${tag}</td><td class="cs-num">${num(file.tokens)}</td><td class="cs-num cs-muted">${share}</td></tr>`;
    if (file.imports.length > 0) launchRows += renderImports(file.imports, t.launchTokens);
  }
  if (t.listingTokens > 0) {
    const share = t.launchTokens > 0 ? pct((t.listingTokens / t.launchTokens) * 100) : '—';
    launchRows += `<tr><td><span class="cs-file">Asset listing (${t.visibleListingCount} visible)</span></td><td class="cs-num">${num(t.listingTokens)}</td><td class="cs-num cs-muted">${share}</td></tr>`;
  }
  if (launchRows === '') launchRows = '<tr><td colspan="3" class="cs-empty">Nothing loads at launch.</td></tr>';

  const conditional = result.files.filter((file) => file.load === 'conditional');
  const conditionalHtml =
    conditional.length > 0
      ? `<div class="cs-panel"><h3>Path-scoped rules · ${conditional.length}</h3>${conditional
          .map(
            (file) =>
              `<div class="cs-rule-row"><div><code>${esc(file.path)}</code><small>when: ${esc((file.paths ?? []).join(' or '))}</small></div><div class="cs-num">~${num(file.tokens)} tok</div></div>`,
          )
          .join('')}</div>`
      : '';

  const assetsHtml =
    result.assets.length > 0
      ? `<div class="cs-panel"><h3>Assets · ${t.visibleListingCount} listed, ${t.hiddenAssetCount} hidden</h3>${result.assets
          .map((asset) => {
            const meta = asset.visible
              ? `${asset.kind} · listing ~${num(asset.listingTokens)} tok · body ~${num(asset.bodyTokens)} tok on invoke`
              : `${asset.kind} · hidden from Claude · body ~${num(asset.bodyTokens)} tok on invoke`;
            return `<div class="cs-rule-row"><div><code>${esc(asset.name)}</code>${asset.visible ? '' : ' <span class="cs-tag">hidden</span>'}<small>${esc(meta)}</small></div></div>`;
          })
          .join('')}</div>`
      : '';

  const onDemandHtml =
    conditionalHtml || assetsHtml
      ? `<section class="cs-section"><div class="cs-section-head"><h2>On demand</h2><span>not counted at launch</span></div><div class="cs-cols">${conditionalHtml}${assetsHtml}</div></section>`
      : '';

  const findingsHtml =
    result.findings.length === 0
      ? `<div class="cs-ok"><span class="cs-ok-mark" aria-hidden="true">✓</span><span>No issues found. Your always-on context is lean and consistent.</span></div>`
      : result.findings
          .map((finding) => {
            const loc = finding.file
              ? `${finding.file}${finding.line !== undefined ? `:${finding.line}` : ''}${finding.column !== undefined ? `:${finding.column}` : ''}`
              : '';
            return `<article class="cs-finding cs-finding--${finding.severity}">
              <div class="cs-finding-top">
                <span class="cs-badge cs-badge--${finding.severity}">${severityLabel(finding.severity)}</span>
                <span class="cs-rule-id">${esc(finding.ruleId)}</span>
                ${loc ? `<span class="cs-loc">${esc(loc)}</span>` : ''}
              </div>
              <p>${esc(finding.message)}</p>
              ${finding.hint ? `<p class="cs-hint"><b>Fix</b>${esc(finding.hint)}</p>` : ''}
            </article>`;
          })
          .join('');

  const generated = result.generatedAt.replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
  const budgetLabel = result.options.budget > 0 ? `${num(t.launchTokens)} / ${num(result.options.budget)} tok` : 'budget disabled';
  const harness = harnessLabel(result.harness);
  const scopeLabel = `${harness} · ${result.options.includeUser ? 'project + user scope' : 'project scope'}`;
  const listingPhrase = t.visibleListingCount > 0 ? `, and the listing for ${t.visibleListingCount} visible ${plural(t.visibleListingCount, 'asset')}` : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="description" content="ctxscale context report for ${esc(result.root)}">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 36 36'%3E%3Ccircle cx='18' cy='18' r='18' fill='%2314130F'/%3E%3Cpath d='M25 8 11 19h7l-4 9 13-12h-7z' fill='%23FFD52E'/%3E%3C/svg%3E">
<title>ctxscale report · ${esc(result.root)}</title>
<style>${REPORT_CSS}</style>
</head>
<body>
<main class="cs-page">
  <h1 class="cs-sr-only">ctxscale context report for ${esc(result.root)}</h1>
  <header class="cs-top">
    <div class="cs-brand">
      <svg viewBox="0 0 36 36" aria-hidden="true" focusable="false"><circle cx="18" cy="18" r="18" fill="#14130F"/><path d="M25 8 11 19h7l-4 9 13-12h-7z" fill="#FFD52E"/></svg>
      <span>ctxscale</span>
    </div>
    <div class="cs-top-meta">report v${esc(result.version)} · ${esc(scopeLabel)}<br>${esc(generated)}<br>${esc(result.root)}</div>
  </header>

  <section class="cs-hero">
    <div>
      <p class="cs-eyebrow">Launch load · estimated tokens</p>
      <div class="cs-bignum">${num(t.launchTokens)}<span>est. tok</span></div>
      <p class="cs-lede">What ${esc(harness)} loads before your first prompt: ${t.loadedFiles} instruction ${plural(t.loadedFiles, 'file')}${listingPhrase}.</p>
      <div class="cs-status-row">
        <span class="cs-status cs-status--${statusClass}">${result.status === 'pass' ? 'PASS' : 'FAIL'}</span>
        <span class="cs-counts">${countsLine}</span>
      </div>
    </div>
    <div class="cs-hero-side">
      <div class="cs-meter-head"><span>Budget used</span><span>${esc(budgetLabel)}</span></div>
      <div class="cs-meter" role="img" aria-label="${result.options.budget > 0 ? `${Math.round(t.budgetPct)} percent of the token budget used` : 'No budget configured'}"><div class="cs-meter-fill${meterClass}" style="width:${result.options.budget > 0 ? Math.max(2, meterWidth) : 0}%"></div></div>
      <div class="cs-facts">
        <div class="cs-fact"><b>${pct(t.launchPct, 2)}</b><span>of ${num(result.options.contextWindow)} token window</span></div>
        <div class="cs-fact"><b>${num(t.instructionTokens)}</b><span>instruction tokens</span></div>
        <div class="cs-fact"><b>${num(t.listingTokens)}</b><span>listing tokens</span></div>
        <div class="cs-fact"><b>${num(t.onDemandTokens)}</b><span>on-demand tokens</span></div>
      </div>
    </div>
  </section>

  <div class="cs-body">
    <section class="cs-section">
      <div class="cs-section-head"><h2>Always on at launch</h2><span>${t.loadedFiles} ${plural(t.loadedFiles, 'file')} · ${t.visibleListingCount} listed</span></div>
      <div class="cs-scroll" style="overflow-x:auto" tabindex="0" role="region" aria-label="Always on at launch"><table class="cs-table">
        <thead><tr><th>File</th><th class="cs-num">Est. tokens</th><th class="cs-num">Share</th></tr></thead>
        <tbody>${launchRows}</tbody>
      </table></div>
    </section>

    ${onDemandHtml}

    <section class="cs-section">
      <div class="cs-section-head"><h2>Findings</h2><span>${countsLine}</span></div>
      <div style="margin-top:12px">${findingsHtml}</div>
    </section>
  </div>

  <footer class="cs-footer">
    <span>ctxscale ${esc(result.version)} · local-only, no files uploaded</span>
    <span>${esc(estimateFootnote(result.harness))}</span>
  </footer>
</main>
</body>
</html>
`;
}
