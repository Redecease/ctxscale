import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULE_CATALOG } from '../src/core/rules.js';
import { HARNESS_IDS, HARNESS_INFO } from '../src/harness.js';
import { VERSION, TOOL_NAME } from '../src/version.js';

const root = path.resolve(import.meta.dirname, '..');
function readJson(rel: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8')) as Record<string, unknown>;
}

describe('package metadata', () => {
  it('keeps version and tool name consistent across npm and the Claude Code plugin', () => {
    const pkg = readJson('package.json');
    const plugin = readJson('plugins/ctxscale/.claude-plugin/plugin.json');
    const marketplace = readJson('.claude-plugin/marketplace.json') as {
      name: string;
      plugins: { name: string; source: string; version?: string }[];
    };
    const entry = marketplace.plugins[0];

    expect(TOOL_NAME).toBe('ctxscale');
    expect(pkg.name).toBe('ctxscale');
    expect(pkg.version).toBe(VERSION);
    expect(plugin.name).toBe('ctxscale');
    expect(plugin.version).toBe(VERSION);
    expect(marketplace.name).toBe('ctxscale');
    expect(entry?.name).toBe('ctxscale');
    expect(entry?.version).toBe(VERSION);
    expect(entry?.source).toBe('./plugins/ctxscale');
  });

  it('points npm metadata, bin, and plugin skill at real files', () => {
    const pkg = readJson('package.json') as {
      bin: Record<string, string>;
      exports: Record<string, { import: string; types: string }>;
      repository: { url: string };
      homepage: string;
      author: string;
      bugs: { url: string };
    };
    const plugin = readJson('plugins/ctxscale/.claude-plugin/plugin.json') as {
      author: { name: string; url: string };
      homepage: string;
      repository: string;
    };
    expect(pkg.bin.ctxscale).toBe('dist/cli.js');
    expect(pkg.exports['.']).toEqual({ import: './dist/index.js', types: './dist/index.d.ts' });
    expect(pkg.repository.url).toBe('https://github.com/Redecease/ctxscale.git');
    expect(pkg.homepage).toBe('https://redecease.github.io/ctxscale/');
    expect(pkg.author).toBe('Redecease (https://github.com/Redecease)');
    expect(pkg.bugs.url).toBe('https://github.com/Redecease/ctxscale/issues');
    expect(plugin.author).toEqual({ name: 'Redecease', url: 'https://github.com/Redecease' });
    expect(plugin.homepage).toBe('https://redecease.github.io/ctxscale/');
    expect(plugin.repository).toBe('https://github.com/Redecease/ctxscale');
    expect(fs.existsSync(path.join(root, 'plugins/ctxscale/skills/audit/SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'plugins/ctxscale/.claude-plugin/plugin.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, '.claude-plugin/marketplace.json'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'action.yml'))).toBe(true);

    const skill = fs.readFileSync(path.join(root, 'plugins/ctxscale/skills/audit/SKILL.md'), 'utf8');
    expect(skill).toContain('disable-model-invocation: true');
    expect(skill).toContain('name: audit');
  });

  it('keeps documented rule counts, harness lists and pinned versions in sync', () => {
    const count = RULE_CATALOG.length;
    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
    const rulesDoc = fs.readFileSync(path.join(root, 'docs/RULES.md'), 'utf8');
    const site = fs.readFileSync(path.join(root, 'site/index.html'), 'utf8');
    const harnesses = fs.readFileSync(path.join(root, 'docs/HARNESSES.md'), 'utf8');
    const agents = fs.readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
    const ci = fs.readFileSync(path.join(root, 'docs/CI.md'), 'utf8');

    expect(readme).toContain(`## ${count} checks, tuned for signal`);
    expect(rulesDoc).toContain(`ships with **${count} checks**`);
    expect(site).toContain(`${count} built-in checks`);
    expect(site).toContain(`all ${count} checks`);
    expect(harnesses).toContain(`catalog to ${count}`);
    expect(readme).toContain(`Redecease/ctxscale@v${VERSION}`);
    expect(site).toContain(`Redecease/ctxscale@v${VERSION}`);
    expect(ci).toContain(`ctxscale@${VERSION}`);
    expect(readme).toContain('docs/HARNESSES.md');
    expect(agents).toContain('docs/HARNESSES.md');

    for (const id of HARNESS_IDS) {
      expect(readme).toContain(`\`${id}\``);
      expect(harnesses).toContain(HARNESS_INFO[id].label);
      expect(site).toContain(`<code>${id}</code>`);
    }
    for (const rule of RULE_CATALOG.filter((entry) => entry.group === 'harness')) {
      expect(harnesses).toContain(rule.id);
      expect(readme).toContain(rule.id);
    }
  });
});
