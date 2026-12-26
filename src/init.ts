import fs from 'node:fs';
import path from 'node:path';
import { CtxscaleError } from './config.js';
import { isDirectory, toPosix } from './fsutil.js';

const CONFIG_CONTENT = `${JSON.stringify(
  {
    budget: 4000,
    contextWindow: 200000,
    failOn: 'error',
    harness: 'auto',
    rules: {},
  },
  null,
  2,
)}\n`;

const WORKFLOW_CONTENT = `name: ctxscale

on:
  pull_request:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  context-budget:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Check agent context
        run: npx --yes ctxscale@latest scan . --format github --fail-on error
`;

export interface InitResult {
  root: string;
  created: string[];
  skipped: string[];
}

export function initProject(input: { root: string; force?: boolean }): InitResult {
  const root = path.resolve(input.root);
  if (!isDirectory(root)) throw new CtxscaleError(`Path is not a directory: ${input.root}`);
  const files: { rel: string; content: string }[] = [
    { rel: 'ctxscale.config.json', content: CONFIG_CONTENT },
    { rel: '.github/workflows/ctxscale.yml', content: WORKFLOW_CONTENT },
  ];
  const created: string[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const abs = path.join(root, file.rel);
    if (fs.existsSync(abs) && !input.force) {
      skipped.push(toPosix(file.rel));
      continue;
    }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, file.content, 'utf8');
    created.push(toPosix(file.rel));
  }
  return { root, created, skipped };
}
