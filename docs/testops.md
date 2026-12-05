# TestOps Surface Map

## Overview

The TestOps section of dev-health-web exposes four analytical surfaces — Risk, Coverage, Pipelines, and Tests — that give engineering teams a unified view of CI/CD health and test quality. These surfaces are the web implementation of the TestOps product described in the upstream ops PRD [CHAOS-1538](https://linear.app/fullchaos/issue/CHAOS-1538). Each page is a Next.js React Server Component that fetches analytics via GraphQL (or falls back to static sample data in test/demo mode) and renders metric cards, timeseries charts, and breakdown charts scoped to the active filter context.

---

## Routes

All four routes live under the `(app)` authenticated route group and share the same filter/query-param conventions as the rest of the app.

### `/testops` (overview)

**Source:** `src/app/(app)/testops/page.tsx`

**Flake Rate tile:** the tile value is the latest day of the served `TEST_FLAKE_RATE` series. When the runs of that day
hold a partial run, an unmarked run (not known to be complete) or a repository day not measured, the tile caption is the
note of the served `reportCompleteness` of that day ("Incomplete: 1 of 4 runs partial, 1 of 4 runs not known to be
complete, 1 repository day not measured"). All three at 0, or no counts served, adds no note. The rate is unchanged, and
an older incomplete day adds nothing. The other tiles are not test-run rates and have no note. Hovering a point of the
tile's trend mark names that day's own note under its value ("Sep 2: 4" then "Incomplete: 1 of 4 runs partial"); a day
with all three at 0, or with no counts served, shows date and value only.

---

### `/testops/risk`

**Source:** `src/app/(app)/testops/risk/page.tsx`

Deployment confidence and risk assessment. Surfaces three timeseries measures — pipeline success rate, test flake rate, and line coverage — alongside a quality-drag breakdown and a quadrant chart plotting pipeline success rate vs. test pass rate per team/repo.

**Key measures fetched:**

| Measure                             | Dimension | Interval |
| :---------------------------------- | :-------- | :------- |
| `PIPELINE_SUCCESS_RATE`             | TEAM      | DAY      |
| `TEST_FLAKE_RATE`                   | TEAM      | DAY      |
| `COVERAGE_LINE_PCT`                 | TEAM      | DAY      |
| `PIPELINE_SUCCESS_RATE` (breakdown) | REPO      | —        |

**Charts used:** `TimeseriesChart`, `QuadrantChart`, `HorizontalBarChart`, `MetricCard`

**Fetcher:** `fetchRiskMetrics` (`src/lib/testops/fetchers.ts`)

The page draws no flake rate: `TEST_FLAKE_RATE` in its request batch is not read by `fetchRiskMetrics`, so there is no flake rate to name here.

**Incomplete test runs:** the Release Confidence tile caption adds the note of the served `testReportCompleteness`
("Overall confidence score for deployments · Incomplete: 1 of 4 runs partial, ...") when the runs behind its test pass
rate hold a partial run, an unmarked run (not known to be complete) or a repository day not measured. All three at 0,
or no counts served, adds no note. The score is unchanged.

---

### `/testops/coverage`

**Source:** `src/app/(app)/testops/coverage/page.tsx`

Code coverage metrics and trends. Tracks line coverage, branch coverage, and coverage delta over time, with a per-repo breakdown of line coverage.

**Key measures fetched:**

| Measure                         | Dimension | Interval |
| :------------------------------ | :-------- | :------- |
| `COVERAGE_LINE_PCT`             | TEAM      | DAY      |
| `COVERAGE_BRANCH_PCT`           | TEAM      | DAY      |
| `COVERAGE_DELTA_PCT`            | TEAM      | DAY      |
| `COVERAGE_LINE_PCT` (breakdown) | REPO      | —        |

**Charts used:** `TimeseriesChart`, `HorizontalBarChart`, `MetricCard`

**Fetcher:** `fetchCoverageMetrics` (`src/lib/testops/fetchers.ts`)

---

### `/testops/pipelines`

**Source:** `src/app/(app)/testops/pipelines/page.tsx`

CI pipeline health. Tracks success rate, failure rate, P95 duration, queue time, and rerun rate over time, with a heatmap showing failure rate broken down by team.

**Key measures fetched:**

| Measure                             | Dimension | Interval |
| :---------------------------------- | :-------- | :------- |
| `PIPELINE_SUCCESS_RATE`             | TEAM      | DAY      |
| `PIPELINE_FAILURE_RATE`             | TEAM      | DAY      |
| `PIPELINE_DURATION_P95`             | TEAM      | DAY      |
| `PIPELINE_QUEUE_TIME`               | TEAM      | DAY      |
| `PIPELINE_RERUN_RATE`               | TEAM      | DAY      |
| `PIPELINE_FAILURE_RATE` (breakdown) | TEAM      | —        |

**Charts used:** `TimeseriesChart`, `HeatmapChart`, `MetricCard`

**Fetcher:** `fetchTestOpsData` (`src/lib/testops/fetchers.ts`) — returns `testOpsData.pipelines`

---

### `/testops/tests`

**Source:** `src/app/(app)/testops/tests/page.tsx`

Test suite health. Tracks pass rate, failure rate, flake rate, and P95 suite duration over time, with a heatmap showing flake rate broken down by team.

**Key measures fetched:**

| Measure                       | Dimension | Interval |
| :---------------------------- | :-------- | :------- |
| `TEST_PASS_RATE`              | TEAM      | DAY      |
| `TEST_FAILURE_RATE`           | TEAM      | DAY      |
| `TEST_FLAKE_RATE`             | TEAM      | DAY      |
| `TEST_SUITE_DURATION_P95`     | TEAM      | DAY      |
| `TEST_FLAKE_RATE` (breakdown) | TEAM      | —        |

**Charts used:** `TimeseriesChart`, `HeatmapChart`, `MetricCard`

**Fetcher:** `fetchTestOpsData` (`src/lib/testops/fetchers.ts`) — returns `testOpsData.tests`

**Window tiles:** `fetchTestWindow` (`testopsTestWindow`) serves the window coverage, pass, failure and flake rates
and `reportCompleteness`, the runs behind those rates. When it has partial runs, unmarked runs or repository days not
measured, the Pass Rate, Failure Rate and Flake Rate tiles add the same note after their caption (" · Incomplete: 1 of 4
runs partial, 1 of 4 runs not known to be complete, 1 repository day not measured"). The rates are unchanged; missing
is never read as complete.

**Trend marks of the tiles:** the tooltip of a point of the Pass Rate, Failure Rate and Flake Rate sparklines adds the note of that day's served `reportCompleteness` under the value, as the overview Flake Rate tile does.

**Incomplete days:** the Pass rate and Suite duration trend charts draw a muted band behind each day whose runs are
not known to be complete, and the tooltip of that day says why ("Incomplete: 1 of 4 runs partial, ..."). The band comes
from the served `reportCompleteness` of the bucket (`partialRuns`, `unmarkedRuns`, `unmeasuredDays`); a day with all
three at 0, or with no `reportCompleteness`, has no band. The chart value of the day is unchanged, and a day with no
bucket stays a gap.

---

## Govern TestOps card

The TestOps card of `/govern` (`getGovernSignals`, `src/lib/areaSignals/govern.ts`) shows the worst of the pipeline, test and coverage readings. When that headline is the flake rate ("4% flake") and the latest day's runs hold a partial run, an unmarked run or a repository day not measured, the card adds the note of the served `reportCompleteness` of that day under the value (`AreaSignal.note`, same wording as the Tests tab). When another reading is the headline, no flake rate is shown and no note is added. The rate and the state are unchanged.

---

## Data Shapes

### Live data (GraphQL)

All four routes use the `AnalyticsRequestInput` / `AnalyticsResult` types from `src/lib/graphql/schemas/analytics.ts`. The result shape is:

```ts
type AnalyticsResult = {
    timeseries: TimeseriesResult[]; // one entry per measure
    breakdowns: BreakdownResult[]; // one entry per breakdown dimension
};

type TimeseriesResult = {
    dimension: string;
    dimensionValue: string;
    measure: string;
    buckets: TimeseriesBucket[]; // { date: string; value: number | null; reportCompleteness? }[]
};

type BreakdownResult = {
    dimension: string;
    measure: string;
    items: BreakdownItem[]; // { key: string; value: number }[]
};
```

GraphQL queries are defined in `src/lib/testops/queries.ts` (`TESTOPS_PIPELINE_QUERY`, `TESTOPS_COVERAGE_QUERY`, `TESTOPS_RISK_QUERY`, `TESTOPS_TEST_WINDOW_QUERY`). The note text of every report completeness count is `incompleteNote` in `src/lib/testops/reportCompleteness.ts`.

Measure metadata (labels, units, good-direction) is centralised in `src/lib/testops/constants.ts` as `TESTOPS_MEASURES`.

### Sample / test-mode data

When `DEV_HEALTH_TEST_MODE` or `NEXT_PUBLIC_DEV_HEALTH_TEST_MODE` is `"true"`, all fetchers bypass GraphQL and return static exports from `src/lib/testops/sample-data.ts`:

| Export                  | Used by                                                         |
| :---------------------- | :-------------------------------------------------------------- |
| `SAMPLE_PIPELINES_DATA` | `/testops/pipelines`, `/testops/tests` (via `fetchTestOpsData`) |
| `SAMPLE_TESTS_DATA`     | `/testops/tests` (via `fetchTestOpsData`)                       |
| `SAMPLE_COVERAGE_DATA`  | `/testops/coverage` (via `fetchCoverageMetrics`)                |
| `SAMPLE_RISK_DATA`      | `/testops/risk` (via `fetchRiskMetrics`)                        |

Each export is typed as `AnalyticsResult`. The test-mode gate is set by Playwright in `playwright.config.ts` (see CHAOS-1573 for the gating rationale).

---

## Related

- [docs/visualizations.md](visualizations.md) — chart type selection guide (heatmaps, quadrants, timeseries, flame diagrams)
- [docs/architecture.md](architecture.md) — route groups, data-fetching patterns, and the full authenticated route map
