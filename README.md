<p align="center">
  <img src="assets/banner.svg" alt="ctxscale — X-ray what Claude Code loads before it answers" width="100%">
</p>

<p align="center">
  <a href="https://github.com/Redecease/ctxscale/actions/workflows/ci.yml"><img src="https://github.com/Redecease/ctxscale/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/ctxscale"><img src="https://img.shields.io/npm/v/ctxscale.svg" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-14150f.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A520-14150f.svg" alt="Node 20 or newer">
</p>

**Your CLAUDE.md is heavier than you think.** ctxscale is the missing context budget for Claude Code. It shows what loads before your first prompt, lints the files and skills behind it, and fails pull requests that make your agent heavier or less consistent.

One command. Zero runtime dependencies. Nothing leaves your machine.

```bash
npx ctxscale
```

```text
  ctxscale 0.1.0  ·  project scope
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

That output is the real result for [`examples/messy`](examples/messy). [Open the full HTML report](https://redecease.github.io/ctxscale/example-report.html) or play with the live demo at **[redecease.github.io/ctxscale](https://redecease.github.io/ctxscale/)**.

## Why ctxscale exists

Anthropic's own guidance for Claude Code is clear: keep `CLAUDE.md` under 200 lines, keep instructions consistent because conflicting rules let Claude pick either one, and remember that `@import`s load in full — splitting a file does not save context. Skills and commands only load on demand, but their listing entries still cost tokens on every turn.

In practice, instruction setups drift:

- a `CLAUDE.md` grows into a dumping ground, then gets split into imports that all load anyway;
- "Use pnpm" and "Use npm" live in different files, or two generations of a style guide contradict each other;
- an import points to a file that was renamed six months ago;
- a skill has no description, so Claude never invokes it;
- a token or password ends up in an always-on file;
- a path-scoped rule is written with `paths: src/**.ts` and silently loads on every file.

Claude Code's `/context` and `/doctor` help inside a session. ctxscale is the piece you can run locally in one command, put in a pre-commit hook, gate in CI, and point at a whole repository.

## What it does

| Command | What you get |
| --- | --- |
| `npx ctxscale` | Scan the current directory. Pretty report by default, exit code 1 on errors. |
| `npx ctxscale scan . --format markdown` | A Markdown report for PR comments or `$GITHUB_STEP_SUMMARY`. |
| `npx ctxscale scan . --format github` | GitHub annotations on findings, plus one summary notice. |
| `npx ctxscale scan . --json` | Stable JSON for dashboards and custom policy. No raw file text in the result. |
| `npx ctxscale scan . --html report.html` | A self-contained HTML report. No scripts, fonts, or network. |
| `npx ctxscale trace src/api/users.ts` | Launch load **plus** path-scoped rules that load when Claude touches that file. |
| `npx ctxscale scan . --user` | Include personal scope from `~/.claude` or `$CLAUDE_CONFIG_DIR`. |
| `npx ctxscale init` | Write `ctxscale.config.json` and `.github/workflows/ctxscale.yml`. |
| `npx ctxscale rules` | List all built-in checks with IDs and fix hints. |

### Trace: what a single file activates

Path-scoped rules are easy to get wrong, and their cost is invisible at launch. `ctxscale trace` simulates touching one file:

```text
  ctxscale 0.1.0  ·  trace  ·  src/api/users.ts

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
      - uses: Redecease/ctxscale@v0.1.0
        with:
          fail-on: warning
```

Findings become annotations on the files in the pull request. The action supports `path`, `budget`, `window`, `fail-on`, `format`, `html`, `config`, and extra `args`. See [docs/CI.md](docs/CI.md) for Markdown job summaries, HTML artifacts, other CI systems, pre-commit hooks, and a brownfield rollout.

### Use it inside Claude Code

ctxscale ships a tiny plugin with one manual skill. It adds **zero context** until you invoke it, because the skill sets `disable-model-invocation: true`.

```text
/plugin marketplace add Redecease/ctxscale
/plugin install ctxscale@ctxscale
/ctxscale:audit
```

Claude runs the scan, explains the findings, asks before editing anything, and re-measures afterwards. You can pass a path or a file to trace: `/ctxscale:audit src/api/users.ts`.

## What ctxscale measures

ctxscale mirrors Claude Code's documented loading behavior. This is exactly what is counted at launch:

| Layer | What is inspected | Launch cost |
| --- | --- | --- |
| **Project memory** | `CLAUDE.md`, `.claude/CLAUDE.md`, then `CLAUDE.local.md` in the working directory and each ancestor. | Full loaded text after HTML-comment stripping. |
| **AGENTS.md** | `AGENTS.md` and `.claude/AGENTS.md` across the same chain, but only when no `CLAUDE.md` / `.claude/CLAUDE.md` / `CLAUDE.local.md` exists there. Importing `@AGENTS.md` from `CLAUDE.md` also counts. | Full loaded text. |
| **Imports** | `@path` anywhere outside Markdown code. Relative to the importing file, `~` allowed, escaped spaces allowed. Four-hop limit, cycle and duplicate detection. | Loaded in full with the importing file. |
| **Project rules** | `.claude/rules/**/*.md`. Rules without `paths:` load at launch; valid `paths:` rules are conditional; invalid frontmatter makes a rule load always-on. | Full loaded text, or on match for traced files. |
| **User scope** (`--user`) | `~/.claude/CLAUDE.md`, `~/.claude/rules/**/*.md`, and user skills, commands and agents. Uses `$CLAUDE_CONFIG_DIR` when set. | Same rules as project scope. |
| **Skills, commands, agents** | `.claude/skills/<name>/SKILL.md`, `.claude/commands/**/*.md`, `.claude/agents/**/*.md`. | Visible listing entries only (`name + description + when_to_use`, capped at 1,536 characters per entry). Bodies are shown as on-demand tokens. `disable-model-invocation: true` hides an asset from Claude's listing. |

**Not measured:** Claude Code's system prompt, built-in tool definitions, MCP tool schemas, auto memory (`MEMORY.md`), plugin-provided skills/commands/agents, skills synced from claude.ai, managed policy files, `claudeMdExcludes`, or `skillOverrides`. Launch totals are the instruction and listing layer — valuable for relative tracking and budgets, not the full context window.

**Token estimates are estimates.** Anthropic does not publish a local tokenizer for Claude, so ctxscale uses `ceil(characters ÷ 4)` and labels every number "est. tokens". Treat them as a consistent yardstick, not a billing figure.

## 24 checks, tuned for signal

Every finding has a stable ID you can override in config. Full catalog with examples: [docs/RULES.md](docs/RULES.md).

| Group | Checks |
| --- | --- |
| **Size & budget** | `size/always-on-budget` (warning over budget, error over 2×), `size/file-lines` (over 200 loaded lines), `size/file-chars` (at or above 40,000 loaded characters). |
| **Imports** | `import/missing`, `import/cycle`, `import/depth-exceeded` (beyond four hops), `import/duplicate`, `import/external` (needs approval in project files), `import/expensive` (top-level import over 1,000 tokens). |
| **Memory & scope** | `memory/agents-md-ignored`, `memory/local-not-ignored` (checks `.gitignore`), `memory/both-locations`, `memory/no-instructions`. |
| **Rule frontmatter** | `rules/invalid-frontmatter` (Claude loads it always-on), `rules/invalid-path-pattern` (invalid glob matches nothing). |
| **Secrets** | `secret/exposed`: Anthropic, API, GitHub, AWS, Slack, Stripe and Google tokens, private key blocks, and placeholder-aware credential assignments. The matched value is never printed. |
| **Content quality** | `content/contradiction` (package managers, quotes, semicolons, indentation, lockfile policy, test runners, `always`/`never` pairs), `content/duplicate`, `content/vague`, `content/empty-file`. |
| **Skills, commands & agents** | `assets/missing-description`, `assets/invalid-frontmatter`, `assets/entry-too-long` (over 1,536 listing characters), `assets/body-large`. |

Contradiction detection is deliberately conservative. It ignores code blocks and headings, understands double negations such as "don't forget to use pnpm", and only compares directives that clearly address the same topic. If a rule is noisy in your repo, turn that one rule down instead of giving up the rest.

## Configuration

Add `ctxscale.config.json` to the scanned root:

```json
{
  "budget": 4000,
  "contextWindow": 200000,
  "failOn": "error",
  "includeUser": false,
  "rules": {
    "content/vague": "off",
    "content/*": "warning",
    "secret/exposed": "error"
  }
}
```

Flags override config; config overrides defaults. `budget: 0` disables the budget check. `failOn` accepts `error`, `warning` or `none`. Unknown keys and unknown rule IDs are hard errors, so a typo cannot silently weaken CI. Full details: [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

## Programmatic API

The CLI is a thin shell over an exported API. Everything is synchronous and local.

```ts
import { scanProject, traceProject, lintText } from 'ctxscale';

const result = scanProject({ root: process.cwd() });
console.log(result.totals.launchTokens, result.counts, result.status);

const trace = traceProject({ root: process.cwd(), file: 'src/api/users.ts' });
console.log(trace.added.map((rule) => rule.path));

// Lint a pasted CLAUDE.md with the same content rules the CLI uses (also used by the browser demo).
const findings = lintText('# Rules\n\nWrite clean code.\n');
```

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Pass (or command succeeded). |
| `1` | Scan completed and findings reached `--fail-on`. Reports, JSON, HTML and annotations are still written. |
| `2` | Usage, config, or runtime error. Details on stderr. |

## Docs

- [docs/RULES.md](docs/RULES.md) — every check, default severity and fix hint (generated from the rule catalog).
- [docs/CONFIGURATION.md](docs/CONFIGURATION.md) — config reference, precedence, rollout plan.
- [docs/CI.md](docs/CI.md) — composite action inputs, job summaries, artifacts, other CI systems, hooks.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — context model, scanning pipeline, invariants, known gaps.
- [docs/RELEASING.md](docs/RELEASING.md) — maintainer release checklist.
- [CONTRIBUTING.md](CONTRIBUTING.md) — dev setup, adding rules, good first contributions.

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

- Launch totals cover instruction files, resolved imports, always-on rules and visible asset listings. They are not a complete count of Claude Code's context window.
- Token numbers are estimates (`chars ÷ 4`), best for tracking changes over time. Short English instructions and code-heavy blocks can differ by 10–20% or more from Claude's tokenizer.
- Import handling mirrors documented behavior (four hops, relative to importer, `~`, escaped spaces). Undocumented edge cases may differ; `/context all` and `/doctor` inside Claude Code remain the source of truth for a live session.
- `claudeMdExcludes` and `skillOverrides` from Claude settings are not applied yet.
- Rules live in `.claude/rules/` at the scanned root; rules in subdirectory `.claude/rules/` folders that load on demand are not enumerated.
- ctxscale is not affiliated with or endorsed by Anthropic. Claude and Claude Code are trademarks of Anthropic.

## License

[MIT](LICENSE) © Redecease.
