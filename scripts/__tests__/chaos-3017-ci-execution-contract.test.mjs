import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
    ROOT,
    contents,
    executeWorkflowRun,
    expectSuccessfulProcess,
    job,
    matrixShardLabels,
    recordHarnessPackageCommands,
    runStep,
    step,
    stepRun,
} from "./chaos-3017-ci-contract-helpers.mjs";

const TESTS_WORKFLOW = path.join(ROOT, ".github/workflows/tests.yml");
const PACKAGE_JSON = path.join(ROOT, "package.json");

const GENERAL_TIERS = [
    {
        commands: ["format:check:changed"],
        jobId: "format",
        packageScripts: { "format:check:changed": "node scripts/check-format-changed.mjs" },
        tier: "format",
    },
    {
        commands: [
            "codegen:check",
            `graphql:wire-parity:check --ops-root ${path.join(ROOT, "dev-health-ops-main")}`,
            "lint",
            "typecheck",
            "check:org-provisioning",
            "audit --audit-level=high --prod --json",
        ],
        jobId: "quality",
        packageScripts: {
            "codegen:check": "graphql-codegen --config codegen.ts --check",
            "graphql:wire-parity:check": "tsx scripts/graphql-wire-parity.ts check",
            lint: "eslint src",
            typecheck: "tsc --noEmit",
            "check:org-provisioning": "node scripts/check-org-provisioning-calls.mjs",
        },
        tier: "quality",
    },
    {
        commands: ["build", "check:client-bundle --require-secrets", "check:nonce-csp-pages"],
        jobId: "build",
        packageScripts: {
            build: "next build",
            "check:client-bundle": "node scripts/check-client-bundle.mjs",
            "check:nonce-csp-pages": "node scripts/check-nonce-csp-pages.mjs",
        },
        tier: "build",
    },
    {
        commands: ["exec vitest run --coverage --coverage.reporter=text --coverage.reporter=lcov"],
        jobId: "unit",
        packageScripts: {},
        // CHAOS-13768: the step carries an id (the JUnit upload reads its outcome) and the env that names the JUnit file.
        stepExtras:
            "\n              id: unit-tests\n              env:\n                  VITEST_JUNIT_FILE: ${{ runner.temp }}/vitest-junit/junit.xml",
        tier: "unit",
    },
];
const E2E_STAGES = ["e2e-default", "e2e-onboarding", "e2e-context-fabric", "visual"];
// Route-stress suites run inside the e2e-onboarding job (one runner, three sequential suites —
// GitHub concurrency limits); Context Fabric has its own job (CHAOS-15386).
const DEDICATED_E2E = [
    ["e2e-onboarding", "e2e-customer-push"],
    ["e2e-onboarding", "e2e-navigation"],
    ["e2e-onboarding", "e2e-onboarding"],
    ["e2e-context-fabric", "e2e-context-fabric"],
];
const E2E_HARNESS_CASES = [
    ...["1/5", "2/5", "3/5", "4/5", "5/5"].map((shard) => ({
        args: ["e2e-default", shard],
        expectedCommand: `test:e2e --shard ${shard}`,
        failScript: "test:e2e",
        name: `default shard ${shard}`,
    })),
    {
        args: ["e2e-customer-push"],
        expectedCommand: "test:e2e:customer-push",
        failScript: "test:e2e:customer-push",
        name: "customer push",
    },
    {
        args: ["e2e-visual"],
        expectedCommand: "test:e2e:visual",
        failScript: "test:e2e:visual",
        name: "visual",
    },
    {
        args: ["e2e-navigation"],
        expectedCommand: "test:e2e:navigation",
        failScript: "test:e2e:navigation",
        name: "navigation",
    },
    {
        args: ["e2e-onboarding"],
        expectedCommand: "test:e2e:onboarding",
        failScript: "test:e2e:onboarding",
        name: "onboarding",
    },
    {
        args: ["e2e-context-fabric"],
        expectedCommand: "test:e2e:context-fabric",
        failScript: "test:e2e:context-fabric",
        name: "Context Fabric",
    },
];

describe("CHAOS-3017 executable CI boundaries", () => {
    it("fails closed when change detection fails", () => {
        const aggregator = job(contents(TESTS_WORKFLOW), "test");

        expect(step(aggregator, "Check change detection")).toBe(
            [
                "            - name: Check change detection",
                "              if: needs.changes.result != 'success'",
                "              run: exit 1",
            ].join("\n"),
        );
    });

    it("accepts only skipped E2E jobs when the E2E filter is disabled", () => {
        const aggregator = job(contents(TESTS_WORKFLOW), "test");
        const skippedStep = step(aggregator, "Check E2E test stages were skipped");
        expect(skippedStep).toMatch(
            /^              if: needs\.changes\.result == 'success' && needs\.changes\.outputs\.code == 'true' && needs\.changes\.outputs\.e2e != 'true'$/mu,
        );
        expect(skippedStep).not.toContain("continue-on-error:");

        const script = stepRun(aggregator, "Check E2E test stages were skipped");
        const skipped = Object.fromEntries(E2E_STAGES.map((stage) => [stage, "skipped"]));
        expectSuccessfulProcess(executeWorkflowRun(script, skipped));
        for (const stage of E2E_STAGES) {
            for (const result of ["success", "failure", "cancelled"]) {
                const failed = executeWorkflowRun(script, { ...skipped, [stage]: result });
                expect(failed.status, `${stage}=${result}`).not.toBe(0);
            }
        }
    });

    it.each(GENERAL_TIERS)(
        "keeps the $jobId job and harness fail closed",
        ({ commands, jobId, packageScripts, stepExtras = "", tier }) => {
            const workflowJob = job(contents(TESTS_WORKFLOW), jobId);
            const workflowCommand = `bash ci/run_tests.sh ${tier}`;
            const scripts = JSON.parse(contents(PACKAGE_JSON)).scripts;
            expect(workflowJob).not.toContain("continue-on-error:");
            expect(workflowJob).toMatch(/^        if: needs\.changes\.outputs\.code == 'true'$/mu);
            expect(runStep(workflowJob, workflowCommand)).toBe(
                `            - run: ${workflowCommand}${stepExtras}`,
            );
            for (const [name, implementation] of Object.entries(packageScripts)) {
                expect(scripts[name]).toBe(implementation);
            }

            const success = recordHarnessPackageCommands([tier]);
            expectSuccessfulProcess(success.result);
            expect(success.commands).toEqual(commands);
            for (const command of commands) {
                const failScript = command.split(" ", 1)[0];
                const failed = recordHarnessPackageCommands([tier], { failScript });
                expect(failed.result.status, `${tier}: ${failScript}`).toBe(42);
            }
        },
    );

    it("runs lint and typecheck before the dependency audit, so a red audit cannot hide them", () => {
        const failed = recordHarnessPackageCommands(["quality"], { failScript: "audit" });
        expect(failed.result.status).toBe(42);
        expect(failed.commands.at(-1)).toBe("audit --audit-level=high --prod --json");
        expect(failed.commands).toContain("lint");
        expect(failed.commands).toContain("typecheck");
    });

    it("keeps aggregate CI unit execution independent of the test:unit alias", () => {
        const scripts = JSON.parse(contents(PACKAGE_JSON)).scripts;
        expect(scripts["test:ci"]).toBe("bash ci/run_tests.sh ci");

        const success = recordHarnessPackageCommands(["ci"]);
        expectSuccessfulProcess(success.result);
        expect(success.commands).toContain(
            "exec vitest run --coverage --coverage.reporter=text --coverage.reporter=lcov",
        );
        expect(success.commands).not.toContain("test:unit");

        const failed = recordHarnessPackageCommands(["ci"], { failScript: "exec" });
        expect(failed.result.status).toBe(42);
    });

    it("binds every E2E job and harness path to its real package script", () => {
        const workflow = contents(TESTS_WORKFLOW);
        const scripts = JSON.parse(contents(PACKAGE_JSON)).scripts;
        // CHAOS-12170: the serial entitlement-scenario project is part of the default suite.
        expect(scripts["test:e2e"]).toBe(
            "playwright test --project=authenticated --project=entitlement-scenario --project=unauthenticated",
        );
        expect(scripts["test:e2e:onboarding"]).toBe(
            "playwright test -c playwright.onboarding.config.ts",
        );
        expect(scripts["test:e2e:customer-push"]).toBe(
            "playwright test -c playwright.customer-push.config.ts",
        );
        expect(scripts["test:e2e:navigation"]).toBe(
            "playwright test -c playwright.navigation.config.ts",
        );
        expect(scripts["test:e2e:context-fabric"]).toBe("node scripts/context-fabric-qa.mjs");

        const defaultJob = job(workflow, "e2e-default");
        const defaultCommand = "bash ci/run_tests.sh e2e-default ${{ matrix.shard }}/5";
        expect(defaultJob).not.toContain("continue-on-error:");
        expect(runStep(defaultJob, defaultCommand)).toBe(`            - run: ${defaultCommand}`);
        expect(matrixShardLabels(defaultJob)).toEqual(["1/5", "2/5", "3/5", "4/5", "5/5"]);

        for (const [jobId, tier] of DEDICATED_E2E) {
            const workflowCommand = `bash ci/run_tests.sh ${tier}`;
            const workflowJob = job(workflow, jobId);
            expect(workflowJob).not.toContain("continue-on-error:");
            expect(workflowJob).toMatch(/^        if: needs\.changes\.outputs\.e2e == 'true'$/mu);
            // CHAOS-14495: the four suites of the onboarding job carry if/env keys under the run line.
            expect(runStep(workflowJob, workflowCommand).split("\n")[0]).toBe(
                `            - run: ${workflowCommand}`,
            );
        }

        // CHAOS-15386: Context Fabric is the one suite of its own job, not a step of the onboarding job.
        expect(job(workflow, "e2e-onboarding")).not.toContain("e2e-context-fabric");
        expect(
            runStep(job(workflow, "e2e-context-fabric"), "bash ci/run_tests.sh e2e-context-fabric"),
        ).toBe(
            [
                "            - run: bash ci/run_tests.sh e2e-context-fabric",
                "              env:",
                "                  PLAYWRIGHT_RESULTS_DIR: test-results/playwright-context-fabric",
            ].join("\n"),
        );
    });

    it.each(E2E_HARNESS_CASES)(
        "executes $name through the harness and propagates package failures",
        ({ args, expectedCommand, failScript }) => {
            const success = recordHarnessPackageCommands(args);
            expectSuccessfulProcess(success.result);
            expect(success.commands).toContain(expectedCommand);
            const failed = recordHarnessPackageCommands(args, { failScript });
            expect(failed.result.status).toBe(42);
        },
    );

    describe("wire-parity ops side (paired-change resolution)", () => {
        const qualityJob = () => job(contents(TESTS_WORKFLOW), "quality");
        const wireParityCommand = (environment) =>
            recordHarnessPackageCommands(["quality"], { environment }).commands.find((command) =>
                command.startsWith("graphql:wire-parity:check"),
            );

        it("hands the harness the resolved ops checkout and no tolerance input", () => {
            const workflowJob = qualityJob();
            expect(workflowJob).toContain("WIRE_PARITY_OPS_ROOT: dev-health-ops-parity");
            expect(workflowJob).not.toContain("WIRE_PARITY_TOLERATE_MANIFEST_ONLY");
            expect(workflowJob).toContain("path: dev-health-ops-parity");
            expect(workflowJob).toContain("ref: ${{ steps.wire-parity-ops-ref.outputs.ref }}");
            expect(workflowJob).toContain("go-version-file: dev-health-ops-parity/go.mod");
        });

        it("passes --ops-root from WIRE_PARITY_OPS_ROOT and nothing else, whatever the environment", () => {
            const parity = path.join(ROOT, "dev-health-ops-parity");
            const main = path.join(ROOT, "dev-health-ops-main");
            expect(wireParityCommand({})).toBe(`graphql:wire-parity:check --ops-root ${main}`);
            expect(wireParityCommand({ WIRE_PARITY_OPS_ROOT: parity })).toBe(
                `graphql:wire-parity:check --ops-root ${parity}`,
            );
            // The old variable no longer reaches the command.
            for (const value of ["", "0", "true", "1"]) {
                expect(
                    wireParityCommand({
                        WIRE_PARITY_OPS_ROOT: parity,
                        WIRE_PARITY_TOLERATE_MANIFEST_ONLY: value,
                    }),
                ).toBe(`graphql:wire-parity:check --ops-root ${parity}`);
            }
        });

        it("keeps the fixture main root when a paired ops root is in the ambient environment", () => {
            const parity = path.join(ROOT, "dev-health-ops-parity");
            const main = path.join(ROOT, "dev-health-ops-main");
            const ambient = process.env.WIRE_PARITY_OPS_ROOT;
            process.env.WIRE_PARITY_OPS_ROOT = parity;
            try {
                expect(wireParityCommand({})).toBe(`graphql:wire-parity:check --ops-root ${main}`);
                expect(wireParityCommand({ WIRE_PARITY_OPS_ROOT: parity })).toBe(
                    `graphql:wire-parity:check --ops-root ${parity}`,
                );
            } finally {
                if (ambient === undefined) delete process.env.WIRE_PARITY_OPS_ROOT;
                else process.env.WIRE_PARITY_OPS_ROOT = ambient;
            }
        });

        // Executes the workflow's own resolve step with a stub `git` whose
        // `ls-remote` exits with the given status, so the branch-lookup
        // decision is observed, not read.
        const resolveOpsRef = (branch, lsRemoteStatus) => {
            const directory = fs.mkdtempSync(path.join(os.tmpdir(), "wire-parity-resolve-"));
            try {
                const stub = [
                    "#!/usr/bin/env bash",
                    'echo "git $*" >> "$STUB_LOG"',
                    'exit "${STUB_LS_REMOTE_STATUS}"',
                    "",
                ].join("\n");
                fs.writeFileSync(path.join(directory, "git"), stub, { mode: 0o755 });
                const output = path.join(directory, "github-output");
                fs.writeFileSync(output, "");
                const script = stepRun(qualityJob(), "Resolve dev-health-ops ref for wire parity");
                const result = spawnSync("bash", ["-e", "-c", script], {
                    encoding: "utf8",
                    env: {
                        ...process.env,
                        BRANCH: branch,
                        GITHUB_OUTPUT: output,
                        PATH: `${directory}:${process.env.PATH}`,
                        STUB_LOG: path.join(directory, "git.log"),
                        STUB_LS_REMOTE_STATUS: String(lsRemoteStatus),
                    },
                });
                const log = fs.existsSync(path.join(directory, "git.log"))
                    ? fs.readFileSync(path.join(directory, "git.log"), "utf8")
                    : "";
                return { result, output: fs.readFileSync(output, "utf8"), log };
            } finally {
                fs.rmSync(directory, { force: true, recursive: true });
            }
        };

        it("checks out the same-named ops branch when it exists", () => {
            const { result, output, log } = resolveOpsRef("feat/paired", 0);
            expectSuccessfulProcess(result);
            expect(output).toBe("ref=feat/paired\n");
            expect(log).toContain("ls-remote --exit-code --heads");
        });

        it("uses ops main when no ops branch has that name (ls-remote exit 2)", () => {
            const { result, output } = resolveOpsRef("feat/unpaired", 2);
            expectSuccessfulProcess(result);
            expect(output).toBe("ref=main\n");
        });

        it.each([1, 128, 255])(
            "fails the step instead of falling back to main when ls-remote fails (exit %i)",
            (status) => {
                const { result, output } = resolveOpsRef("feat/paired", status);
                expect(result.status).not.toBe(0);
                expect(output).toBe("");
                expect(result.stdout).toContain("::error::wire parity: could not look up");
            },
        );

        it.each(["main", ""])("does not look up a branch for %j and uses ops main", (branch) => {
            const { result, output, log } = resolveOpsRef(branch, 128);
            expectSuccessfulProcess(result);
            expect(output).toBe("ref=main\n");
            expect(log).toBe("");
        });
    });
});
