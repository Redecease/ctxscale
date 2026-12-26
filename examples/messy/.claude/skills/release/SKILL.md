---
name: release
description: Cut a storefront release. Use when the user asks to ship, tag, or publish a release.
---

# Release

1. Confirm the working tree is clean and `pnpm test` passes.
2. Run `pnpm build` and check the bundle size report.
3. Update `CHANGELOG.md` under the next version heading.
4. Tag the release and push the tag.
