import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const WORKFLOW = path.join(ROOT, ".github/workflows/build-static.yml");

describe("static build E2E artifact retention", () => {
    it("uploads the generated HTML and raw Playwright artifact roots", () => {
        const workflow = fs.readFileSync(WORKFLOW, "utf8");

        expect(workflow).toContain("path: test-results/playwright-html/");
        expect(workflow).toContain("path: test-results/playwright/");
        expect(workflow).not.toContain("path: playwright-report/");
    });
});

describe("static build change filtering", () => {
    it("skips pnpm setup when no build-relevant files changed", () => {
        const workflow = fs.readFileSync(WORKFLOW, "utf8");
        const buildJob = workflow.match(/\n    build:\n([\s\S]*?)\n    test-e2e:/)?.[1];

        expect(buildJob).toMatch(
            /- name: Setup pnpm\n\s+if: env\.SHOULD_BUILD == 'true'( && [^\n]+)?\n\s+uses: pnpm\/action-setup/,
        );
    });
});

describe("static build runs lint and unit tests once per PR", () => {
    it("leaves lint and unit tests to the Tests workflow", () => {
        const workflow = fs.readFileSync(WORKFLOW, "utf8");
        const buildJob = workflow.match(/\n    build:\n([\s\S]*?)\n    test-e2e:/)?.[1];

        expect(buildJob).toBeDefined();
        expect(buildJob).toMatch(/\n\s+run: pnpm build\n/);
        expect(buildJob).not.toMatch(/\bpnpm lint\b/);
        expect(buildJob).not.toMatch(/\bpnpm test:unit\b/);
    });
});
