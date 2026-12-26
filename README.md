<p align="center">
  <img src="assets/banner.svg" alt="ctxscale — X-ray what your coding agent loads before it answers" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Redecease/ctxscale/actions/workflows/ci.yml"><img src="https://github.com/Redecease/ctxscale/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/ctxscale"><img src="https://img.shields.io/npm/v/ctxscale.svg" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-14150f.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A520-14150f.svg" alt="Node 20 or newer">
</p>

**Your CLAUDE.md — or AGENTS.md, GEMINI.md, `.cursor/rules`, `opencode.json` — is heavier than you think.** ctxscale is the missing context budget for coding agents. It shows what Claude Code, Codex, OpenCode, Cursor, Gemini CLI or GitHub Copilot loads before your first prompt, lints the rules, imports and skills behind it, and fails pull requests that make your agent heavier or less consistent.

One command. Seven harness adapters. Zero runtime dependencies. Nothing leaves your machine.

```bash
npx ctxscale                  # auto-detects the harness from project files
npx ctxscale --harness codex  # or name one: claude, opencode, cursor, gemini, copilot, agents
```

```text
  ctxscale 0.2.1  ·  Claude Code  ·  project scope
  ~/projects/acme-storefront

  CONTEXT BUDGET
  ██░░░░░░░░░░░░░░░░░░░░░░░░░░  327 / 4,000 est. tokens  (8%)
  0.16% of the 200,000-token window · 2 files at launch · 3 listed assets

  ALWAYS ON AT LAUNCH
  file                                                         tokens  share
  CLAUDE.md                                                       246  75.2%
    ↳ @docs/architecture.md                                        86  26.3%
    ↳ @docs/missing-runbook.md                                missing
  .claude/rules/style.md                                           40  12.2%
  Asset listing (3 visible)                                        41  12.5%

  ON DEMAND
  Path-scoped rules (2) — load only when a matching file is touched
    .claude/rules/api.md                 ~57 tok  when: src/api/**/*.ts
    .claude/rules/testing.md             ~43 tok  when: src/**/*.test.ts
  Assets (3 listed, 1 hidden) — bodies load only when invoked
    skill   changelog             listing ~3 tok  ·  ~15 tok when invoked
    skill   oncall                not listed  ·  ~15 tok when invoked  hidden from Claude
    skill   release               listing ~23 tok  ·  ~56 tok when invoked
    command hotfix                listing ~15 tok  ·  ~28 tok when invoked

  FINDINGS
  ──────────────────────────────────────────────────────────────────────────
  ERROR   import/missing  CLAUDE.md:3:52
         Import "@docs/missing-runbook.md" does not exist (looked for
         docs/missing-runbook.md).
  ERROR   secret/exposed  CLAUDE.md:21:13
         Possible Anthropic API key in always-on context.
  … 7 more findings
  FAIL  2 errors, 6 warnings, 1 info  (fail-on: error)
```

That output is the real result for [`examples/messy`](examples/messy) under the Claude Code adapter. [Open the full HTML report](https://redecease.github.io/ctxscale/example-report.html) or play with the live demo at **[redecease.github.io/ctxscale](https://redecease.github.io/ctxscale/)**.

## Harnesses

Every adapter applies the same idea — measure the instruction and rule text a harness loads at launch, in estimated tokens (`ceil(chars ÷ 4)`) — while following that harness's own files, precedence and limits. Full per-adapter scope, limits and auto-detection order: [docs/HARNESSES.md](docs/HARNESSES.md).

| Adapter (`--harness`) | Counts at launch | On touch (`trace`) |
| --- | --- | --- |
| `claude` — Claude Code | `CLAUDE.md` / `.claude/CLAUDE.md` / `CLAUDE.local.md` chain, `AGENTS.md` fallback, `.claude/rules/`, `@import` trees, visible skill/command/agent listings | Rules with `paths:`; imported files are always resolved |
| `codex` — Codex | Global (`$CODEX_HOME`, `--user`) and project `AGENTS.override.md` / `AGENTS.md` / `project_doc_fallback_filenames` chain, first non-empty file per directory, `project_doc_max_bytes` limit | Codex builds the chain once per run, so none |
| `opencode` — OpenCode | Global and workspace `AGENTS.md` up toward home, per-directory `CLAUDE.md` fallback, `opencode.json(c)` `instructions` files and globs | Nested `AGENTS.md` below the workspace |
| `cursor` — Cursor | `.cursorrules`, root `AGENTS.md`, always-applied and glob-scoped `.cursor/rules/**/*.mdc` | Glob-attached `.mdc` rules and nested `AGENTS.md` |
| `gemini` — Gemini CLI | `GEMINI.md` (or `context.fileName`) from `~/.gemini` and project root to cwd, `@import` trees up to five hops | Nested `GEMINI.md` files below cwd |
| `copilot` — GitHub Copilot | `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md`, root `AGENTS.md` with `CLAUDE.md` / `GEMINI.md` fallback | `.instructions.md` files with `applyTo` globs |
| `agents` — portable | `AGENTS.md` from the project root to the working directory (baseline for any harness that reads `AGENTS.md`) | None |

With the default `harness: "auto"`, ctxscale picks the adapter from project markers in this order: **Claude Code** → **OpenCode** → **Cursor** → **GitHub Copilot** → **Gemini CLI** → **Codex** → **portable `AGENTS.md`** → Claude Code. A repository with files for several harnesses needs an explicit choice: set `"harness"` in config or pass `--harness <id>`. `npx ctxscale harnesses` lists the adapters.

Non-Claude adapters measure the instruction and rule layer. Skills, commands and agents listings are counted for Claude Code only; system prompts, MCP tools, auto memory and managed policy are never counted for any harness. [Honest limits](#honest-limits) below and [docs/HARNESSES.md](docs/HARNESSES.md) spell this out per harness.

## Why ctxscale exists

Anthropic's own guidance for Claude Code is clear: keep `CLAUDE.md` under 200 lines, keep instructions consistent because conflicting rules let Claude pick either one, and remember that `@import`s load in full — splitting a file does not save context. Skills and commands only load on demand, but their listing entries still cost tokens on every turn. Codex, OpenCode, Cursor, Gemini CLI and Copilot have the same shape: an instruction layer loaded before the first prompt, and rules that may or may not wake up later.

In practice, instruction setups drift:

- a `CLAUDE.md` or `AGENTS.md` grows into a dumping ground, then gets split into imports that all load anyway;
- "Use pnpm" and "Use npm" live in different files, or two generations of a style guide contradict each other;
- an import points to a file that was renamed six months ago, or a Codex fallback filename shadows the file you actually edit;
- a skill has no description, so Claude never invokes it;
- a token or password ends up in an always-on file;
- a path-scoped rule is written with `paths: src/**.ts` (or a Cursor `globs:` / Copilot `applyTo:` typo) and silently loads on every file — or never loads at all.

Claude Code's `/context` and `/doctor` help inside a session. ctxscale is the piece you can run locally in one command, put in a pre-commit hook, gate in CI, and point at a whole repository — across harnesses.

## What it does

| Command | What you get |
| --- | --- |
| `npx ctxscale` | Scan the current directory, auto-detecting the harness. Pretty report by default, exit code 1 on errors. |
| `npx ctxscale --harness codex` | Measure a specific harness: `claude`, `codex`, `opencode`, `cursor`, `gemini`, `copilot` or `agents`. |
| `npx ctxscale harnesses` | List the adapters and what each measures. |
| `npx ctxscale scan . --format markdown` | A Markdown report for PR comments or `$GITHUB_STEP_SUMMARY`. |
| `npx ctxscale scan . --format github` | GitHub annotations on findings, plus one summary notice. |
| `npx ctxscale scan . --json` | Stable JSON for dashboards and custom policy. No raw file text in the result. |
| `npx ctxscale scan . --html report.html` | A self-contained HTML report. No scripts, fonts, or network. |
| `npx ctxscale trace src/api/users.ts` | Launch load **plus** the conditional rules and nested instruction files that load when the agent touches that file. |
| `npx ctxscale scan . --user` | Include personal/global scope for the active harness (`~/.claude` or `$CLAUDE_CONFIG_DIR`, `$CODEX_HOME`, global OpenCode files and config, `~/.gemini`). |
| `npx ctxscale init` | Write `ctxscale.config.json` and `.github/workflows/ctxscale.yml`. |
| `npx ctxscale rules` | List all built-in checks with IDs and fix hints. |

### Trace: what a single file activates

Path-scoped rules are easy to get wrong, and their cost is invisible at launch. `ctxscale trace` simulates touching one file — for Claude `.claude/rules` with `paths:`, Cursor `.mdc` rules with `globs`, Copilot `.instructions.md` with `applyTo`, and nested OpenCode, Gemini or Cursor files. Codex has no on-touch instruction layer; its adapter says so.

```text
  ctxscale 0.2.1  ·  Claude Code  ·  trace  ·  src/api/users.ts

  WHEN CLAUDE TOUCHES THIS FILE
  ──────────────────────────────────────────────────────────────────────────
  Loaded at launch                       327 tok  (0.16% of window)
  Path-scoped rules that now load        +57 tok  (1 rule)
  ──────────────────────────────────────────────────────────────────────────
  Total for this file                    384 tok  (0.19% of 200,000 window)

  MATCHED RULES
  .claude/rules/api.md                            +57 tok  when: src/api/**/*.ts
```

### Put it on every PR

```yaml
name: context
on: [pull_request]

permissions:
  contents: read

jobs:
  ctxscale:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: Redecease/ctxscale@v0.2.1
        with:
          fail-on: warning
          # In a repo with several harnesses' files, pick the adapter:
          # args: --harness codex
```

Findings become annotations on the files in the pull request. The action supports `path`, `budget`, `window`, `fail-on`, `format`, `html`, `config`, and extra `args`. See [docs/CI.md](docs/CI.md) for Markdown job summaries, HTML artifacts, other CI systems, pre-commit hooks, and a brownfield rollout.

### Use it inside Claude Code

ctxscale ships a tiny plugin with one manual skill. It adds **zero context** until you invoke it, because the skill sets `disable-model-invocation: true`. The audit skill passes `--harness` through when you name one.

```text
/plugin marketplace add Redecease/ctxscale
/plugin install ctxscale@ctxscale
/ctxscale:audit
```

Claude runs the scan, explains the findings, asks before editing anything, and re-measures afterwards. You can pass a path or a file to trace: `/ctxscale:audit src/api/users.ts`.

A portable copy of the same audit instructions lives in [`.agents/skills/ctxscale-audit/SKILL.md`](.agents/skills/ctxscale-audit/SKILL.md) for agent setups that load `.agents/skills`.

## What ctxscale measures

The idea is identical for every adapter: instruction and rule text loaded at launch, converted with `ceil(chars ÷ 4)`. Which files count is harness-specific — see [docs/HARNESSES.md](docs/HARNESSES.md) for the full matrix. For Claude Code, the most complete adapter, this is exactly what is counted at launch:

| Layer | What is inspected | Launch cost |
| --- | --- | --- |
| **Project memory** | `CLAUDE.md`, `.claude/CLAUDE.md`, then `CLAUDE.local.md` in the working directory and each ancestor. | Full loaded text after HTML-comment stripping. |
| **AGENTS.md** | `AGENTS.md` and `.claude/AGENTS.md` across the same chain, but only when no `CLAUDE.md` / `.claude/CLAUDE.md` / `CLAUDE.local.md` exists there. Importing `@AGENTS.md` from `CLAUDE.md` also counts. | Full loaded text. |
| **Imports** | `@path` anywhere outside Markdown code. Relative to the importing file, `~` allowed, escaped spaces allowed. Four-hop limit, cycle and duplicate detection. | Loaded in full with the importing file. |
| **Project rules** | `.claude/rules/**/*.md`. Rules without `paths:` load at launch; valid `paths:` rules are conditional; invalid frontmatter makes a rule load always-on. | Full loaded text, or on match for traced files. |
| **User scope** (`--user`) | `~/.claude/CLAUDE.md`, `~/.claude/rules/**/*.md`, and user skills, commands and agents. Uses `$CLAUDE_CONFIG_DIR` when set. | Same rules as project scope. |
| **Skills, commands, agents** | `.claude/skills/<name>/SKILL.md`, `.claude/commands/**/*.md`, `.claude/agents/**/*.md`. | Visible listing entries only (`name + description + when_to_use`, capped at 1,536 characters per entry). Bodies are shown as on-demand tokens. `disable-model-invocation: true` hides an asset from Claude's listing. |

For the other adapters, the same accounting runs over their own instruction layer: Codex `AGENTS.md` chains with fallback names and the byte limit, OpenCode `AGENTS.md` plus `opencode.json(c)` instructions, Cursor `.cursorrules` / `.cursor/rules` / `AGENTS.md`, Gemini `GEMINI.md` and its `@import` trees, Copilot instructions, and portable `AGENTS.md`. HTML comments are stripped from loaded text; rule frontmatter is removed where the harness removes it.

**Not measured:** each harness's system prompt, built-in tool definitions, MCP tool schemas, auto memory (`MEMORY.md` and equivalents), plugin-provided or synced skills, managed policy files, `claudeMdExcludes` and `skillOverrides`, and — for non-Claude adapters — skills, commands and agents listings. Launch totals are the instruction and listing layer: valuable for relative tracking and budgets, not the full context window.

**Token estimates are estimates.** No provider publishes a local tokenizer for its harness, so ctxscale uses `ceil(characters ÷ 4)` and labels every number "est. tokens". Treat them as a consistent yardstick, not a billing figure.

## 30 checks, tuned for signal

Every finding has a stable ID you can override in config. Full catalog with examples: [docs/RULES.md](docs/RULES.md).

| Group | Checks |
| --- | --- |
| **Size & budget** | `size/always-on-budget` (warning over budget, error over 2×), `size/file-lines` (over 200 loaded lines), `size/file-chars` (at or above 40,000 loaded characters). |
| **Imports** | `import/missing`, `import/cycle`, `import/depth-exceeded` (beyond four hops for Claude, five for Gemini), `import/duplicate`, `import/external` (needs approval in project files), `import/expensive` (top-level import over 1,000 tokens). |
| **Memory & scope** | `memory/agents-md-ignored`, `memory/local-not-ignored` (checks `.gitignore`), `memory/both-locations`, `memory/no-instructions`. |
| **Rule frontmatter** | `rules/invalid-frontmatter` (Claude loads it always-on), `rules/invalid-path-pattern` (invalid glob matches nothing). |
| **Secrets** | `secret/exposed`: Anthropic, API, GitHub, AWS, Slack, Stripe and Google tokens, private key blocks, and placeholder-aware credential assignments. The matched value is never printed. |
| **Content quality** | `content/contradiction` (package managers, quotes, semicolons, indentation, lockfile policy, test runners, `always`/`never` pairs), `content/duplicate`, `content/vague`, `content/empty-file`. |
| **Skills, commands & agents** | `assets/missing-description`, `assets/invalid-frontmatter`, `assets/entry-too-long` (over 1,536 listing characters), `assets/body-large`. |
| **Harness adapters** | `harness/limit-reached`, `harness/shadowed-file`, `harness/invalid-frontmatter`, `harness/invalid-pattern`, `harness/not-counted`, `harness/invalid-config`. |

Content checks run on every adapter's launch documents, and hints adapt to the active harness. Claude-only checks (`rules/*`, `memory/both-locations`, `assets/*`) never fire for other adapters.

Contradiction detection is deliberately conservative. It ignores code blocks and headings, understands double negations such as "don't forget to use pnpm", and only compares directives that clearly address the same topic. If a rule is noisy in your repo, turn that one rule down instead of giving up the rest. Harness findings work the same way: `"harness/*": "warning"` or `"harness/not-counted": "off"`.

## Configuration

Add `ctxscale.config.json` to the scanned root:

```json
{
  "budget": 4000,
  "contextWindow": 200000,
  "failOn": "error",
  "harness": "auto",
  "includeUser": false,
  "rules": {
    "content/vague": "off",
    "content/*": "warning",
    "secret/exposed": "error"
  }
}
```

`harness` accepts `"auto"` or an adapter ID (`claude`, `codex`, `opencode`, `cursor`, `gemini`, `copilot`, `agents`); `--harness` overrides it. Flags override config; config overrides defaults. `budget: 0` disables the budget check. `failOn` accepts `error`, `warning` or `none`. Unknown keys and unknown rule IDs are hard errors, so a typo cannot silently weaken CI. Full details: [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Programmatic API

The CLI is a thin shell over an exported API. Everything is synchronous and local.

```ts
import { resolveHarnessId, scanProject, traceProject, lintText } from 'ctxscale';

const result = scanProject({ root: process.cwd() }); // omit harness for auto-detection
console.log(result.harness, result.totals.launchTokens, result.counts, result.status);

const codex = scanProject({ root: process.cwd(), harness: 'codex' });
console.log(resolveHarnessId(process.cwd(), 'auto'), codex.totals.launchTokens);

const trace = traceProject({ root: process.cwd(), harness: 'cursor', file: 'src/api/users.ts' });
console.log(trace.added.map((rule) => rule.path));

// Lint a pasted instruction file with the same content rules the CLI uses (also used by the browser demo).
const findings = lintText('# Rules\n\nWrite clean code.\n');
```

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Pass (or command succeeded). |
| `1` | Scan completed and findings reached `--fail-on`. Reports, JSON, HTML and annotations are still written. |
| `2` | Usage, config, or runtime error. Details on stderr. |

## Docs

- [docs/HARNESSES.md](docs/HARNESSES.md) — adapter support matrix, auto-detection, exact scope and limits per harness.
- [docs/RULES.md](docs/RULES.md) — every check, default severity and fix hint (generated from the rule catalog).
- [docs/CONFIGURATION.md](docs/CONFIGURATION.md) — config reference, precedence, rollout plan.
- [docs/CI.md](docs/CI.md) — composite action inputs, job summaries, artifacts, other CI systems, hooks.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — context model, adapter layer, scanning pipeline, invariants, known gaps.
- [docs/RELEASING.md](docs/RELEASING.md) — maintainer release checklist.
- [CONTRIBUTING.md](CONTRIBUTING.md) — dev setup, adding rules and adapters, good first contributions.
- [AGENTS.md](AGENTS.md) — the same contributor guide for coding agents working in this repository.

## Development

```bash
npm ci
npm run typecheck
npm test
npm run build
npm run demo          # scan examples/messy
npm run site:demo     # bundle the browser demo for site/
```

Requires Node.js 22+ for development; the published CLI supports Node.js 20+. The analysis core in `src/core/` has no Node dependencies so the landing page demo runs the same rule code in the browser.

## Honest limits

- Launch totals cover instruction files, resolved imports, always-on rules and visible asset listings for Claude Code. For Codex, OpenCode, Cursor, Gemini CLI, GitHub Copilot and portable `AGENTS.md`, they cover the instruction and rule layer only — skills, commands and agents listings for those harnesses are not counted yet.
- Token numbers are estimates (`chars ÷ 4`), best for tracking changes over time. Short English instructions and code-heavy blocks can differ by 10–20% or more from any provider's tokenizer.
- Import handling mirrors documented behavior (four hops for Claude, five for Gemini, relative to importer, `~`, escaped spaces). Undocumented edge cases may differ; each harness's own inspector (`/context all`, `/doctor`, Codex logs) remains the source of truth for a live session.
- `claudeMdExcludes` and `skillOverrides` from Claude settings are not applied yet.
- Rules live in `.claude/rules/` at the scanned root; rules in subdirectory `.claude/rules/` folders that load on demand are not enumerated.
- Per-adapter approximations are listed in [docs/HARNESSES.md](docs/HARNESSES.md): for example Codex custom `project_root_markers`, Cursor user/team rules and plain `.md` rules in `.cursor/rules`, Gemini custom import depth and trusted-root settings, and Copilot nested `AGENTS.md` precedence.
- ctxscale is not affiliated with or endorsed by Anthropic, OpenAI, GitHub, Cursor, Google or any other harness vendor. Claude, Claude Code, Codex, GitHub Copilot, Cursor and Gemini are trademarks of their respective owners.

## License

[MIT](LICENSE) © Redecease.
