# Configuration

ctxscale works with zero configuration. When you want a shared budget or rule policy, add `ctxscale.config.json` to the project root (the directory you scan).

```json
{
  "budget": 4000,
  "contextWindow": 200000,
  "failOn": "error",
  "harness": "auto",
  "includeUser": false,
  "rules": {
    "content/vague": "info",
    "assets/*": "warning"
  }
}
```

## Options

| Option | Type | Default | Meaning |
| --- | --- | --- | --- |
| `budget` | integer ≥ 0 | `4000` | Estimated always-on tokens allowed at launch. `0` disables the budget check. Above the budget is a warning; above twice the budget is an error. |
| `contextWindow` | integer > 0 | `200000` | Context window used for percentage-of-window figures. |
| `failOn` | `"error"`, `"warning"`, `"none"` | `"error"` | Which findings make the process exit with code 1. |
| `harness` | `"auto"` or an adapter ID | `"auto"` | Loading rules to measure: `claude`, `codex`, `opencode`, `cursor`, `gemini`, `copilot`, `agents`. See [HARNESSES.md](HARNESSES.md) for each adapter's scope and auto-detection order. |
| `includeUser` | boolean | `false` | Include global/user scope (`~/.claude`, `$CODEX_HOME`, global OpenCode files and config, `~/.gemini`, etc.). Personal paths stay local; usually off in CI. |
| `rules` | object | `{}` | Per-rule severity overrides. Keys are rule IDs or `group/*`; values are `"error"`, `"warning"`, `"info"` or `"off"`. |

Unknown options, unknown rule IDs, wrong types and malformed JSON are reported as errors (exit code 2). That is deliberate: a typo in `budget` should not silently leave your CI unguarded.

## Where config is loaded from

1. `ctxscale.config.json` in the scanned root.
2. The file passed with `--config <file>` instead of the root file. Relative paths resolve from the current directory.
3. Nothing, with `--no-config` (even if a root config exists).

## Precedence

Command-line flags override config values, which override defaults.

```bash
# Config says budget 5000 and failOn warning; these flags win:
npx ctxscale scan . --budget 6000 --fail-on error
```

| Value | Flags |
| --- | --- |
| budget | `--budget <tokens>` |
| context window | `--window <tokens>` |
| fail threshold | `--fail-on <error\|warning\|none>` |
| harness | `--harness <auto\|claude\|codex\|opencode\|cursor\|gemini\|copilot\|agents>` |
| user scope | `--user` / `--no-user` |
| config file | `--config <file>` / `--no-config` |

## Rule overrides

Use an exact rule ID to change one check, or a wildcard to change a whole group.

```json
{
  "rules": {
    "secret/exposed": "error",
    "content/contradiction": "error",
    "content/vague": "off",
    "content/*": "warning",
    "size/always-on-budget": "info"
  }
}
```

More specific keys win: if both `content/*` and `content/vague` are present, `content/vague` applies to that rule. Run `npx ctxscale rules` for the built-in list, or read [RULES.md](RULES.md) for the full catalog and defaults. Harness-specific findings can be tuned the same way, for example `"harness/*": "warning"` or `"harness/not-counted": "off"`.

Rule hints automatically adapt to the active harness. Claude-only checks (`rules/*`, `memory/both-locations`, `assets/*`) never fire for other adapters.

Changing a rule to `off` hides its findings. It does not hide token costs from the budget or listing totals; those are measurements, not findings.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Scan passed the active `failOn` threshold (or the command succeeded, for `trace`, `init`, `rules`, help). |
| `1` | A scan completed and its findings reached `failOn`. Output is still written: JSON, Markdown, HTML and annotations are valid on exit 1. |
| `2` | Usage error, bad config, unreadable path, or unexpected failure. Details are written to stderr. |

`--fail-on none` always exits 0 for a successful scan, even when errors are present. The report still lists every finding.

## A sensible rollout for an existing repository

1. Run `npx ctxscale scan . --fail-on none` and read the report.
2. Move obvious path-specific guidance into the active harness's path-scoped rules (Claude `.claude/rules/` with `paths:`, Cursor `.mdc` `globs`, Copilot `applyTo`), delete shadowed copies, and remove duplicate or contradictory lines.
3. Set `budget` to your current launch load plus roughly 15% headroom. If the repository contains several harnesses' files, set `"harness"` explicitly instead of relying on auto-detection.
4. Turn on CI with `--fail-on warning`. If a check is noisy for your repository, downgrade that one rule in `rules` rather than abandoning the budget.
5. Re-measure after large documentation or skill changes. `npx ctxscale trace src/some/file.ts` shows what a specific path activates.

## Config and the browser demo

The landing page demo analyzes pasted text with the same content rules, using fixed defaults (budget 4,000, window 200,000). It is a preview, not a replacement for `ctxscale scan`.
