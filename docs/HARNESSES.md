# Harnesses and coverage

ctxscale measures the instruction layer multiple coding agents load before a session starts. It is not tied to one vendor or one file format, and it never uploads files or calls a model.

**What is counted is always the same idea:** the instruction and rule text a harness loads at launch (plus, where applicable, conditional rules for a traced file) converted to estimated tokens with `ceil(chars ÷ 4)`. **What differs per harness is which files count, what precedence applies, and what ctxscale cannot see.**

Coverage below was checked against each harness's official documentation on **2026-12-25**. Harness behavior changes; if you find a mismatch, open an issue with your harness version and a minimal example.

## Quick start

```bash
npx ctxscale                                # auto-detect the adapter from project files
npx ctxscale --harness codex                # measure Codex loading rules
npx ctxscale --harness opencode --user      # include global OpenCode files and config
npx ctxscale trace src/api/users.ts --harness cursor
npx ctxscale harnesses                      # list adapters
```

Set the adapter persistently in `ctxscale.config.json`:

```json
{ "harness": "opencode" }
```

CLI `--harness` overrides config, which overrides `"auto"`.

## Support matrix

| Adapter (`--harness`) | Launch load counted | On touch (`trace`) | User/global scope with `--user` |
| --- | --- | --- | --- |
| `claude` (Claude Code) | `CLAUDE.md` / `.claude/CLAUDE.md` / `CLAUDE.local.md` hierarchy, `AGENTS.md` fallback, `.claude/rules/`, `@import` trees, visible skill/command/agent listings | Rules with `paths:`; imported files are always resolved | `~/.claude/CLAUDE.md` (or `$CLAUDE_CONFIG_DIR`), user rules and assets |
| `codex` (Codex) | Global and project `AGENTS.override.md` / `AGENTS.md` / fallback names, first non-empty per directory, byte limit | None (Codex builds the chain once per run) | `$CODEX_HOME` (default `~/.codex`) instruction file |
| `opencode` (OpenCode) | Global and workspace `AGENTS.md` with `CLAUDE.md` fallback, `opencode.json(c)` `instructions` files and globs | Nested `AGENTS.md` below the workspace | Global `AGENTS.md` or `~/.claude/CLAUDE.md`, plus global `opencode.json(c)` instructions |
| `cursor` (Cursor) | `.cursorrules`, root `AGENTS.md`, always-applied and glob-scoped `.cursor/rules/**/*.mdc` | Glob-attached `.mdc` rules and nested `AGENTS.md` | Not measured yet |
| `gemini` (Gemini CLI) | `GEMINI.md` (or `context.fileName`) from `~/.gemini` and project root to cwd, `@import` trees | Nested `GEMINI.md` files below cwd | `~/.gemini/<configured names>` |
| `copilot` (GitHub Copilot) | `.github/copilot-instructions.md`, root `AGENTS.md` or single root `CLAUDE.md` / `GEMINI.md` fallback | `.github/instructions/**/*.instructions.md` with `applyTo` globs | Not measured yet |
| `agents` (portable) | `AGENTS.md` from project root to cwd (baseline semantics for any AGENTS.md harness) | None | Not measured yet |

Claude Code's full accounting model is described in the [README](../README.md#what-ctxscale-measures). The sections below cover every adapter's details, including known approximations.

## Auto-detection

With `harness: "auto"` (the default), ctxscale checks project markers in this order and picks the first match:

1. **Claude Code:** `CLAUDE.md`, `.claude/CLAUDE.md`, `CLAUDE.local.md`, `.claude/AGENTS.md`, `.claude/rules/`, `.claude/settings.json`, `.claude/settings.local.json`, or `.claude-plugin/`.
2. **OpenCode:** `opencode.json`, `opencode.jsonc`, or `.opencode/`.
3. **Cursor:** `.cursor/rules/`, `.cursorrules`, or `.cursor/`.
4. **GitHub Copilot:** `.github/copilot-instructions.md` or `.github/instructions/`.
5. **Gemini CLI:** `GEMINI.md` or `.gemini/`.
6. **Codex:** `.codex/` or `AGENTS.override.md`.
7. **Portable AGENTS.md:** any `AGENTS.md` from the project root to the working directory.
8. Otherwise **Claude Code** (an empty project gets Claude Code's `memory/no-instructions` note).

`.claude/skills/` alone is not a Claude Code marker, so an OpenCode project using the `.claude/skills` compatibility path is still detected as OpenCode.

A repository with several harnesses' files needs an explicit `--harness` or config value. For example, a repo with both `CLAUDE.md` and `.cursor/rules/` auto-detects as Claude Code; use `--harness cursor` to measure it as Cursor. If you only have `AGENTS.md`, auto-detection picks the portable `agents` baseline; use `--harness codex` (or opencode, cursor, etc.) for that harness's richer rules.

## Claude Code (`--harness claude`)

- Memory and ancestor chain, `AGENTS.md` fallback, `.claude/rules/` with `paths:`, `@import` expansion up to four hops, and visible skill/command/agent listing entries.
- `--user` adds `~/.claude/CLAUDE.md` (or `$CLAUDE_CONFIG_DIR/CLAUDE.md`), user rules and user assets.
- Not counted: system prompt, built-in tools, MCP tool schemas, auto memory (`MEMORY.md`), plugin-provided assets, synced skills, managed policy, `claudeMdExcludes` and `skillOverrides`.

## Codex (`--harness codex`)

Sources: [Custom instructions with AGENTS.md](https://developers.openai.com/codex/guides/agents-md), [Advanced configuration](https://developers.openai.com/codex/config-file/config-advanced).

- **Global scope (`$CODEX_HOME`, default `~/.codex`), only with `--user`:** reads the first non-empty file of `AGENTS.override.md`, then `AGENTS.md`. A shadowed non-empty file is reported as `harness/shadowed-file`.
- **Project scope:** from the project root (nearest `.git`) down to the working directory. If there is no Git root, only the working directory is checked. In each directory, ctxscale picks the first non-empty file in this order:
  1. `AGENTS.override.md`
  2. `AGENTS.md`
  3. fallback names from `project_doc_fallback_filenames`
- Empty files are skipped. Non-empty lower-priority files in the same directory are reported as `harness/shadowed-file` (info).
- **Size limit:** `project_doc_max_bytes` defaults to 32 KiB. ctxscale adds complete project files while they fit; when the next file would cross the limit, it emits `harness/limit-reached` and stops counting that file and later ones. Codex may truncate the crossing file instead of omitting it, so treat the exact boundary as an approximation.
- `project_doc_fallback_filenames` and `project_doc_max_bytes` are read from `$CODEX_HOME/config.toml` and project `.codex/config.toml` files (closest to the working directory wins). Only single-line TOML arrays of strings and integers are parsed; malformed values produce `harness/invalid-config` and are ignored (the previous config layer or default applies).
- **Limitations:** custom `project_root_markers` are not applied (`.git` is assumed). Skills, MCP servers, system prompt, memories and cloud-specific behavior are not counted.

## OpenCode (`--harness opencode`)

Sources: [Instructions](https://opencode.ai/docs/instructions/), [Config](https://opencode.ai/docs/config/).

- **Global scope (only with `--user`):** `$XDG_CONFIG_HOME/opencode/AGENTS.md` (or `~/.config/opencode/AGENTS.md`). Without a global `AGENTS.md`, OpenCode falls back to `~/.claude/CLAUDE.md`; both files present means `AGENTS.md` wins and the fallback is reported as `harness/shadowed-file`.
- **Project scope:** directories from the workspace upward:
  - inside the home directory, up toward but not including `$HOME`;
  - outside home, up to the project root (nearest `.git`, or the workspace itself).
  - In each directory `AGENTS.md` is read; if that directory has no `AGENTS.md`, `CLAUDE.md` is read instead. The load order is workspace first, then each parent, matching OpenCode's combined order.
- **Nested files below the workspace:** `AGENTS.md` files in subdirectories are modeled as conditional rules (`nested/**`) that load when the agent reads a file in that directory, and are added by `ctxscale trace`.
- **`opencode.json` / `opencode.jsonc` `instructions`:** entries are collected from the global config (with `--user`) and all project configs, in lowest-to-highest precedence order (global, direct project files farthest to closest, `.opencode` configs farthest to closest). Paths, globs, `~/` paths and absolute paths are resolved; relative entries are searched from the workspace up to the project root. Local files load at launch after the `AGENTS.md`/`CLAUDE.md` files. Only one of `opencode.jsonc` or `opencode.json` is read per directory (`opencode.jsonc` wins if both exist). Malformed JSON(C) or invalid `instructions` values produce `harness/invalid-config`.
- **Environment switches honored:** `OPENCODE_DISABLE_PROJECT_CONFIG=1` skips project `AGENTS.md`, project configs and nested files (relative global instructions resolve against the global config directory); `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1` or `OPENCODE_DISABLE_CLAUDE_CODE=1` skips the `CLAUDE.md` fallback.
- **Not counted:** remote `instructions` URLs and missing entries (reported as `harness/not-counted`), skills, commands, agents, MCP guidance, provider system prompts, and global config unless `--user` is passed. Nested `CLAUDE.md` JIT fallback is not modeled; only nested `AGENTS.md`.

## Cursor (`--harness cursor`)

Source: [Rules](https://cursor.com/docs/context/rules) (checked 2026-12-25; the page describes the Agents Window and notes Terminal UI differences).

- **Always-on at launch:** root `.cursorrules` (legacy, still counted when present), root `AGENTS.md`, and `.cursor/rules/**/*.mdc` rules with `alwaysApply: true`.
- **`.mdc` frontmatter:** in rules with `alwaysApply: true`, `globs` and `description` are ignored for activation. Otherwise, `globs` (comma-separated string or YAML list) makes the rule conditional and available to `trace`. A rule with neither `alwaysApply: true` nor `globs` is agent-requested or manual, so its body is not counted; ctxscale reports it as `harness/not-counted`.
- Rules with unclosed frontmatter are skipped with `harness/invalid-frontmatter`. A malformed glob emits `harness/invalid-pattern`; the other globs in that rule keep working. A `.mdc` file with no frontmatter gets `harness/not-counted`.
- **Nested `AGENTS.md` below the workspace** load on touch when a file in that directory or its children is traced.
- **Not counted:** plain `.md` files in `.cursor/rules` (ignored in the Agents Window), user/team rules, nested subfolder `.mdc` differences in the Terminal UI, `.grok/rules` and `.claude/rules` compatibility files, skills, MCP servers and system prompts. Legacy `.cursorrules` and `.cursor/rules` are counted together if both exist.

## Gemini CLI (`--harness gemini`)

Sources: [GEMINI.md context files](https://geminicli.com/docs/cli/gemini-md/), [Memory import processor](https://geminicli.com/docs/reference/memport/).

- **Context file names:** `GEMINI.md` by default. `context.fileName` (string or array) is read from `~/.gemini/settings.json` and `.gemini/settings.json` along the project chain, with closer settings overriding. When a list is configured, every existing file with one of those names in a directory is counted, in the configured order.
- **Launch chain:** global `~/.gemini/<names>` with `--user`, then each directory from the project root (nearest `.git`, or cwd) down to the working directory.
- **`@import` expansion:** `@./file.md`, `@../file.md` and absolute paths are expanded recursively up to five levels (the documented default), with missing files reported as `import/missing`, cycles as `import/cycle`, duplicates as `import/duplicate`, and files beyond five levels as `import/depth-exceeded`. Unlike Claude Code, absolute imports are allowed and are not flagged as external.
- **Nested files below cwd** are modeled as conditional rules (`dir/**`) and added by `ctxscale trace`.
- **Not counted:** custom import-depth configuration, trusted-root/ignore rules for JIT scanning, extensions, skills, MCP servers, system prompts and tool definitions.

## GitHub Copilot (`--harness copilot`)

Source: [Adding repository custom instructions](https://docs.github.com/en/copilot/how-tos/configure-custom-instructions/add-repository-instructions).

- **Always on at launch:** `.github/copilot-instructions.md`.
- **Path-specific:** `.github/instructions/**/*.instructions.md` is conditional through its `applyTo` frontmatter (comma-separated string or array of globs). `excludeAgent` is noted by GitHub for one surface only, so ctxscale still counts files that set it. Missing or unclosed `applyTo` frontmatter is reported as `harness/invalid-frontmatter` and not counted; invalid globs produce `harness/invalid-pattern`.
- **Agent instructions:** root `AGENTS.md`; if absent, root `CLAUDE.md`; if absent, root `GEMINI.md`. Only one of the three is counted, and the alternatives present are reported as `harness/shadowed-file`.
- **Not counted:** nested `AGENTS.md` nearest-file precedence (documented as a limitation), skills, MCP servers, personal or organization instructions, and surface-specific differences between Copilot Chat, cloud agent and code review.

## Portable AGENTS.md (`--harness agents`)

- Baseline model for any harness that reads `AGENTS.md`: files from the project root (nearest `.git`, or cwd) down to the working directory are counted at launch.
- No override files, fallback filename settings, global file, byte cap or nested files. It is what auto-detection selects when only `AGENTS.md` exists. Use the specific adapter when you need that harness's real precedence and limits.

## Harness-specific checks

Six checks were added for non-Claude adapters (bringing the catalog to 30; all IDs are configurable in `rules`):

| Rule | Default | What it means |
| --- | --- | --- |
| `harness/limit-reached` | warning | The harness stops adding instruction files at a documented limit (Codex `project_doc_max_bytes`). |
| `harness/shadowed-file` | info | A lower-priority file is present at the same level but the harness will not read it. |
| `harness/invalid-frontmatter` | warning | Cursor or Copilot rule frontmatter is malformed or missing required fields, so the rule is not counted automatically. |
| `harness/invalid-pattern` | warning | A `globs` or `applyTo` pattern cannot be parsed and matches no files. |
| `harness/not-counted` | info | A manual/agent-requested rule, missing configured instruction, or remote instruction URL is not part of launch totals. |
| `harness/invalid-config` | warning | A harness config file (`config.toml`, `opencode.json(c)`, Gemini `settings.json`) could not be parsed; defaults are used. |

Shared content checks (contradictions, duplicates, vague rules, credentials, budgets, size limits) run on every adapter's launch documents. Rule hints adapt to the active harness where wording would otherwise be Claude-specific.

## What no adapter counts

Even with broad harness coverage, ctxscale measures the instruction layer, not the whole prompt:

- each harness's system prompt and built-in tool schemas;
- MCP server definitions and tool schemas;
- automatic memories, learned preferences and conversation history;
- organization-managed policies, where a harness has them;
- skills/commands/agents listings for non-Claude adapters (Claude Code listing costs are counted; other adapters' skills are not yet);
- tokenizer differences between providers. All token numbers are `ceil(chars ÷ 4)` estimates.

## Verifying and reporting mismatches

Each adapter has fixture-level tests; run one with:

```bash
npx vitest run test/harness-codex.test.ts
npx vitest run test/harness-opencode.test.ts
npx vitest run test/harness-gemini.test.ts
npx vitest run test/harness-cursor.test.ts
npx vitest run test/harness-copilot.test.ts
```

If the real harness behaves differently, open an issue with the harness name and version, the files involved, the command you ran, and what the harness reports (for example `/context all`, Codex logs, `/memory show`). File formats change; concrete reports are how adapters stay accurate.
