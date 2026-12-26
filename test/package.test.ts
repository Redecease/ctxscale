import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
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
});
