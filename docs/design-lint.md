# Design lint

`pnpm design-lint` runs the local `eslint-plugin-design-lint` AST rules and `scripts/design-lint.mjs` static string scan. It blocks: Lefthook pre-commit and pre-push run it without a fallback, and the CI job "Design lint" fails the run on any finding. `pnpm lint` stays the baseline ESLint gate.

- `no-raw-id-in-jsx`: flags UUIDs and long `#hash` ids in JSX text and label-bearing props; use `resolveEntityLabel`/EntityLabel and pass `unresolvedFallback: "Unresolved"` when the display name is intentionally unavailable.
- `no-hardcoded-style`: flags hex colors and `px` values in `className`, `style`, and styled template literals; use the tokens in `docs/design-system.md` and `src/app/globals.css`.
- `cta-from-registry`: flags inline button/link CTA labels, including the known forbidden strings; import labels from `src/lib/design/cta.ts`.
- `no-internal-leak`: flags user-facing `/api/`, `api/graphql`, `CHAOS-*`, `DEPLOYS`, `LINKED_INCIDENT`, `V1 SPARKLINE`, `Debug Filters`, and detector/telemetry token strings.
- `chart-values-formatted`: flags raw numeric chart label/tick/tooltip/datalabel conversions; use `formatNumber` or `formatPercent`.
- `no-raw-palette-class`: flags raw Tailwind palette classes (`bg-red-500`, `hover:text-blue-600`, `border-gray-200/50`) in string, template, JSX text and regex tokens of `src` `.ts`/`.tsx` files (not `__tests__`, `__generated__`, `*.test.*`, `*.stories.*`; comments are not flagged). Unlike the rules above, it runs in the base config, so plain `pnpm lint` and the required Quality job enforce it. Use a theme token such as `bg-(--negative)`. An exception is a `// design-lint-disable-next-line no-raw-palette-class -- reason` comment that ends on the line above (only a comment counts, not text in a string); the rule reports such a comment when the next line has no match. A native `eslint-disable` directive that names a `design-lint/*` rule, or names no rule, in `src` fails `scripts/__tests__/design-lint-disable-guard.test.mjs`. `design-lint.allowlist.json` stays empty.

Suppress a single intentional violation with `// design-lint-disable-next-line <rule> -- reason` immediately above the flagged line. For shared exceptions, add an entry to `design-lint.allowlist.json` with `file`, optional `line`, and `reason`; broad allowlist entries must stay rare and documented.
