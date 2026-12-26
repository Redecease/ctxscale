# Architecture

ctxscale answers one question first: **what reaches the active coding agent's context before the user types anything, and what is wrong with it?** Everything else — lint findings, budgets, traces, reports — is built on that accounting. The same pipeline serves Claude Code, Codex, OpenCode, Cursor, Gemini CLI, GitHub Copilot and portable `AGENTS.md` setups, one adapter per harness.

## Design constraints

- **Zero runtime dependencies.** The published package ships only compiled JavaScript. Install and startup stay tiny, and there is no supply chain beyond Node itself.
- **Local only.** No network requests, telemetry, or code execution from the scanned project. `@import` files are read as text; remote config entries are reported as not counted and never fetched.
- **Honest numbers.** No provider publishes a local tokenizer for its harness, so every token figure is `ceil(chars / 4)` and labeled "est. tokens". The HTML report, terminal output, README and landing page all say so.
- **Pure core.** `src/core/` imports nothing from `node:*`. The browser demo imports the same rules and analyzers through esbuild, so a rule only has to be written once.
- **One pipeline, many adapters.** Every adapter produces the same `ScanModel`. Budgets, content rules, severity overrides, counts and reports run once in `analyzeModel()`. Adapter-specific behavior lives in discovery, precedence, limits and structural findings only.

## Data flow

```text
argv ──► cli.ts ──► config.ts (flags > ctxscale.config.json > defaults, incl. harness)
                        │
                        ▼
              scanner.ts: buildScanModel()
                ├─ harness.ts: resolveHarnessId(root, harness) — auto-detect or explicit
                ├─ claude adapter (in scanner.ts):
                │    user scope + memory/AGENTS chain + .claude/rules + @imports + assets
                └─ other adapters (src/harnesses/):
                     codex.ts · opencode.ts · cursor.ts · gemini.ts · copilot.ts · agents.ts
                     ├─ addInstruction(): strip comments/frontmatter, token metrics, optional @imports
                     ├─ conditional files (Cursor globs, nested AGENTS.md / GEMINI.md)
                     └─ structural findings (harness/*, import/* for Gemini) + notes
                        │
                        ▼  ScanModel { harness, docs, rootFiles, assets, structuralFindings, notes }
              core/analyze.ts: analyzeModel()
                ├─ size rules + budget check
                ├─ core/rules.ts: lintContent() + lintAssets()
                ├─ harness-aware hints + severity overrides + sorting + counts
                └─ totals + pass/fail
                        │
                        ▼  ScanResult (serializable; no raw file contents)
          report.ts / report-html.ts ──► pretty, markdown, github, json, html
```

`traceProject()` reuses the same model and adds conditional files — path-scoped rules and nested directory instructions — whose patterns match one target file. `initProject()` writes a config and workflow and never scans.

## Harness resolution

- `harness` is `"auto"` (default), or one of `claude`, `codex`, `opencode`, `cursor`, `gemini`, `copilot`, `agents`. `--harness` overrides `ctxscale.config.json`, which overrides `auto`.
- `src/harness.ts` holds the adapter catalog (`HARNESS_IDS`, `HARNESS_INFO`, `harnessLabel`), auto-detection (`detectHarness`, `resolveHarnessId`), project-root helpers (`findProjectRoot`, `chainFromProjectRoot`), and non-Claude hint overrides (`harnessHint`).
- Auto-detection checks markers at the scanned root in a fixed order and returns the first match: Claude Code (`CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `.claude/AGENTS.md`, `.claude/rules/`, `.claude/settings*.json`, `.claude-plugin/`) → OpenCode (`opencode.json(c)`, `.opencode/`) → Cursor (`.cursor/rules/`, `.cursorrules`, `.cursor/`) → GitHub Copilot (`.github/copilot-instructions.md`, `.github/instructions/`) → Gemini CLI (`GEMINI.md`, `.gemini/`) → Codex (`.codex/`, `AGENTS.override.md`) → portable `AGENTS.md` → Claude Code. A repository with markers for several harnesses therefore needs an explicit choice.

## Harness context and adapters

`src/harnesses/loader.ts` defines `HarnessContext { root, homeDir, env, includeUser, docs, rootFiles, assets, findings, notes }` and shared helpers:

- `addInstruction()` is the single entry point for adding an instruction or rule file. It strips HTML comments, takes a frontmatter-stripped body and line offset when the adapter supplies one, computes `ownTokens/ownChars/ownLines`, pushes `LoadedFile` and `LintDoc`, and builds the `imports` tree. With `imports: 'gemini'` it expands `@import`s recursively up to five levels (`import/depth-exceeded` beyond that), emitting the usual missing, cycle, duplicate and expensive-import findings. Gemini imports may resolve to absolute paths; they are not flagged as external.
- `nestedNamedFiles()` and `dirPattern()` find files below the working directory and turn each directory into a `dir/**` conditional pattern for `trace`.
- `walkFiles`, glob resolution (`resolveFileGlob`), `parseJsonc`, `readText` and display-path helpers keep filesystem conventions consistent across adapters.

Each adapter (`src/harnesses/<id>.ts`) is a synchronous filesystem reader that populates the context. `src/harnesses/index.ts` dispatches by `HarnessId` (Claude Code lives in `src/scanner.ts`). Structural findings use the shared catalog and the `harness/*` IDs: `limit-reached`, `shadowed-file`, `invalid-frontmatter`, `invalid-pattern`, `not-counted`, `invalid-config`.

The exact measured scope, configuration switches, verification date and known gaps per adapter are documented in [HARNESSES.md](HARNESSES.md). That file is the contract for "what ctxscale counts for harness X"; update it whenever an adapter starts or stops measuring something.

## The context model

### Claude Code adapter (`src/scanner.ts`)

The behavior mirrors Claude Code's documented memory, rules and skills loading (see the official [memory docs](https://code.claude.com/docs/en/memory) and [skills docs](https://code.claude.com/docs/en/skills)). The details that matter:

#### Memory files

- Project chain: every directory from the top-most ancestor down to the working directory, excluding the filesystem root. Each directory contributes `CLAUDE.md`, `.claude/CLAUDE.md`, then `CLAUDE.local.md`, if present.
- Scope labels: `project` for `CLAUDE.md` and `.claude/CLAUDE.md`, `local` for `CLAUDE.local.md`, `user` for `~/.claude/CLAUDE.md` or `$CLAUDE_CONFIG_DIR/CLAUDE.md`.
- `~/.claude/CLAUDE.md` is never treated as an ancestor project file, even when scanning a project below the home directory. Otherwise `--user` would count it twice.
- If no `CLAUDE.md`, `.claude/CLAUDE.md` or `CLAUDE.local.md` exists anywhere in the chain, every `AGENTS.md` and `.claude/AGENTS.md` in the chain loads instead. Explicit project-instruction settings (`claude-md-and-agents-md`, `managed-only`, etc.) are not read.
- If a CLAUDE file exists and a root `AGENTS.md` (or `.claude/AGENTS.md`) is present but not imported, `memory/agents-md-ignored` warns. An `@AGENTS.md` import counts as loaded.

#### Rules

- `.claude/rules/**/*.md` (recursively, symlinked directories followed once).
- YAML frontmatter is parsed with a small, purpose-built parser in `src/core/frontmatter.ts` that handles the fields ctxscale needs: `paths` (block list, inline list, or comma-separated string), plus `description`, `name`, `when_to_use` and `disable-model-invocation` for assets.
- A rule with a non-empty valid `paths` list is **conditional**: excluded from launch totals, included in `trace` when a pattern matches the target file. Invalid YAML in `paths` makes Claude load the rule always-on, so ctxscale does the same and emits `rules/invalid-frontmatter`.
- An invalid glob pattern matches no files, while the rule's other patterns keep working. ctxscale validates each pattern and emits `rules/invalid-path-pattern`.
- Frontmatter is removed from a rule's loaded text and token count. HTML comments are removed from all loaded text.

#### Imports

- Parsed outside Markdown code spans and fenced blocks, so examples in backticks are not imports.
- `@path` resolves relative to the importing file; `~` resolves to the home directory; escaped spaces (`@Design\ Docs/file.md`) are supported; quoted paths (`@"..."`) are ignored. On Windows, imports that still contain backslash separators after escaped spaces are flagged and not loaded, matching the documentation's forward-slash requirement.
- Missing unresolved tokens that look like scoped packages (`@anthropic-ai/sdk`, `@scope/pkg`) are ignored. A token that resolves to a real file is always loaded. A missing token is reported only when it looks like a file path (path prefix, extension, backslash) to avoid false errors in prose.
- Maximum depth is four hops. Deeper imports emit `import/depth-exceeded` and are not read.
- A file already on the current stack is a cycle; a file already loaded elsewhere in the same import tree is a duplicate and counted once. Each root file gets its own tree.
- Imports resolving outside the project produce `import/external` only for project-scoped files. User-scope imports do not need approval.
- Top-level imports over 1,000 estimated tokens emit `import/expensive`.

#### Assets

- Skills: `.claude/skills/<name>/SKILL.md` (one level; `.trash` and `synced` skipped).
- Commands: `.claude/commands/**/*.md` (legacy commands, recursively).
- Agents: `.claude/agents/**/*.md` (recursively).
- Only visible assets count toward the always-on listing: `disable-model-invocation: true` hides an asset from Claude entirely. Listing characters are `name + description + when_to_use`, capped at 1,536 per entry. Listing tokens = `ceil(capped chars / 4)`.
- Bodies are counted as on-demand tokens but never added to launch totals.

### Other adapters (`src/harnesses/`)

Non-Claude adapters measure the instruction and rule layer: the files each harness loads at launch, plus conditional rules or nested files that `trace` adds for a target path. They use the same `addInstruction` accounting and never populate assets, so `assets/*` rules do not fire for them. Shared content and size rules apply to their launch documents, and rule hints/messages switch to harness-neutral wording through `harnessHint()`.

Key behaviors (full details in [HARNESSES.md](HARNESSES.md)):

- **Codex** (`codex.ts`): reads `$CODEX_HOME` (with `--user`) and the project chain from the nearest `.git` root to the working directory. In each directory it picks the first non-empty file among `AGENTS.override.md`, `AGENTS.md`, then `project_doc_fallback_filenames`. `config.toml` values (`project_doc_fallback_filenames`, `project_doc_max_bytes`) are parsed with a small single-line TOML reader; the default byte cap is 32 KiB. Codex has no on-touch instruction layer.
- **OpenCode** (`opencode.ts`): combines global `AGENTS.md` (with fallback `~/.claude/CLAUDE.md`), directories from the workspace upward (stopping before home, or at the project root outside home), per-directory `CLAUDE.md` fallback, and `opencode.json(c)` `instructions` entries. Nested `AGENTS.md` below the workspace are conditional. Environment switches `OPENCODE_DISABLE_PROJECT_CONFIG`, `OPENCODE_DISABLE_CLAUDE_CODE` and `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT` are honored.
- **Cursor** (`cursor.ts`): `.cursorrules`, root `AGENTS.md`, `.cursor/rules/**/*.mdc` with `alwaysApply` at launch and `globs` as conditional patterns; `.mdc` rules with neither are reported as not counted. Nested `AGENTS.md` files are conditional. Invalid frontmatter or patterns produce harness findings.
- **Gemini CLI** (`gemini.ts`): `GEMINI.md` (or `context.fileName` from settings) from `~/.gemini` (with `--user`) and the project-root-to-cwd chain, with `@import` expansion using the shared five-level resolver. Nested `GEMINI.md` files below cwd are conditional.
- **GitHub Copilot** (`copilot.ts`): `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md` with `applyTo` globs as conditional rules, and root `AGENTS.md` with a single root `CLAUDE.md` or `GEMINI.md` fallback. Unclosed or missing `applyTo` frontmatter is reported as invalid.
- **Portable `AGENTS.md`** (`agents.ts`): `AGENTS.md` from the project root down to the working directory. It is the baseline selected by auto-detection when only `AGENTS.md` markers exist.

### Token and size accounting

- `estimateTokens(text) = text.trim() === '' ? 0 : Math.ceil(text.length / 4)` (UTF-16 code units).
- File metrics: `ownTokens/ownChars/ownLines` for the file alone after stripping comments and (where the adapter supplies a body) frontmatter; `tokens/chars` inclusive of resolved imports. `strippedChars = max(0, rawChars - ownChars)`.
- Launch totals = sum of launch files' inclusive tokens + visible listing tokens (assets exist only in the Claude Code adapter).
- A rule or nested file that is conditionally loaded has `load: 'conditional'`, is excluded from launch totals even though it is listed in `files`, and contributes to `conditionalRuleTokens` / `conditionalRuleCount`.

## Content rules

`src/core/rules.ts` holds the catalog, line-oriented helpers and the content analyzers. Each document is turned into `DocLine[]` with fence detection and inline-code masking. Findings always carry the original file path and 1-based line number (frontmatter offsets are added back through `LintDoc.lineOffset`).

- **Secrets** use high-confidence token patterns plus a placeholder-aware assignment heuristic. The matched value is never included in a finding.
- **Duplicates** normalize bullets, emphasis, whitespace and trailing punctuation; lines under 30 characters, headings, tables and code fences are ignored. Each normalized line is reported once.
- **Contradictions** split non-code lines into clauses, strip double negations such as "don't forget to", and extract typed directives for package manager, quotes, semicolons, indentation, lockfile policy, test runner, and `always X` / `never X` pairs. Positive/positive with different values and positive/negative for the same value conflict. Pairs are deduplicated and capped at 20 findings.
- **Vague** patterns target phrases that cannot be verified; lines that already name a backticked command are skipped for command-like patterns.

These heuristics intentionally prefer precision over recall. If a rule is noisy in your repository, downgrade it in config and open an issue with the false positive.

## Findings pipeline

1. Structural findings are emitted while scanning (missing imports, invalid frontmatter, AGENTS.md ignored, local file not ignored, asset metadata, and the `harness/*` findings for non-Claude adapters).
2. `analyzeModel()` adds size and budget findings, then `lintContent()` and `lintAssets()`.
3. Rule overrides resolve per finding: exact ID, then `group/*`, then the emitted or catalog default. `off` removes the finding.
4. For non-Claude harnesses, `harnessHint()` replaces Claude-specific fix hints on shared rules with harness-neutral wording.
5. Findings are deduplicated by `(ruleId, file, line, message)` and sorted: severity (error, warning, info), file, line, rule ID, original order.
6. Counts and `status` are computed after overrides, so a downgraded rule cannot fail CI.

## Reports and API surface

- `renderPretty` writes a fixed-width 74-column terminal report naming the resolved harness (`ctxscale <version> · <Harness> · <scope>`). Color is opt-in through `--color` or TTY detection and is disabled by `NO_COLOR`.
- `renderMarkdown` and `renderGithub` are pure formatters over `ScanResult`; the Markdown report includes a Harness row.
- `renderHtmlReport` is a pure template with escaped values and no external requests; its headings and footer adapt to the active harness.
- `ScanResult` deliberately contains only metrics, asset metadata, findings, paths and `harness` / `options.harness`. Raw file text never enters JSON output.
- `src/index.ts` re-exports the programmatic API, including the harness catalog, `detectHarness`, `resolveHarnessId` and `parseCodexConfig`; `runCli(argv, io)` is synchronous and testable without spawning a process.

## Site and browser demo

`site/index.html` is static. `scripts/build-demo.mjs` bundles `src/core` content linting and token estimation into `site/demo.js`; the browser scans pasted text locally and renders the same findings with a different presentation. No file content leaves the page.

## Known gaps

- System prompts, built-in tools, MCP schemas, auto memory (`MEMORY.md` and equivalents), plugin-provided assets, synced skills, managed policy files and `skillOverrides` are not counted for any adapter.
- Skills, commands and agents listings are counted only for Claude Code. Non-Claude adapters measure the instruction and rule layer.
- Auto-detection uses project markers in a fixed priority order; repositories with several harnesses need an explicit `harness` value.
- Per-adapter approximations are listed in [HARNESSES.md](HARNESSES.md). When in doubt, compare with the harness's own inspection tooling (Claude Code `/context all` and `/doctor`, Codex logs, OpenCode dumps, etc.) and file an issue with both outputs.
- Token counts are estimates and should be treated as relative measurements, not billing numbers.
