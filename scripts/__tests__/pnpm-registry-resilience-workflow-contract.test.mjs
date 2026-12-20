import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const setup = "./.github/actions/setup-pnpm";
const install = "./.github/actions/install-web";

const callers = {
    "acr-pin-drift": ["bump"],
    "build-static": ["build", "test-e2e"],
    build: ["build"],
    "deploy-demo": ["build"],
    "live-e2e": ["live-e2e"],
    package: ["package"],
    tests: [
        "format",
        "quality",
        "build",
        "unit-shard",
        "unit",
        "e2e-default",
        "e2e-onboarding",
        "e2e-context-fabric",
        "visual",
        "design-lint",
    ],
};

describe("web pnpm setup", () => {
    it("bounds registry requests and retries the audit through its wrapper", () => {
        const ws = parse(read("pnpm-workspace.yaml"));
        for (const key of [
            "fetchTimeout",
            "fetchRetries",
            "fetchRetryMintimeout",
            "fetchRetryMaxtimeout",
        ]) {
            expect(ws[key], key).toBeGreaterThan(0);
        }
        const sh = read("ci/run_tests.sh");
        expect(sh).toContain("node ci/pnpm-audit-retry.mjs");
        expect(sh).not.toMatch(/^\s*pnpm audit/mu);
    });

    it("leaves only the separate Ask Dev checkout with an inline install", () => {
        const inline = [];
        for (const file of readdirSync(path.join(root, ".github/workflows")).filter((f) =>
            /\.ya?ml$/.test(f),
        )) {
            const { jobs } = parse(read(`.github/workflows/${file}`));
            for (const [job, { steps = [] }] of Object.entries(jobs)) {
                for (const step of steps) {
                    expect(step.uses ?? "").not.toMatch(/^pnpm\/action-setup@/);
                    expect(step.with?.cache).not.toBe("pnpm");
                    if (/\bpnpm install\b/.test(step.run ?? "")) {
                        inline.push([file, job, step["working-directory"], step.run]);
                    }
                }
            }
        }
        expect(inline).toEqual([
            [
                "tests.yml",
                "unit-shard",
                ".ask-dev-oracle",
                "pnpm install --ignore-scripts --frozen-lockfile",
            ],
        ]);
    });

    for (const [file, names] of Object.entries(callers)) {
        const { jobs } = parse(read(`.github/workflows/${file}.yml`));
        for (const name of names) {
            it(`${file}/${name} sets up pnpm after checkout and installs after Node`, () => {
                const steps = jobs[name].steps;
                const checkout = steps.findIndex(
                    (s) => s.uses?.startsWith("actions/checkout@") && !s.with?.repository,
                );
                const node = steps.findIndex((s) => s.uses?.startsWith("actions/setup-node@"));
                const setupSteps = steps.filter((s) => s.uses === setup);
                const installs = steps.filter((s) => s.uses === install);
                expect(setupSteps).toHaveLength(1);
                expect(installs).toHaveLength(1);
                const [binary] = setupSteps;
                const [deps] = installs;
                expect(checkout).toBeGreaterThanOrEqual(0);
                expect(steps.indexOf(binary)).toBeGreaterThan(checkout);
                expect(node).toBeGreaterThan(steps.indexOf(binary));
                expect(steps.indexOf(deps)).toBeGreaterThan(node);
                expect(binary["timeout-minutes"]).toBe(3);
                expect(String(steps[node].with["node-version"])).toBe(
                    file === "live-e2e" ? "25" : "22",
                );
                const prefix = name === "visual" ? "container-" : undefined;
                expect(binary.with?.["cache-prefix"]).toBe(prefix);
                expect(deps.with?.["cache-prefix"]).toBe(prefix);
                expect(deps.with?.["ignore-scripts"]).toBe(name === "bump" ? "true" : undefined);
                expect(deps.with?.["private-repo-token"]).toBe("${{ secrets.PRIVATE_REPO_TOKEN }}");
                const condition =
                    file === "build-static" && name === "build"
                        ? "env.SHOULD_BUILD == 'true'"
                        : undefined;
                for (const step of [binary, steps[node], deps]) expect(step.if).toBe(condition);
            });
        }
        if (["tests", "build", "build-static", "live-e2e"].includes(file)) {
            it(`${file} selects callers when only shared setup changes`, () => {
                const filter = jobs.changes.steps.find((s) => s.with?.filters);
                const paths = parse(filter.with.filters);
                for (const key of file === "tests" ? ["code", "e2e"] : ["code"]) {
                    expect(paths[key]).toContain(".github/actions/**");
                }
            });
        }
    }

    it("restores the pinned binary, provisions only on a miss and verifies a hit", () => {
        const { inputs, runs } = parse(read(`${setup}/action.yml`));
        expect(inputs["cache-prefix"].default).toBe("");
        const [version, restore, provision, save, hit] = runs.steps;
        expect(version.id).toBe("pnpm-version");
        expect(restore.id).toBe("pnpm-bin");
        expect(restore.with.path).toBe("~/setup-pnpm");
        expect(version.run).toContain("packageManager");
        expect(restore.uses).toMatch(/^actions\/cache\/restore@/);
        expect(restore.with.key).toBe(
            "pnpm-bin-${{ inputs.cache-prefix }}${{ runner.os }}-${{ runner.arch }}-${{ steps.pnpm-version.outputs.version }}",
        );
        expect(provision.uses).toMatch(/^pnpm\/action-setup@/);
        expect(provision.if).toBe("steps.pnpm-bin.outputs.cache-hit != 'true'");
        expect(save.if).toBe(provision.if);
        expect(save.uses).toMatch(/^actions\/cache\/save@/);
        expect(save.with).toEqual(restore.with);
        expect(hit.if).toBe("steps.pnpm-bin.outputs.cache-hit == 'true'");
        expect(hit.env.PNPM_VERSION).toBe("${{ steps.pnpm-version.outputs.version }}");
        expect(hit.run).toContain('test "$(pnpm --version)" = "$PNPM_VERSION"');
    });

    it("uses lock-specific partial caches before older stores and separates failed uploads", () => {
        const { inputs, runs } = parse(read(`${install}/action.yml`));
        expect(inputs["cache-prefix"].default).toBe("");
        expect(inputs["ignore-scripts"].default).toBe("false");
        const [locate, restore, deps, save, partial] = runs.steps;
        expect([locate.id, restore.id, deps.id]).toEqual([
            "pnpm-store",
            "pnpm-cache",
            "pnpm-install",
        ]);
        const prefix = "pnpm-store-${{ inputs.cache-prefix }}${{ runner.os }}-";
        const key = prefix + "${{ hashFiles('pnpm-lock.yaml') }}";
        expect(locate.run).toContain("pnpm store path --silent");
        expect(restore.uses).toMatch(/^actions\/cache\/restore@/);
        expect(restore.with.key).toBe(key);
        expect(restore.with["restore-keys"].trim().split("\n")).toEqual([
            key + "-partial-",
            prefix,
        ]);
        for (const step of [restore, save, partial])
            expect(step.with.path).toBe("${{ steps.pnpm-store.outputs.path }}");
        for (const step of [save, partial]) expect(step.uses).toMatch(/^actions\/cache\/save@/);
        expect(save.with.key).toBe(key);
        expect(save.if).toBe(
            "steps.pnpm-install.outcome == 'success' && steps.pnpm-cache.outputs.cache-hit != 'true'",
        );
        expect(partial.with.key).toBe(
            key + "-partial-${{ github.run_id }}-${{ github.run_attempt }}",
        );
        expect(partial.if).toBe(
            "always() && (steps.pnpm-install.outcome == 'failure' || steps.pnpm-install.outcome == 'cancelled')",
        );
    });

    it.each([
        ["false", "install --frozen-lockfile", 0],
        ["true", "install --frozen-lockfile --ignore-scripts", 0],
        ["false", "install --frozen-lockfile", 42],
    ])(
        "passes ignore-scripts=%s to pnpm and propagates its result (%s, exit %i)",
        (ignore, args, status) => {
            const { runs } = parse(read(`${install}/action.yml`));
            const step = runs.steps.find((s) => s.id === "pnpm-install");
            expect(step.env.IGNORE_SCRIPTS).toBe("${{ inputs.ignore-scripts }}");
            const result = spawnSync(
                step.shell,
                ["-eo", "pipefail", "-c", `pnpm() { echo "$*"; return ${status}; }\n${step.run}`],
                {
                    env: { ...process.env, IGNORE_SCRIPTS: ignore, PRIVATE_REPO_TOKEN: "" },
                    encoding: "utf8",
                },
            );
            expect(result.stdout.trim()).toBe(args);
            expect(result.status).toBe(status);
        },
    );

    it.each([
        [
            "false",
            0,
            [
                "install --frozen-lockfile --ignore-scripts auth=1 mode600=1",
                "rebuild token-file=absent",
            ],
        ],
        ["true", 0, ["install --frozen-lockfile --ignore-scripts auth=1 mode600=1"]],
        ["false", 42, ["install --frozen-lockfile --ignore-scripts auth=1 mode600=1"]],
    ])(
        "with a token (ignore-scripts=%s, exit %i) no package script runs while the token file exists",
        (ignore, status, calls) => {
            const { runs } = parse(read(`${install}/action.yml`));
            const step = runs.steps.find((s) => s.id === "pnpm-install");
            expect(step.env.PRIVATE_REPO_TOKEN).toBe("${{ inputs.private-repo-token }}");
            const temp = mkdtempSync(path.join(os.tmpdir(), "install-web-"));
            const pnpm = [
                "pnpm() {",
                '    if [ -n "${NPM_CONFIG_USERCONFIG:-}" ]; then',
                "        auth=$(grep -cx '//codeload.github.com/:_authToken=tok' \"$NPM_CONFIG_USERCONFIG\")",
                "        mode=$(find \"$NPM_CONFIG_USERCONFIG\" -perm 600 | wc -l | tr -d ' ')",
                '        echo "$* auth=$auth mode600=$mode"',
                "    else",
                '        if [ -e "$RUNNER_TEMP/private-repo.npmrc" ]; then f=present; else f=absent; fi',
                '        echo "$* token-file=$f"',
                "    fi",
                `    return ${status}`,
                "}",
            ].join("\n");
            const result = spawnSync(
                step.shell,
                ["-eo", "pipefail", "-c", `${pnpm}\n${step.run}`],
                {
                    env: {
                        ...process.env,
                        IGNORE_SCRIPTS: ignore,
                        PRIVATE_REPO_TOKEN: "tok",
                        RUNNER_TEMP: temp,
                        NPM_CONFIG_USERCONFIG: "",
                    },
                    encoding: "utf8",
                },
            );
            expect(result.stdout.trim().split("\n")).toEqual(calls);
            expect(result.status).toBe(status);
            expect(existsSync(path.join(temp, "private-repo.npmrc"))).toBe(false);
        },
    );
});
