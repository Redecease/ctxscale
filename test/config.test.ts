import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CtxscaleError, loadConfig, resolveOptions, validateConfig } from '../src/config.js';
import { makeTempDir, type TempProject } from './helpers.js';

let temp: TempProject | null = null;
afterEach(() => {
  temp?.cleanup();
  temp = null;
});

function expectConfigError(fn: () => unknown, pattern: RegExp): void {
  try {
    fn();
    throw new Error('Expected CtxscaleError');
  } catch (error) {
    expect(error).toBeInstanceOf(CtxscaleError);
    expect((error as Error).message).toMatch(pattern);
  }
}

describe('config validation', () => {
  it('accepts valid options and ignores $schema', () => {
    const config = validateConfig(
      {
        $schema: './schema.json',
        budget: 5000,
        contextWindow: 1000000,
        failOn: 'warning',
        harness: 'codex',
        includeUser: true,
        rules: { 'secret/exposed': 'warning', 'content/*': 'off' },
      },
      'ctxscale.config.json',
    );
    expect(config).toEqual({
      budget: 5000,
      contextWindow: 1000000,
      failOn: 'warning',
      harness: 'codex',
      includeUser: true,
      rules: { 'secret/exposed': 'warning', 'content/*': 'off' },
    });
    expect(validateConfig({ budget: 0 }, 'x')).toEqual({ budget: 0 });
  });

  it.each([
    [null, /expected a JSON object/],
    [[], /expected a JSON object/],
    [{ budgt: 10 }, /unknown option "budgt"/],
    [{ budget: -1 }, /"budget" must be a non-negative integer/],
    [{ budget: 1.5 }, /"budget" must be a non-negative integer/],
    [{ budget: '100' }, /"budget" must be a non-negative integer/],
    [{ contextWindow: 0 }, /"contextWindow" must be a positive integer/],
    [{ failOn: 'always' }, /"failOn" must be one of/],
    [{ harness: 'gemini-cli' }, /"harness" must be one of/],
    [{ harness: 3 }, /"harness" must be one of/],
    [{ includeUser: 'yes' }, /"includeUser" must be true or false/],
    [{ rules: [] }, /"rules" must be an object/],
    [{ rules: { 'content/vague': 'fatal' } }, /rule "content\/vague" must be one of/],
    [{ rules: { 'content/nope': 'off' } }, /unknown rule "content\/nope"/],
    [{ rules: { 'nope/*': 'off' } }, /unknown rule "nope\/\*"/],
  ])('rejects invalid config %j', (raw, pattern) => {
    expectConfigError(() => validateConfig(raw, 'ctxscale.config.json'), pattern);
  });
});

describe('loadConfig and resolveOptions', () => {
  it('uses defaults when no config exists and lets flags override config', () => {
    temp = makeTempDir();
    expect(resolveOptions(temp.dir)).toEqual({
      budget: 4000,
      budgetSource: 'default',
      contextWindow: 200000,
      includeUser: false,
      failOn: 'error',
      harness: 'auto',
      rules: {},
    });

    temp.write('ctxscale.config.json', JSON.stringify({ budget: 5000, contextWindow: 300000, failOn: 'warning', includeUser: true, rules: { 'size/file-lines': 'off' } }));
    const fromConfig = resolveOptions(temp.dir);
    expect(fromConfig).toMatchObject({ budget: 5000, budgetSource: 'config', contextWindow: 300000, failOn: 'warning', includeUser: true });
    expect(fromConfig.rules).toEqual({ 'size/file-lines': 'off' });

    const overridden = resolveOptions(temp.dir, { budget: 0, contextWindow: 100000, failOn: 'none', includeUser: false });
    expect(overridden).toMatchObject({ budget: 0, budgetSource: 'flag', contextWindow: 100000, failOn: 'none', includeUser: false });

    const noConfig = resolveOptions(temp.dir, { noConfig: true });
    expect(noConfig).toEqual({ budget: 4000, budgetSource: 'default', contextWindow: 200000, includeUser: false, failOn: 'error', harness: 'auto', rules: {} });
  });

  it('loads a config from an explicit path and ignores the local config then', () => {
    temp = makeTempDir();
    temp.write('ctxscale.config.json', JSON.stringify({ budget: 1111 }));
    const custom = temp.write('configs/custom.json', JSON.stringify({ budget: 2222 }));
    expect(resolveOptions(temp.dir, { configPath: custom }).budget).toBe(2222);
    expect(resolveOptions(temp.dir, { configPath: custom }).budgetSource).toBe('config');
  });

  it('reports missing explicit configs and malformed JSON clearly', () => {
    temp = makeTempDir();
    expectConfigError(() => resolveOptions(temp!.dir, { configPath: path.join(temp!.dir, 'missing.json') }), /Config file not found/);
    temp.write('ctxscale.config.json', '{ not json');
    expectConfigError(() => loadConfig(temp!.dir), /Could not parse/);
  });

  it('validates flag combinations passed programmatically', () => {
    temp = makeTempDir();
    expectConfigError(() => resolveOptions(temp!.dir, { budget: -5 }), /--budget/);
    expectConfigError(() => resolveOptions(temp!.dir, { contextWindow: 0 }), /--window/);
    expectConfigError(() => resolveOptions(temp!.dir, { failOn: 'sometimes' as never }), /--fail-on/);
  });
});
