import { describe, expect, it } from "vitest";

import { isOffboardRefusal, OFFBOARD_REFUSALS, replacementTokenFault } from "../answerChecks";

describe("live answer checks (CHAOS-15113)", () => {
    it("a replacement token of only whitespace is blank", () => {
        for (const planted of ["   ", "\t", " \n "]) {
            expect(replacementTokenFault(planted, "setup-token"), JSON.stringify(planted)).toBe(
                "blank",
            );
        }
    });

    it("an empty, missing or non-string token is blank", () => {
        for (const planted of ["", undefined, null, 42]) {
            expect(replacementTokenFault(planted, "setup-token"), String(planted)).toBe("blank");
        }
    });

    it("the previous token is not a replacement, and a new nonblank token is", () => {
        expect(replacementTokenFault("setup-token", "setup-token")).toBe(
            "same as the previous token",
        );
        expect(replacementTokenFault("new-token", "setup-token")).toBe("");
    });

    it("only 401, 403 and 404 refuse the offboarded member", () => {
        expect(OFFBOARD_REFUSALS).toEqual([401, 403, 404]);
        for (const status of [401, 403, 404]) {
            expect(isOffboardRefusal(status), String(status)).toBe(true);
        }
    });

    it("a server error, a redirect or a success is not a refusal", () => {
        for (const status of [200, 204, 302, 400, 409, 500, 502, 503]) {
            expect(isOffboardRefusal(status), String(status)).toBe(false);
        }
    });
});
