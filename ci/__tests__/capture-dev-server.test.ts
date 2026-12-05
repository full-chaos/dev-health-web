import { afterEach, describe, expect, it, vi } from "vitest";
import { captureDevServer } from "../next-dev-env";

// CHAOS-14923: the capture path appends to NODE_OPTIONS in the shell and leaves the command alone otherwise.
describe("captureDevServer", () => {
    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("returns the command unchanged and ignores stdout when E2E_CAPTURE_DIR is unset", () => {
        vi.stubEnv("E2E_CAPTURE_DIR", "");
        expect(captureDevServer("npm run dev", "x")).toEqual({
            command: "npm run dev",
            stdout: "ignore",
        });
    });

    it("keeps the existing NODE_OPTIONS and adds the GC clock preload", () => {
        vi.stubEnv("E2E_CAPTURE_DIR", "test-results/e2e-capture");
        const { command, stdout } = captureDevServer("npm run dev", "x");
        expect(stdout).toBe("pipe");
        expect(command).toContain('export NODE_OPTIONS="${NODE_OPTIONS:-} --import file://');
        expect(command).toContain("gc-clock.mjs");
        expect(command).toContain("( npm run dev ) 2>&1 | perl -MTime::HiRes=time");
        expect(command).toContain('| tee -a "$E2E_CAPTURE_DIR/dev-server-x.log"');
    });
});
