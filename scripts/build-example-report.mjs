import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanProject, renderHtmlReport } from '../dist/index.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const result = scanProject({ root: path.join(root, 'examples', 'messy') });
// Use a friendly, non-personal path in the committed sample report.
result.root = '~/projects/acme-storefront';
const html = renderHtmlReport(result);
const targets = [path.join(root, 'examples', 'messy-report.html'), path.join(root, 'site', 'example-report.html')];
for (const target of targets) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, html, 'utf8');
}
console.log(`Example report: ${result.counts.error} errors, ${result.counts.warning} warnings, ${result.counts.info} info, ${result.totals.launchTokens} est. tokens at launch.`);
