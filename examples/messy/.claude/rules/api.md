---
paths:
  - "src/api/**/*.ts"
---

# API rules

- Validate every request body with zod before it reaches a handler.
- Return errors with the shared `problem()` helper from `src/api/errors.ts`.
- Add a route test in `src/api/__tests__/` for every new handler.
