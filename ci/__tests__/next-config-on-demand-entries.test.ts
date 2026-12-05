import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

// CHAOS-14923: the e2e dev server keeps its compiled pages; a production build and a plain `next dev` must not
// change. The real next.config.js is loaded in a child process with the given env.
const ROOT = path.resolve(__dirname, "../..");

function onDemandEntries(env: {
    NODE_ENV: "development" | "production" | "test";
    DEV_HEALTH_TEST_MODE?: string;
}): unknown {
    const result = spawnSync(
        process.execPath,
        [
            "-e",
            'const c = require("./next.config.js"); console.log("ONDEMAND=" + JSON.stringify(c.onDemandEntries ?? null));',
        ],
        {
            cwd: ROOT,
            encoding: "utf8",
            env: {
                PATH: process.env.PATH ?? "",
                HOME: process.env.HOME ?? "",
                ...env,
            },
        },
    );
    expect(result.status, result.stderr).toBe(0);
    const line = result.stdout.split("\n").find((entry) => entry.startsWith("ONDEMAND="));
    expect(line, result.stdout).toBeDefined();
    return JSON.parse(line!.slice("ONDEMAND=".length));
}

describe("next.config.js onDemandEntries", () => {
    it("is absent in a production build, also with test mode on", () => {
        expect(onDemandEntries({ NODE_ENV: "production" })).toBeNull();
        expect(
            onDemandEntries({ NODE_ENV: "production", DEV_HEALTH_TEST_MODE: "true" }),
        ).toBeNull();
    });

    it("is absent in a plain dev server", () => {
        expect(onDemandEntries({ NODE_ENV: "development" })).toBeNull();
    });

    it("keeps 30 pages for 30 minutes in the e2e dev server", () => {
        for (const nodeEnv of ["test", "development"] as const) {
            expect(onDemandEntries({ NODE_ENV: nodeEnv, DEV_HEALTH_TEST_MODE: "true" })).toEqual({
                maxInactiveAge: 30 * 60 * 1000,
                pagesBufferLength: 30,
            });
        }
    });
});
