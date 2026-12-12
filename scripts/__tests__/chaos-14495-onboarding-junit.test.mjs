import path from "node:path";
import { describe, expect, it } from "vitest";

import { ROOT, contents, job, runStep, step } from "./chaos-3017-ci-contract-helpers.mjs";

const WORKFLOW = path.join(ROOT, ".github/workflows/tests.yml");
const SUITES = [
    ["customer-push", "e2e-customer-push"],
    ["navigation", "e2e-navigation"],
    ["onboarding", "e2e-onboarding"],
];

// CHAOS-14495: run_tests.sh empties the results and report roots at the start of each suite, so three suites on one root
// leave only the last suite's junit.xml; and a plain `run:` step is skipped after the first red suite.
// CHAOS-15386: Context Fabric runs in its own job (e2e-context-fabric) with its own artifacts.
describe("CHAOS-14495 e2e-onboarding JUnit", () => {
    const onboarding = () => job(contents(WORKFLOW), "e2e-onboarding");

    it("empties the artifact roots at the start of every suite (the reason for one root per suite)", () => {
        expect(contents(path.join(ROOT, "ci/run_tests.sh"))).toContain(
            'rm -rf "${PLAYWRIGHT_REPORT_ROOT}" "${PLAYWRIGHT_RESULTS_ROOT}"',
        );
    });

    it.each(SUITES)(
        "runs %s after an earlier suite failed, on its own results root",
        (name, tier) => {
            const block = runStep(onboarding(), `bash ci/run_tests.sh ${tier}`);
            expect(block).toMatch(/^ {14}if: \$\{\{ !cancelled\(\) \}\}$/mu);
            expect(block).toMatch(
                new RegExp(`^ {18}PLAYWRIGHT_RESULTS_DIR: test-results/playwright-${name}$`, "mu"),
            );
        },
    );

    it("gives the three suites three different roots", () => {
        const roots = SUITES.map(
            ([, tier]) =>
                /PLAYWRIGHT_RESULTS_DIR: (\S+)/u.exec(
                    runStep(onboarding(), `bash ci/run_tests.sh ${tier}`),
                )?.[1],
        );
        expect(new Set(roots).size).toBe(SUITES.length);
        for (const root of roots) {
            expect(root).toMatch(/^test-results\/[A-Za-z0-9._/-]+$/u);
        }
    });

    it("uploads the results and the report root of every suite, always", () => {
        const results = step(onboarding(), "Upload Playwright raw results");
        const report = step(onboarding(), "Upload Playwright report");
        for (const block of [results, report]) {
            expect(block).toMatch(/^ {14}if: always\(\)$/mu);
        }
        for (const [name] of SUITES) {
            expect(results).toContain(`test-results/playwright-${name}/`);
            expect(report).toContain(`test-results/playwright-${name}-html/`);
        }
        expect(results).not.toMatch(/path: test-results\/playwright\/$/mu);
    });

    it("also uploads the three junit.xml files alone, always, as a small artifact the sync can read", () => {
        const block = step(onboarding(), "Upload the onboarding JUnit files alone");
        expect(block).toMatch(/^ {14}if: always\(\)$/mu);
        expect(block).toMatch(
            /name: playwright-junit-onboarding-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}$/mu,
        );
        expect(block).toMatch(/path: test-results\/playwright-\*\/\*\/junit\.xml$/mu);
        // the sync's excluded name prefixes are go-images-, go-test-timings-, go-junit-part-
        expect(block).not.toMatch(/name: (go-images-|go-test-timings-|go-junit-part-)/u);
    });

    it("keeps every junit.xml out of the raw results artifact, so the sync reads each JUnit file once", () => {
        const results = step(onboarding(), "Upload Playwright raw results");
        for (const [name] of SUITES) {
            expect(results).toContain(`!test-results/playwright-${name}/**/junit.xml`);
        }
    });

    it("runs Context Fabric in its own job and uploads its report, results and junit.xml, always", () => {
        const contextFabric = job(contents(WORKFLOW), "e2e-context-fabric");
        expect(onboarding()).not.toContain("context-fabric");
        expect(runStep(contextFabric, "bash ci/run_tests.sh e2e-context-fabric")).toMatch(
            /^ {18}PLAYWRIGHT_RESULTS_DIR: test-results\/playwright-context-fabric$/mu,
        );
        const report = step(contextFabric, "Upload Playwright report");
        const results = step(contextFabric, "Upload Playwright raw results");
        const junit = step(contextFabric, "Upload the Context Fabric JUnit file alone");
        for (const block of [report, results, junit]) {
            expect(block).toMatch(/^ {14}if: always\(\)$/mu);
        }
        expect(report).toMatch(/path: test-results\/playwright-context-fabric-html\/$/mu);
        expect(results).toMatch(/^ {22}test-results\/playwright-context-fabric\/$/mu);
        expect(junit).toMatch(
            /name: playwright-junit-context-fabric-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}$/mu,
        );
        expect(junit).toMatch(/path: test-results\/playwright-context-fabric\/\*\/junit\.xml$/mu);
    });

    it("keeps the Context Fabric junit.xml out of its raw results artifact, so the sync reads it once", () => {
        const results = step(
            job(contents(WORKFLOW), "e2e-context-fabric"),
            "Upload Playwright raw results",
        );
        expect(results).toContain("!test-results/playwright-context-fabric/**/junit.xml");
    });
});
