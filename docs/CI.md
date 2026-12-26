# CI and automation

ctxscale is built to gate context changes the same way you gate bundle size or lint rules. It exits `1` when findings reach the chosen threshold, works offline after the package is downloaded, and emits annotations that GitHub shows on the pull request.

## GitHub Actions: composite action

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

The action sets up Node 22, runs `npx --yes ctxscale@latest scan`, and defaults to `--format github` so findings appear as annotations on the changed files. It does not need a token or repository write permissions.

### Action inputs

| Input | Default | Description |
| --- | --- | --- |
| `path` | `.` | Directory to scan, relative to the repository root. |
| `budget` | config or `4000` | Always-on token budget; `0` disables it. |
| `window` | config or `200000` | Context window size. |
| `fail-on` | `error` | `error`, `warning` or `none`. |
| `format` | `github` | `github`, `pretty`, `markdown` or `json`. |
| `html` | — | Optional path for a self-contained HTML report. |
| `config` | — | Optional path to a config file. |
| `args` | — | Extra arguments appended to the scan command. |

### Step summary with Markdown

GitHub annotations are compact; for a full table in the job summary run the CLI directly:

```yaml
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - name: Context budget
        run: npx --yes ctxscale@0.1.0 scan . --format markdown --fail-on warning >> "$GITHUB_STEP_SUMMARY"
```

The Markdown report is still appended when the scan fails, so reviewers see the findings and the step is marked failed.

### HTML report artifact

```yaml
      - name: Context report
        run: npx --yes ctxscale@0.1.0 scan . --html ctxscale-report.html --fail-on warning --format pretty
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: ctxscale-report
          path: ctxscale-report.html
          if-no-files-found: ignore
```

The HTML file is self-contained: no CDN, fonts, scripts or network requests. It contains paths and quoted instruction fragments, so treat it like any other build artifact.

### `ctxscale init`

`npx ctxscale init` writes `ctxscale.config.json` and `.github/workflows/ctxscale.yml` using `npx --yes ctxscale@latest`. Use `--force` to overwrite existing files. Edit the generated workflow if you want to pin a version instead of `@latest`.

## Other CI systems

Every runner with Node.js 20 or newer works:

```bash
npx --yes ctxscale@0.1.0 scan . --fail-on warning
```

Useful variants:

```bash
# JSON for a custom dashboard or policy step
npx --yes ctxscale@0.1.0 scan . --format json > ctxscale.json

# Annotations without installing globally
npx --yes ctxscale@0.1.0 scan . --format github --fail-on error

# Fail only on errors, warn on regressions through annotations
npx --yes ctxscale@0.1.0 scan . --format github --fail-on error
```

Exit codes are `0` (pass), `1` (findings reached `--fail-on`) and `2` (usage, config or runtime failure). JSON output is valid on exit `1`.

## Pre-commit hook

A local hook catches bloat before it is committed:

```bash
# .git/hooks/pre-commit
#!/bin/sh
npx --yes ctxscale scan . --fail-on warning
```

Or with Husky v9:

```bash
npm install --save-dev husky
npx husky init
printf 'npx --yes ctxscale scan . --fail-on warning\n' > .husky/pre-commit
```

Hooks run on the developer's machine where `--user` scope is available. Keep CI on project scope only; personal `~/.claude` files should not decide whether a team pipeline passes.

## Notes for teams

- **Do not cache token counts as exact.** They are estimates from characters ÷ 4. Use budgets with headroom rather than razor-thin thresholds.
- **Pin versions.** `@latest` in the composite action keeps rules current, which can introduce new warnings. If you need stable gates, call `npx ctxscale@0.1.0` directly or maintain your own wrapper.
- **Config beats flags for policy.** Put the shared budget and rule overrides in `ctxscale.config.json` so local runs and CI agree.
- **Gate warnings or errors, not both.** `--fail-on warning` is stricter and good for new repositories; `error` lets informational findings accumulate without blocking.
- **Start brownfield repositories gently.** See the rollout steps in [CONFIGURATION.md](CONFIGURATION.md#a-sensible-rollout-for-an-existing-repository).
