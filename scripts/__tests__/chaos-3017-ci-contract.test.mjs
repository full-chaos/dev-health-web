import path from "node:path";
import { describe, expect, it } from "vitest";

import {
    ROOT,
    NON_SUCCESS_RESULTS,
    REQUIRED_STAGE_GROUPS,
    contents,
    executeWorkflowRun,
    expectSuccessfulProcess,
    intersection,
    job,
    listDefaultPlaywrightTests,
    matrixShardLabels,
    normalizePlaywrightTestIdentity,
    runHarness,
    step,
    stepRun,
} from "./chaos-3017-ci-contract-helpers.mjs";

const TESTS_WORKFLOW = path.join(ROOT, ".github/workflows/tests.yml");
// One `--list` per shard plus one for the whole suite, run one after another. Measured at 1 to
// 3.5 s each on a loaded machine and in a review sandbox (CHAOS-12583), so the limit grows with the
// matrix instead of staying fixed for three shards. CHAOS-13439: 6 lists took 10.3-13.6 s alone
// (about 2 s each, 3 runs, host load ~26) and 48.1 s under `taskset -c 0-3 vitest --maxWorkers=32`
// (about 8 s each, tier-branch-5.json of fcs-12901); 8 s x 1.5 = 12 s per list.
const DEFAULT_SHARD_LIST_TIMEOUT_MS =
    (matrixShardLabels(job(contents(TESTS_WORKFLOW), "e2e-default")).length + 1) * 12_000;
const STATIC_WORKFLOW = path.join(ROOT, ".github/workflows/build-static.yml");
const BUILD_WORKFLOW = path.join(ROOT, ".github/workflows/build.yml");
const DOCKER_WORKFLOW = path.join(ROOT, ".github/workflows/build-docker.yml");
const LIVE_E2E_WORKFLOW = path.join(ROOT, ".github/workflows/live-e2e.yml");
const HARNESS = path.join(ROOT, "ci/run_tests.sh");
const DEFAULT_PLAYWRIGHT_CONFIG = path.join(ROOT, "playwright.config.ts");

describe("CHAOS-3017 CI contracts", () => {
    it("preserves the required Build Static Assets and test check names", () => {
        expect(contents(STATIC_WORKFLOW)).toMatch(/^name: Build Static Assets$/m);
        expect(job(contents(TESTS_WORKFLOW), "test")).toMatch(/^        name: test$/m);
    });

    it("makes the test aggregator fail closed on its explicit required stages", () => {
        const aggregator = job(contents(TESTS_WORKFLOW), "test");

        const needs = /^        needs:\s*\[([^\]]*)\]/mu.exec(aggregator)?.[1] ?? "";
        expect(
            needs
                .split(",")
                .map((stage) => stage.trim())
                .filter((stage) => stage !== ""),
        ).toEqual([
            "changes",
            "format",
            "quality",
            "build",
            "unit",
            "e2e-default",
            "e2e-onboarding",
            "e2e-context-fabric",
            // CHAOS-12871: the Ask Dev rich-view baselines are required through the aggregate.
            "visual",
        ]);
        expect(aggregator).toMatch(/^        if: always\(\)$/mu);
        expect(aggregator).not.toContain("toJson(needs)");
        expect(aggregator).not.toContain("continue-on-error:");
        expect(step(aggregator, "Check general test stages")).toMatch(
            /^              if: needs\.changes\.result == 'success' && needs\.changes\.outputs\.code == 'true'$/mu,
        );
        expect(step(aggregator, "Check E2E test stages")).toMatch(
            /^              if: needs\.changes\.result == 'success' && needs\.changes\.outputs\.e2e == 'true'$/mu,
        );
    });

    it.each(REQUIRED_STAGE_GROUPS)(
        "executes the %s aggregator check and rejects every non-success result",
        (_, stepName, stages) => {
            const script = stepRun(job(contents(TESTS_WORKFLOW), "test"), stepName);
            const successResults = Object.fromEntries(stages.map((stage) => [stage, "success"]));
            const success = executeWorkflowRun(script, successResults);

            expectSuccessfulProcess(success);

            for (const stage of stages) {
                for (const result of NON_SUCCESS_RESULTS) {
                    const failed = executeWorkflowRun(script, {
                        ...successResults,
                        [stage]: result,
                    });
                    expect(failed.error).toBeUndefined();
                    expect(failed.signal).toBeNull();
                    expect(failed.status, `${stage}=${result}`).not.toBeNull();
                    expect(failed.status, `${stage}=${result}`).not.toBe(0);
                }
            }
        },
    );

    it("fans default E2E into five independent shards and dedicated suites", () => {
        const workflow = contents(TESTS_WORKFLOW);
        const defaultE2e = job(workflow, "e2e-default");

        expect(defaultE2e).toMatch(/fail-fast: false/);
        expect(matrixShardLabels(defaultE2e)).toEqual(["1/5", "2/5", "3/5", "4/5", "5/5"]);
        expect(defaultE2e).not.toMatch(/^\s+(?:exclude|include):/mu);
        expect(defaultE2e).toMatch(/^        if: needs\.changes\.outputs\.e2e == 'true'$/mu);
        expect(defaultE2e).toMatch(
            /^            - run: bash ci\/run_tests\.sh e2e-default \$\{\{ matrix\.shard \}\}\/5$/mu,
        );
        // Route-stress suites share the onboarding runner (GitHub concurrency limits); all three
        // must still run, in one job. Context Fabric runs in its own job (CHAOS-15386).
        expect(job(workflow, "e2e-onboarding")).toMatch(
            /^            - run: bash ci\/run_tests\.sh e2e-customer-push$/mu,
        );
        expect(job(workflow, "e2e-onboarding")).toMatch(
            /^            - run: bash ci\/run_tests\.sh e2e-navigation$/mu,
        );
        expect(job(workflow, "e2e-onboarding")).toMatch(
            /^            - run: bash ci\/run_tests\.sh e2e-onboarding$/mu,
        );
        expect(job(workflow, "e2e-onboarding")).not.toContain("e2e-context-fabric");
        expect(job(workflow, "e2e-context-fabric")).toMatch(
            /^        if: needs\.changes\.outputs\.e2e == 'true'$/mu,
        );
        expect(job(workflow, "e2e-context-fabric")).toMatch(
            /^            - run: bash ci\/run_tests\.sh e2e-context-fabric$/mu,
        );
    });

    // CHAOS-15423: the "test" aggregate still needs only "unit"; that merge job fails when a shard did not pass.
    it("fans the unit suite into two independent shards and one merge job named unit", () => {
        const workflow = contents(TESTS_WORKFLOW);
        const shards = job(workflow, "unit-shard");
        expect(shards).toMatch(/fail-fast: false/);
        expect(matrixShardLabels(shards)).toEqual(["1/2", "2/2"]);
        expect(shards).not.toMatch(/^\s+(?:exclude|include):/mu);
        expect(shards).toMatch(
            /^        name: Unit tests \(shard \$\{\{ matrix\.shard \}\}\/2\)$/mu,
        );
        for (const name of [
            "Read the pinned ask-dev commit",
            "Check out ask-dev at the pinned commit",
            "Install ask-dev dependencies",
            "Ask Dev request-builder differential oracle",
        ]) {
            expect(step(shards, name), name).toMatch(/^ {14}if: matrix\.shard == 1$/mu);
        }
        const merge = job(workflow, "unit");
        expect(merge).toMatch(/^        name: Unit tests \(merge\)$/mu);
        expect(merge).toMatch(/^        needs: \[changes, unit-shard\]$/mu);
        expect(step(merge, "Download the shard reports")).toContain(
            "pattern: unit-blob-${{ github.run_id }}-*",
        );
        expect(step(merge, "Upload coverage lcov")).toContain(
            "name: coverage-lcov-${{ github.run_id }}-${{ github.run_attempt }}",
        );
        expect(step(merge, "Upload vitest JUnit")).toContain(
            "name: vitest-junit-${{ github.run_id }}-${{ github.run_attempt }}",
        );
    });

    it("compares Playwright tests by stable identity instead of source coordinates", () => {
        const original =
            "[authenticated] › app-shell.spec.ts:3:5 › app shell renders chart sections";
        const shifted =
            "[authenticated] › app-shell.spec.ts:40:16 › app shell renders chart sections";

        expect(normalizePlaywrightTestIdentity(original)).toBe(
            normalizePlaywrightTestIdentity(shifted),
        );
    });

    it(
        "keeps default E2E shards non-empty, exhaustive, and disjoint outside setup dependencies",
        async () => {
            const shardLabels = matrixShardLabels(job(contents(TESTS_WORKFLOW), "e2e-default"));
            // Each list gets what is left of this test's bound (less 1 s, so a stopped list reports its
            // own cause before the test times out), not a fixed per-list limit (CHAOS-13465).
            const deadline = Date.now() + DEFAULT_SHARD_LIST_TIMEOUT_MS - 1_000;
            const timeLeft = () => ({ timeoutMs: Math.max(1, deadline - Date.now()) });
            // Each Playwright process uses the report and result paths from the shared
            // config. Listing them concurrently makes those processes race while the
            // broader Vitest suite is also active, producing incomplete inventories.
            const full = await listDefaultPlaywrightTests(undefined, timeLeft());
            expect(full.some((entry) => entry.includes("admin-customer-push.spec.ts"))).toBe(false);
            expect(full.some((entry) => entry.includes("nav-reachability.spec.ts"))).toBe(false);
            // CHAOS-12841: pixels hold only in the mirrored image; the `visual` job runs this spec.
            expect(full.some((entry) => entry.includes("ask-dev-visual.spec.ts"))).toBe(false);
            const shards = [];
            for (const shard of shardLabels) {
                shards.push(await listDefaultPlaywrightTests(shard, timeLeft()));
            }

            expect(full.length).toBeGreaterThan(0);
            expect(new Set(full).size).toBe(full.length);
            for (const shard of shards) {
                expect(shard.length).toBeGreaterThan(0);
                expect(new Set(shard).size).toBe(shard.length);
            }

            // Dependency projects run whole in each shard: the sign-in, and the
            // CHAOS-8538 logo canary that gates the `authenticated` project.
            const setupProjects = ["auth-setup", "shell-logo-canary"];
            const setup = full.filter((entry) =>
                setupProjects.some((project) => entry.startsWith(`[${project}] › `)),
            );
            const setupSet = new Set(setup);
            for (const project of setupProjects) {
                expect(
                    setup.filter((entry) => entry.startsWith(`[${project}] › `)).length,
                ).toBeGreaterThan(0);
            }
            for (const shard of shards) {
                expect(shard.filter((entry) => setupSet.has(entry))).toEqual(setup);
            }

            const payloads = shards.map((shard) => shard.filter((entry) => !setupSet.has(entry)));
            // Every pair of shards, whatever the matrix holds (CHAOS-12583: a fixed three-pair check
            // missed a test doubled into a fourth or fifth shard).
            for (let first = 0; first < payloads.length; first += 1) {
                for (let second = first + 1; second < payloads.length; second += 1) {
                    expect(
                        intersection(payloads[first], payloads[second]),
                        `shards ${first + 1} and ${second + 1}`,
                    ).toEqual([]);
                }
            }
            // And within one shard, each test once.
            for (const payload of payloads) {
                expect(new Set(payload).size).toBe(payload.length);
            }
            expect(new Set(shards.flat())).toEqual(new Set(full));
        },
        DEFAULT_SHARD_LIST_TIMEOUT_MS,
    );

    it("names the list and its limit when a shard list runs out of time", async () => {
        await expect(listDefaultPlaywrightTests("1/3", { timeoutMs: 1 })).rejects.toThrow(
            /^playwright test --list for shard 1\/3 was stopped at its 1 ms limit after \d+ ms$/u,
        );
    });

    it("isolates E2E artifacts by suite and shard", () => {
        const workflow = contents(TESTS_WORKFLOW);
        const names = [
            ...workflow.matchAll(/^\s+name: (playwright-(?:report|results)-[^\n]+)$/gm),
        ].map(([, name]) => name);

        expect(names).toHaveLength(6);
        expect(new Set(names).size).toBe(names.length);
        expect(names.join("\n")).toContain("default-${{ matrix.shard }}");
        expect(names.join("\n")).toContain("playwright-report-onboarding-${{");
        expect(names.join("\n")).toContain("playwright-results-context-fabric-${{");
    });

    it("runs static E2E only for tags and manual dispatch", () => {
        const e2e = job(contents(STATIC_WORKFLOW), "test-e2e");

        expect(e2e).toContain("github.event_name == 'workflow_dispatch'");
        expect(e2e).toContain("startsWith(github.ref, 'refs/tags/')");
        expect(e2e).not.toContain("github.event_name == 'pull_request'");
        expect(e2e).not.toContain("github.ref == 'refs/heads/main'");
    });

    it("tracks both static-build helper scripts in change detection", () => {
        const changes = job(contents(STATIC_WORKFLOW), "changes");

        expect(changes).toContain("- 'scripts/design-lint.mjs'");
        expect(changes).toContain("- '.github/scripts/generate-version-tag.sh'");
    });

    it("uses a dedicated E2E filter that excludes docs-only changes", () => {
        const workflow = contents(TESTS_WORKFLOW);
        const changes = job(workflow, "changes");
        const e2eFilter = changes.match(
            /^                      e2e:\n([\s\S]*?)(?=^                      [A-Za-z0-9-]+:|$(?![\s\S]))/m,
        );

        expect(changes).toContain("e2e: ${{ steps.filter.outputs.e2e }}");
        expect(changes).toContain("- 'docs/**'");
        expect(e2eFilter, "missing dedicated e2e path filter").not.toBeNull();
        expect(e2eFilter[0]).toContain("- 'pnpm-lock.yaml'");
        expect(e2eFilter[0]).toContain("- 'scripts/**'");
        expect(e2eFilter[0]).not.toContain("- 'docs/**'");
    });

    it("runs E2E for every root configuration that can change rendered runtime behavior", () => {
        const changes = job(contents(TESTS_WORKFLOW), "changes");
        const e2eFilter = changes.match(
            /^                      e2e:\n([\s\S]*?)(?=^                      [A-Za-z0-9-]+:|$(?![\s\S]))/m,
        );

        expect(e2eFilter, "missing dedicated e2e path filter").not.toBeNull();
        for (const pathPattern of [
            "- 'tsconfig.json'",
            "- 'postcss.config.*'",
            "- 'instrumentation.ts'",
            "- 'sentry.*.config.ts'",
        ]) {
            expect(e2eFilter[0]).toContain(pathPattern);
        }
    });

    it("tracks every root Playwright config in both code and E2E filters", () => {
        const changes = job(contents(TESTS_WORKFLOW), "changes");
        const e2eFilter = changes.match(
            /^                      e2e:\n([\s\S]*?)(?=^                      [A-Za-z0-9-]+:|$(?![\s\S]))/m,
        );

        expect(e2eFilter, "missing dedicated e2e path filter").not.toBeNull();
        for (const filter of [changes, e2eFilter[0]]) {
            expect(filter).toContain("- 'playwright*.config.*'");
        }
    });

    it("tracks knip.json in the code filter so a config-only change still runs Quality", () => {
        const changes = job(contents(TESTS_WORKFLOW), "changes");
        const codeFilter = changes.match(
            /^                      code:\n([\s\S]*?)(?=^                      [A-Za-z0-9-]+:)/m,
        );

        expect(codeFilter, "missing code path filter").not.toBeNull();
        expect(codeFilter[0]).toContain("- 'knip.json'");
    });

    it("exposes split E2E harness tiers with an explicit positional shard", () => {
        const harness = contents(HARNESS);

        expect(harness).toContain("e2e-default");
        expect(harness).toContain("e2e-customer-push");
        expect(harness).toContain("e2e-navigation");
        expect(harness).toContain("e2e-onboarding");
        expect(harness).toContain("e2e-context-fabric");
        expect(harness).toMatch(/e2e-default\)\n\s+run_e2e_default "\$2"/);
        expect(harness).toMatch(/e2e-customer-push\)\n\s+run_e2e_customer_push/);
        expect(harness).toMatch(/e2e-navigation\)\n\s+run_e2e_navigation/);
        expect(harness).toMatch(/e2e-onboarding\)\n\s+run_e2e_onboarding/);
        expect(harness).toMatch(/e2e-context-fabric\)\n\s+run_e2e_context_fabric/);
    });

    it("rejects artifact cleanup roots outside an isolated test-results subdirectory", () => {
        const harness = contents(HARNESS);

        expect(harness).toContain("validate_playwright_artifact_root");
        expect(harness).toContain("must be a safe subdirectory of test-results");
    });

    it("fails unsafe artifact overrides before installing a browser", () => {
        const result = runHarness(["e2e-onboarding"], {
            PLAYWRIGHT_REPORT_DIR: "/tmp/playwright-report",
            PLAYWRIGHT_RESULTS_DIR: "/tmp/playwright-results",
        });

        expect(result.status).toBe(1);
        expect(result.stderr).toContain("must be a safe subdirectory of test-results");
        expect(result.stdout).not.toContain("playwright install");
    });

    it("rejects leading-zero shards before installing a browser", () => {
        const result = runHarness(["e2e-default", "09/10"]);

        expect(result.status).toBe(1);
        expect(result.stderr).toContain("expected current/total with positive integers");
        expect(result.stdout).not.toContain("playwright install");
    });

    it("forces the required static build to execute for merge queue commits", () => {
        const build = job(contents(STATIC_WORKFLOW), "build");

        expect(build).toContain("github.event_name == 'merge_group'");
    });

    it("makes each filtered auxiliary workflow react to changes in its own definition", () => {
        const workflows = [
            [BUILD_WORKFLOW, ".github/workflows/build.yml"],
            [STATIC_WORKFLOW, ".github/workflows/build-static.yml"],
            [DOCKER_WORKFLOW, ".github/workflows/build-docker.yml"],
            [LIVE_E2E_WORKFLOW, ".github/workflows/live-e2e.yml"],
        ];

        for (const [workflowPath, expectedFilter] of workflows) {
            expect(job(contents(workflowPath), "changes")).toContain(`- '${expectedFilter}'`);
        }
    });

    it("uses the Go application migrator (dho) under the production settings its baseline requires", () => {
        // CHAOS-7053: the Python migrator was run WITHOUT authorizing the River cutover. The Go
        // migrator's PostgreSQL head baseline IS the post-cutover production shape and refuses to
        // run without DEV_HEALTH_ALLOW_CELERY_RIVER_CUTOVER (settings_mismatch, exit 1, before it
        // connects; ops internal/rivermigrate), so the step now sets it -- on this step only.
        const workflow = contents(LIVE_E2E_WORKFLOW);
        const migrationStep = step(
            job(workflow, "live-e2e"),
            "Run dev-health-ops migrations (dho)",
        );

        expect(migrationStep).toContain("/tmp/dho migrate upgrade");
        expect(migrationStep).toContain('DEV_HEALTH_ALLOW_CELERY_RIVER_CUTOVER: "1"');
        expect(migrationStep).not.toContain("python");
        expect(migrationStep).not.toContain("alembic");
        expect(workflow.match(/DEV_HEALTH_ALLOW_CELERY_RIVER_CUTOVER/g)?.length).toBe(1);
    });

    it("pins paths-filter to the reviewed commit in every touched workflow", () => {
        for (const workflowPath of [
            TESTS_WORKFLOW,
            BUILD_WORKFLOW,
            STATIC_WORKFLOW,
            DOCKER_WORKFLOW,
            LIVE_E2E_WORKFLOW,
        ]) {
            const workflow = contents(workflowPath);

            expect(workflow).not.toMatch(/dorny\/paths-filter@v/);
            expect(workflow).toContain(
                "dorny/paths-filter@ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d",
            );
        }
    });

    it("keeps the default Playwright server on the legacy flag-off onboarding path", () => {
        expect(contents(DEFAULT_PLAYWRIGHT_CONFIG)).toContain(
            'NEXT_PUBLIC_GUIDED_ONBOARDING: "false"',
        );
    });
});
