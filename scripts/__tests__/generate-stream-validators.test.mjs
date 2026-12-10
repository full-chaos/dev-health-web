import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { generateStreamValidators } from "../generate-stream-validators.mjs";

describe("generateStreamValidators", () => {
    it("writes the module and declarations once, then leaves current output alone", async () => {
        const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "stream-validators-"));
        try {
            expect(await generateStreamValidators({ outputDir })).toBe(2);
            const source = fs.readFileSync(path.join(outputDir, "streamValidators.js"), "utf8");
            expect(source).toContain("export const validateInvestigationEvent");
            expect(source).toContain("export const validateInvestigationResultV2");
            expect(source).not.toMatch(/\brequire\(|new Function|\beval\(/u);
            expect(
                fs.readFileSync(path.join(outputDir, "streamValidators.d.ts"), "utf8"),
            ).toContain("validateInvestigationResultV1");
            expect(await generateStreamValidators({ outputDir })).toBe(0);
        } finally {
            fs.rmSync(outputDir, { recursive: true, force: true });
        }
    });
});
