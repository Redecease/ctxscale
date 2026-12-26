import fs from 'node:fs';
import path from 'node:path';
import type { Config, FailOn, HarnessSetting, ResolvedOptions, RuleSetting } from './types.js';
import { RULE_CATALOG } from './core/rules.js';
import { HARNESS_SETTINGS, isHarnessSetting } from './harness.js';
import { isFile } from './fsutil.js';

export class CtxscaleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CtxscaleError';
  }
}

export const DEFAULT_BUDGET = 4000;
export const DEFAULT_CONTEXT_WINDOW = 200_000;
export const DEFAULT_FAIL_ON: FailOn = 'error';
export const CONFIG_FILENAME = 'ctxscale.config.json';

const FAIL_ON_VALUES: readonly FailOn[] = ['error', 'warning', 'none'];
const RULE_VALUES: readonly RuleSetting[] = ['error', 'warning', 'info', 'off'];
const KNOWN_KEYS = new Set(['budget', 'contextWindow', 'failOn', 'harness', 'rules', 'includeUser', '$schema']);
const KNOWN_GROUPS = new Set(RULE_CATALOG.map((rule) => rule.group));
const KNOWN_RULE_IDS = new Set(RULE_CATALOG.map((rule) => rule.id));

export interface OptionFlags {
  budget?: number;
  contextWindow?: number;
  includeUser?: boolean;
  failOn?: FailOn;
  harness?: HarnessSetting;
  configPath?: string;
  noConfig?: boolean;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateConfig(raw: unknown, sourceLabel: string): Config {
  if (!isPlainObject(raw)) throw new CtxscaleError(`${sourceLabel}: expected a JSON object.`);
  for (const key of Object.keys(raw)) {
    if (!KNOWN_KEYS.has(key)) {
      throw new CtxscaleError(`${sourceLabel}: unknown option "${key}". Known options: budget, contextWindow, failOn, harness, rules, includeUser.`);
    }
  }
  const config: Config = {};
  if ('budget' in raw) {
    const value = raw.budget;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new CtxscaleError(`${sourceLabel}: "budget" must be a non-negative integer (0 disables the budget).`);
    }
    config.budget = value;
  }
  if ('contextWindow' in raw) {
    const value = raw.contextWindow;
    if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
      throw new CtxscaleError(`${sourceLabel}: "contextWindow" must be a positive integer.`);
    }
    config.contextWindow = value;
  }
  if ('failOn' in raw) {
    const value = raw.failOn;
    if (typeof value !== 'string' || !FAIL_ON_VALUES.includes(value as FailOn)) {
      throw new CtxscaleError(`${sourceLabel}: "failOn" must be one of: error, warning, none.`);
    }
    config.failOn = value as FailOn;
  }
  if ('harness' in raw) {
    const value = raw.harness;
    if (typeof value !== 'string' || !isHarnessSetting(value)) {
      throw new CtxscaleError(`${sourceLabel}: "harness" must be one of: ${HARNESS_SETTINGS.join(', ')}.`);
    }
    config.harness = value;
  }
  if ('includeUser' in raw) {
    const value = raw.includeUser;
    if (typeof value !== 'boolean') throw new CtxscaleError(`${sourceLabel}: "includeUser" must be true or false.`);
    config.includeUser = value;
  }
  if ('rules' in raw) {
    const value = raw.rules;
    if (!isPlainObject(value)) throw new CtxscaleError(`${sourceLabel}: "rules" must be an object mapping rule IDs to error, warning, info or off.`);
    const rules: Record<string, RuleSetting> = {};
    for (const [key, setting] of Object.entries(value)) {
      const isWildcard = key.endsWith('/*') && KNOWN_GROUPS.has(key.slice(0, -2));
      if (!isWildcard && !KNOWN_RULE_IDS.has(key)) {
        throw new CtxscaleError(`${sourceLabel}: unknown rule "${key}". Run "ctxscale rules" to list rule IDs.`);
      }
      if (typeof setting !== 'string' || !RULE_VALUES.includes(setting as RuleSetting)) {
        throw new CtxscaleError(`${sourceLabel}: rule "${key}" must be one of: error, warning, info, off.`);
      }
      rules[key] = setting as RuleSetting;
    }
    config.rules = rules;
  }
  return config;
}

export function loadConfig(root: string, options: { configPath?: string; noConfig?: boolean } = {}): Config {
  if (options.noConfig) return {};
  const configPath = options.configPath ? path.resolve(process.cwd(), options.configPath) : path.join(root, CONFIG_FILENAME);
  if (options.configPath && !isFile(configPath)) {
    throw new CtxscaleError(`Config file not found: ${configPath}`);
  }
  if (!isFile(configPath)) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new CtxscaleError(`Could not parse ${configPath}: ${reason}`);
  }
  return validateConfig(raw, path.basename(configPath));
}

export function resolveOptions(root: string, flags: OptionFlags = {}): ResolvedOptions {
  const config = loadConfig(root, { ...(flags.configPath !== undefined ? { configPath: flags.configPath } : {}), ...(flags.noConfig ? { noConfig: true } : {}) });

  const budget = flags.budget ?? config.budget ?? DEFAULT_BUDGET;
  const budgetSource: ResolvedOptions['budgetSource'] = flags.budget !== undefined ? 'flag' : config.budget !== undefined ? 'config' : 'default';
  const contextWindow = flags.contextWindow ?? config.contextWindow ?? DEFAULT_CONTEXT_WINDOW;
  const includeUser = flags.includeUser ?? config.includeUser ?? false;
  const failOn = flags.failOn ?? config.failOn ?? DEFAULT_FAIL_ON;
  const harness = flags.harness ?? config.harness ?? 'auto';
  const rules = config.rules ?? {};

  if (!Number.isInteger(budget) || budget < 0) throw new CtxscaleError('--budget must be a non-negative integer (0 disables the budget).');
  if (!Number.isInteger(contextWindow) || contextWindow <= 0) throw new CtxscaleError('--window must be a positive integer.');
  if (!FAIL_ON_VALUES.includes(failOn)) throw new CtxscaleError('--fail-on must be one of: error, warning, none.');
  if (!isHarnessSetting(harness)) throw new CtxscaleError(`--harness must be one of: ${HARNESS_SETTINGS.join(', ')}.`);

  return { budget, budgetSource, contextWindow, includeUser, failOn, harness, rules };
}
