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
    runHarness,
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
            "knip",
            "audit --audit-level=high --prod --json",
        ],
        jobId: "quality",
        packageScripts: {
            "codegen:check": "graphql-codegen --config codegen.ts --check",
            "graphql:wire-parity:check": "tsx scripts/graphql-wire-parity.ts check",
            lint: "eslint src",
            typecheck: "tsc --noEmit",
            "check:org-provisioning": "node scripts/check-org-provisioning-calls.mjs",
            knip: "knip --include files --no-progress",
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
];
const UNIT_COMMAND = "exec vitest run --coverage --coverage.reporter=text --coverage.reporter=lcov";
const UNIT_SHARD_COMMANDS = (label, root) => [
    `exec vitest run --shard=${label.replace("-", "/")} --coverage --coverage.reporter=text-summary --reporter=default --reporter=blob --outputFile.blob=${root}/blob/blob-${label}.json`,
    `exec vitest run --merge-reports ${root}/blob --reporter=json --outputFile.json=${root}/files/files-${label}.json`,
];
const UNIT_MERGE_COMMANDS = (root) => [
    `exec vitest run --merge-reports ${root}/blob --coverage --coverage.reporter=text --coverage.reporter=lcov`,
    `exec vitest list --filesOnly --json=${root}/all-files.json`,
];

// A shard root under the OS temp dir holding the given number of blob files (plus one file that is not a blob).
function unitShardRoot(blobs) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "unit-shard-root-"));
    const blobDirectory = path.join(root, "blob");
    fs.mkdirSync(blobDirectory);
    for (let index = 1; index <= blobs; index += 1) {
        fs.writeFileSync(path.join(blobDirectory, `blob-${index}-2.json`), "[]");
    }
    fs.writeFileSync(path.join(blobDirectory, "other.json"), "[]");
    return root;
}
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

    it("keeps the local unit tier unsharded", () => {
        const success = recordHarnessPackageCommands(["unit"]);
        expectSuccessfulProcess(success.result);
        expect(success.commands).toEqual([UNIT_COMMAND]);
        const failed = recordHarnessPackageCommands(["unit"], { failScript: "exec" });
        expect(failed.result.status).toBe(42);
    });

    // CHAOS-15423: the CI unit suite runs in two shards and one merge job that keeps the id "unit".
    it("runs each unit shard through the harness and propagates its failure", () => {
        const workflowJob = job(contents(TESTS_WORKFLOW), "unit-shard");
        const workflowCommand = "bash ci/run_tests.sh unit-shard ${{ matrix.shard }}/2";
        expect(workflowJob).not.toContain("continue-on-error:");
        expect(workflowJob).toMatch(/^        if: needs\.changes\.outputs\.code == 'true'$/mu);
        expect(runStep(workflowJob, workflowCommand)).toBe(
            `            - run: ${workflowCommand}\n              id: unit-shard-tests`,
        );
        expect(matrixShardLabels(workflowJob)).toEqual(["1/2", "2/2"]);

        // A temp shard root: run_unit_shard clears its root, and in CI this file runs inside a real shard.
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "unit-shard-root-"));
        try {
            const environment = { UNIT_SHARD_ROOT: root };
            for (const shard of ["1/2", "2/2"]) {
                const success = recordHarnessPackageCommands(["unit-shard", shard], {
                    environment,
                });
                expectSuccessfulProcess(success.result);
                expect(success.commands).toEqual(
                    UNIT_SHARD_COMMANDS(shard.replace("/", "-"), root),
                );
                const failed = recordHarnessPackageCommands(["unit-shard", shard], {
                    environment,
                    failScript: "exec",
                });
                expect(failed.result.status, shard).toBe(42);
            }
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    it.each([[[]], [["0/2"]], [["3/2"]], [["1"]], [["1/2", "extra"]]])(
        "refuses unit-shard with arguments %j",
        (args) => {
            const result = runHarness(["unit-shard", ...args]);
            expect(result.status).not.toBe(0);
        },
    );

    it("merges the shard reports in the unit job, uploads a red merge too, and fails it last when a shard did not pass", () => {
        const workflowJob = job(contents(TESTS_WORKFLOW), "unit");
        const workflowCommand = "bash ci/run_tests.sh unit-merge";
        expect(workflowJob).not.toContain("continue-on-error:");
        expect(workflowJob).toMatch(/^        needs: \[changes, unit-shard\]$/mu);
        expect(workflowJob).toMatch(
            /^        if: \$\{\{ !cancelled\(\) && needs\.changes\.outputs\.code == 'true' \}\}$/mu,
        );
        // CHAOS-13768: the step carries an id (the JUnit upload reads its outcome) and the env that names the JUnit file.
        expect(runStep(workflowJob, workflowCommand)).toBe(
            `            - run: ${workflowCommand}\n              id: unit-tests\n              env:\n                  VITEST_JUNIT_FILE: \${{ runner.temp }}/vitest-junit/junit.xml`,
        );
        const steps = workflowJob.split(/\n(?= {12}- )/u);
        const at = (text) => steps.findIndex((s) => s.includes(text));
        const gateName = "- name: Check the shard reports can be merged";
        const mergeRun = `- run: ${workflowCommand}`;
        // Download, gate (default success()), merge (default success()), then the uploads on the merge outcome, and
        // last the shard result check on always(): a gate pass with a red shard still uploads the red JUnit and lcov.
        expect(at("- name: Download the shard reports")).toBe(at(gateName) - 1);
        expect(at(gateName)).toBe(at(mergeRun) - 1);
        expect(steps[at(gateName)]).not.toMatch(/^ {14}if:/mu);
        expect(steps[at(mergeRun)]).not.toMatch(/^ {14}if:/mu);
        for (const upload of ["Upload coverage lcov", "Upload vitest JUnit"]) {
            expect(at(`- name: ${upload}`)).toBeGreaterThan(at(mergeRun));
            expect(step(workflowJob, upload)).toContain(
                "if: always() && steps.unit-tests.outcome != 'skipped'",
            );
        }
        const last = steps.at(-1);
        expect(last).toContain("- name: Check both shards passed");
        expect(last).toMatch(/^ {14}if: always\(\)$/mu);
        const union = step(workflowJob, "Check every unit test file ran in exactly one shard");
        expect(union).toContain("if: always() && steps.unit-tests.outcome != 'skipped'");
        expect(union).toContain(
            "run: node ci/check-unit-shard-union.mjs --full test-results/vitest-shard/all-files.json test-results/vitest-shard/files/files-1-2.json test-results/vitest-shard/files/files-2-2.json",
        );

        const root = unitShardRoot(2);
        try {
            const environment = { UNIT_SHARD_ROOT: root };
            const success = recordHarnessPackageCommands(["unit-merge"], { environment });
            expectSuccessfulProcess(success.result);
            expect(success.commands).toEqual(UNIT_MERGE_COMMANDS(root));
            const failed = recordHarnessPackageCommands(["unit-merge"], {
                environment,
                failScript: "exec",
            });
            expect(failed.result.status).toBe(42);
            // A failed merge still writes the full list for the union check.
            expect(failed.commands).toEqual(UNIT_MERGE_COMMANDS(root));
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

    it.each([0, 1, 3])("unit-merge with %i blob files exits 1 before any vitest call", (blobs) => {
        const root = unitShardRoot(blobs);
        const bin = fs.mkdtempSync(path.join(os.tmpdir(), "unit-merge-bin-"));
        const calls = path.join(bin, "calls.log");
        fs.writeFileSync(path.join(bin, "pnpm"), `#!/usr/bin/env bash\necho "$*" >> "${calls}"\n`, {
            mode: 0o755,
        });
        try {
            const result = runHarness(["unit-merge"], {
                PATH: `${bin}:${process.env.PATH}`,
                UNIT_SHARD_ROOT: root,
            });
            expect(result.status, result.stderr).toBe(1);
            expect(result.stderr).toContain(`found ${blobs}; no merged report is written`);
            expect(fs.existsSync(calls)).toBe(false);
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
            fs.rmSync(bin, { force: true, recursive: true });
        }
    });

    // The gate step, run as GitHub runs it. markers: the run attempt each shard report carries (null: no marker).
    it.each([
        ["success", 2, [1, 1], 1, 0],
        ["failure", 2, [2, 2], 2, 0],
        ["cancelled", 2, [3, 3], 3, 0],
        ["success", 2, [1, 2], 2, 0],
        ["failure", 2, [1, 2], 2, 1],
        ["failure", 2, [2, null], 2, 1],
        ["skipped", 0, [], 1, 1],
        ["failure", 1, [2], 2, 1],
        ["success", 1, [1], 1, 1],
        ["success", 0, [], 1, 1],
        ["success", 3, [1, 1, 1], 1, 1],
        ["success", null, [], 1, 1],
    ])(
        "the merge gate with result %s, %s blobs, markers %j at attempt %i exits %i",
        (shardResult, blobs, markers, runAttempt, want) => {
            const script = stepRun(
                job(contents(TESTS_WORKFLOW), "unit"),
                "Check the shard reports can be merged",
            );
            const directory = fs.mkdtempSync(path.join(os.tmpdir(), "unit-shard-gate-"));
            try {
                // null: no shard report was downloaded at all.
                if (blobs !== null) {
                    const root = path.join(directory, "test-results/vitest-shard");
                    fs.mkdirSync(path.join(root, "blob"), { recursive: true });
                    fs.mkdirSync(path.join(root, "attempt"), { recursive: true });
                    for (let index = 1; index <= blobs; index += 1) {
                        fs.writeFileSync(path.join(root, "blob", `blob-${index}-2.json`), "[]");
                        const marker = markers[index - 1];
                        if (marker !== null) {
                            fs.writeFileSync(
                                path.join(root, "attempt", `attempt-${index}-2.json`),
                                `${marker}\n`,
                            );
                        }
                    }
                    fs.writeFileSync(path.join(root, "blob", "other.json"), "[]");
                }
                const result = spawnSync(
                    "bash",
                    ["--noprofile", "--norc", "-eo", "pipefail", "-c", script],
                    {
                        cwd: directory,
                        encoding: "utf8",
                        env: {
                            ...process.env,
                            RUN_ATTEMPT: String(runAttempt),
                            SHARD_RESULT: shardResult,
                        },
                    },
                );
                expect(result.status, result.stdout + result.stderr).toBe(want);
            } finally {
                fs.rmSync(directory, { force: true, recursive: true });
            }
        },
    );

    it.each([
        ["success", 0],
        ["failure", 1],
        ["cancelled", 1],
        ["skipped", 1],
    ])("the last step with shard result %s exits %i", (shardResult, want) => {
        const script = stepRun(job(contents(TESTS_WORKFLOW), "unit"), "Check both shards passed");
        const result = spawnSync(
            "bash",
            ["--noprofile", "--norc", "-eo", "pipefail", "-c", script],
            {
                encoding: "utf8",
                env: { ...process.env, SHARD_RESULT: shardResult },
            },
        );
        expect(result.status, result.stdout + result.stderr).toBe(want);
    });

    it("each shard report carries the run attempt that wrote it", () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), "unit-shard-marker-"));
        try {
            const { result } = recordHarnessPackageCommands(["unit-shard", "2/2"], {
                environment: { GITHUB_RUN_ATTEMPT: "7", UNIT_SHARD_ROOT: root },
            });
            expectSuccessfulProcess(result);
            expect(fs.readFileSync(path.join(root, "attempt", "attempt-2-2.json"), "utf8")).toBe(
                "7\n",
            );
        } finally {
            fs.rmSync(root, { force: true, recursive: true });
        }
    });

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
        expect(success.commands).toContain(UNIT_COMMAND);
        expect(success.commands.join("\n")).not.toMatch(/--shard|--merge-reports/u);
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
