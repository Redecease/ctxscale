# Changelog

All notable changes to ctxscale are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## [0.2.1] — 2026-12-26

Metadata and credit update for the maintainer's GitHub profile rename to [`Redecease`](https://github.com/Redecease). No runtime behavior changed.

### Changed

- Repository, issue, security, docs, badge, Action and site links now point to `github.com/Redecease/ctxscale`; the site and package homepage use `https://redecease.github.io/ctxscale/`.
- npm `author`, `repository`, `homepage` and `bugs` metadata, plugin/marketplace author fields, `action.yml` author, issue template contacts and the code-of-conduct contact now credit Redecease.
- MIT copyright and README credits now name Redecease.
- Action and docs examples pin `@v0.2.1` and `ctxscale@0.2.1`.

## [0.2.0] — 2026-12-25

Multi-harness release: ctxscale now measures what seven coding-agent harnesses load before they answer, with the same budget, content checks and reports.

### Added

- **Harness adapters** selected with `--harness <auto|claude|codex|opencode|cursor|gemini|copilot|agents>` or `"harness"` in `ctxscale.config.json`. Default is `auto`, which detects the harness from project files (Claude Code markers first, then OpenCode, Cursor, GitHub Copilot, Gemini CLI, Codex, portable `AGENTS.md`, and finally Claude Code).
- **`ctxscale harnesses`** lists the adapters and what each measures.
- **Codex adapter:** global (`$CODEX_HOME`, `--user`) and project chain from the nearest Git root to the working directory; `AGENTS.override.md`, `AGENTS.md` and `project_doc_fallback_filenames` precedence; first non-empty file per directory; `project_doc_max_bytes` limit (32 KiB default) read from `config.toml`.
- **OpenCode adapter:** global and workspace `AGENTS.md` up toward home with per-directory `CLAUDE.md` fallback, `opencode.json(c)` `instructions` files and globs, `OPENCODE_DISABLE_PROJECT_CONFIG` / `OPENCODE_DISABLE_CLAUDE_CODE` switches, and nested `AGENTS.md` on touch.
- **Cursor adapter:** `.cursorrules`, root and nested `AGENTS.md`, and `.cursor/rules/**/*.mdc` with `alwaysApply`, `globs` and `description` frontmatter; glob-scoped rules load in `trace`.
- **Gemini CLI adapter:** `GEMINI.md` chain from `~/.gemini` (with `--user`) and project root to working directory, `context.fileName` settings, `@import` expansion up to five levels, and nested `GEMINI.md` on touch.
- **GitHub Copilot adapter:** `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md` with `applyTo` globs, and root `AGENTS.md` (then `CLAUDE.md`, then `GEMINI.md`) fallback.
- **Portable `AGENTS.md` adapter:** project-root-to-working-directory `AGENTS.md` baseline for harnesses without a dedicated adapter.
- **Six harness-specific checks** (catalog now 30): `harness/limit-reached`, `harness/shadowed-file`, `harness/invalid-frontmatter`, `harness/invalid-pattern`, `harness/not-counted`, `harness/invalid-config`.
- `scanProject()` / `traceProject()` results include the resolved `harness` and `options.harness`; programmatic exports add `resolveHarnessId`, `detectHarness`, `HARNESS_IDS`, `HARNESS_INFO` and `HARNESS_SETTINGS`.
- `docs/HARNESSES.md`: support matrix, auto-detection order, measured scope and honest limits for every adapter.
- Root `AGENTS.md` contributor guide and a portable `ctxscale-audit` skill in `.agents/skills/`.

### Changed

- Reports name the active harness (`ctxscale 0.2.0 · Codex · project scope` and equivalents in Markdown, HTML and trace). Rule hints adapt to the active harness instead of referring to Claude-only paths.
- `ctxscale init` writes `"harness": "auto"` to the generated config and uses a harness-neutral workflow step name.
- `--user` now covers the global instruction scope of the active adapter (`$CODEX_HOME`, OpenCode global files and config, `~/.gemini`, `~/.claude`).

### Known limits

- Non-Claude adapters measure the instruction and rule layer. Skills, commands, agent listings and MCP configuration for those harnesses are not counted yet; Claude Code keeps its existing skill/command/agent listing coverage.
- Each adapter documents its approximations in [docs/HARNESSES.md](docs/HARNESSES.md): for example Codex custom `project_root_markers`, Cursor user/team rules and `.md` rules, Gemini custom import depth, and Copilot nested `AGENTS.md` precedence are not modeled.
- Token counts remain estimates (`ceil(chars / 4)`), not any provider's tokenizer.

## [0.1.0] — 2026-12-25

First public release.

### Added

- `ctxscale` / `ctxscale scan [path]`: measures the always-on launch load for Claude Code — project and ancestor memory, `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md` fallback, `.claude/rules/`, `@import` trees (four-hop limit), and the listing cost of skills, legacy commands and agents (1,536-character entry cap).
- `--user` scope for `~/.claude` / `$CLAUDE_CONFIG_DIR` memory, rules, skills, commands and agents.
- `ctxscale trace <file>`: shows the launch load plus path-scoped rules that load when Claude touches a file.
- 24 lint rules across size, imports, memory, rules, secrets, content quality and assets. Contradiction checks cover package managers, quotes, semicolons, indentation, lockfile policy, test runners and `always`/`never` pairs.
- Output formats: pretty terminal, Markdown, GitHub annotations, JSON, and a self-contained HTML report (`--html`).
- `ctxscale.config.json`: budget, context window, `failOn`, `includeUser`, and per-rule severity overrides including `group/*` wildcards.
- `ctxscale init`: writes a config and GitHub Actions workflow.
- Composite GitHub Action (`Redecease/ctxscale@v0.1.0`) and reusable CI workflows.
- `ctxscale rules`: lists every built-in check.
- Claude Code plugin marketplace: `/plugin marketplace add Redecease/ctxscale`, `/plugin install ctxscale@ctxscale`, then `/ctxscale:audit` (zero context cost until invoked).
- Programmatic API exported from the package (`scanProject`, `traceProject`, `analyzeModel`, `lintText`, `matchGlob`, and more).
- Offline interactive landing page and browser demo that reuses the same content rules as the CLI.

### Known limits

- Token counts are estimates (`ceil(chars / 4)`), not Anthropic's tokenizer.
- Claude Code's system prompt, built-in tools, MCP tool schemas, auto memory, plugin/MCP listings and synced claude.ai skills are not measured.
- `skillOverrides` and `claudeMdExcludes` from Claude settings are not applied.
- Managed policy `CLAUDE.md` files are not scanned.
