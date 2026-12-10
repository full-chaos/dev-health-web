/**
 * CHAOS-14956: a validation refusal is kept server-side. The refusing read marks the hashed sid of the administrator's
 * access token in Valkey (`web:session-refused:` + sha256(sid)), so a copy of the pre-refusal cookie is refused on its next
 * read, on any pod. Reader ruling F2: the mark lives min(ENDED_TTL_SECONDS, the access token's remaining signed life + 15 min)
 * seconds (15 min only when the exp is missing or past; never less than 1 s). These cells pin the EX value.
 * Real path: applyBackendValidationMemo (the validate call and its refusal); edges stubbed: fetch (Ops), @/lib/redis.
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { JWT } from "next-auth/jwt";

import { processMemo } from "@/lib/processMemo";
import { ENDED_TTL_SECONDS } from "@/lib/sessionTiming";
import { mint } from "@/test/eddsaAnswer";
import { supersedeValkey } from "@/test/supersedeValkey";

const SID = "ses_RRRRRRRRRRRRRRRRRRRRRQ";
const TAIL_SECONDS = 15 * 60;

const { valkey } = vi.hoisted(() => ({ valkey: { current: undefined as unknown } }));
vi.mock("@/lib/redis", () => ({ getRedis: async () => valkey.current }));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://backend.test" }));
const { warns } = vi.hoisted(() => ({ warns: [] as unknown[][] }));
vi.mock("@/lib/logger", () => {
    const child = (): Record<string, unknown> => ({
        trace: vi.fn(),
        debug: vi.fn(),
        info: vi.fn(),
        warn: (...args: unknown[]) => warns.push(args),
        error: vi.fn(),
        fatal: vi.fn(),
        child,
    });
    return { logger: child() };
});

let applyBackendValidationMemo: typeof import("@/lib/authValidationMemo").applyBackendValidationMemo;
let resetValidationMemoForTests: () => void;
let fake = supersedeValkey();

beforeAll(async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(JSON.stringify({ detail: "refused" }), { status: 401 })),
    );
    ({ applyBackendValidationMemo, resetValidationMemoForTests } =
        await import("@/lib/authValidationMemo"));
});

afterAll(() => {
    vi.unstubAllGlobals();
});

beforeEach(() => {
    fake = supersedeValkey();
    valkey.current = fake.client;
    resetValidationMemoForTests();
    warns.length = 0;
    // The refusal record warning window lives per process (src/lib/sessionRefused.ts).
    processMemo<number>("sessionRefusedWarn").delete("lastWarnAt");
    processMemo<number>("sessionRefusedWarn").delete("unavailableChecks");
});

afterEach(() => {
    vi.useRealTimers();
});

const refusedKey = (sid: string) =>
    `web:session-refused:${createHash("sha256").update(sid).digest("hex")}`;

/** A signed-shape access token with the given claims (the mark reads them unverified, as the sid of the 14884 hold). */
function accessWith(claims: Record<string, unknown>): string {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    return `${b64({ alg: "EdDSA", typ: "at+jwt" })}.${b64(claims)}.c2ln`;
}

/** The EX seconds of the refusal mark the refusing read wrote for SID (undefined: no mark). */
async function refuseAndReadEx(accessToken: string): Promise<number | undefined> {
    const token: JWT = {
        id: "user-1",
        access_token: accessToken,
        refresh_token: "refresh-1",
    };
    await applyBackendValidationMemo(token, Date.now());
    expect(token.error, "control: the backend refused the session").toBe("user_invalid");
    return fake.store.get(refusedKey(SID))?.seconds;
}

describe("CHAOS-14956 F2: the refusal mark's EX value", () => {
    // A whole-second clock, so the signed exp (seconds) and the remaining life agree exactly.
    const t0 = Math.floor(Date.now() / 1000) * 1000;
    const nowS = t0 / 1000;

    it("TTL-SHORT: a refused access token with 600 s of signed life left marks its sid for 600 + 900 s", async () => {
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        expect(
            await refuseAndReadEx(mint({ sid: SID, exp: nowS + 600 })),
            "TTL-SHORT the mark lives the remaining signed life plus 15 min",
        ).toBe(600 + TAIL_SECONDS);
    });

    it("TTL-LONG: a refused access token with 30 days of signed life left marks its sid for ENDED_TTL_SECONDS", async () => {
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        expect(
            await refuseAndReadEx(accessWith({ sid: SID, exp: nowS + 30 * 24 * 60 * 60 })),
            "TTL-LONG the mark never outlives the sign-out mark",
        ).toBe(ENDED_TTL_SECONDS);
    });

    it("TTL-PAST: a refused access token whose signed exp is past marks its sid for 15 min", async () => {
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        expect(
            await refuseAndReadEx(mint({ sid: SID, exp: nowS - 30, iat: nowS - 600 })),
            "TTL-PAST the 15 min part only",
        ).toBe(TAIL_SECONDS);
    });

    it("TTL-NOEXP: a refused access token with no exp claim marks its sid for 15 min", async () => {
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        expect(
            await refuseAndReadEx(accessWith({ sid: SID })),
            "TTL-NOEXP the 15 min part only",
        ).toBe(TAIL_SECONDS);
    });
});

describe("CHAOS-14956 F1: the refusal record fails open with a throttled WARN, as the sign-out mark", () => {
    const refusedWarns = () =>
        warns.filter((args) => (args[0] as { module?: unknown }).module === "session-refused");

    it("FO-1: no Valkey client: the refusal still ends this read, nothing is marked, the check answers false, one WARN", async () => {
        valkey.current = null;
        const { isSessionRefused } = await import("@/lib/sessionRefused");
        const token: JWT = {
            id: "user-1",
            access_token: mint({ sid: SID }),
            refresh_token: "refresh-1",
        };
        await applyBackendValidationMemo(token, Date.now());
        expect(token.error, "the read that got the refusal still ends").toBe("user_invalid");
        expect(await isSessionRefused(SID), "unknown is not refused").toBe(false);
        expect(refusedWarns().map((args) => args[0])).toEqual([
            {
                module: "session-refused",
                operation: "mark",
                reason: "no_client",
                unavailable_checks: 0,
            },
        ]);
    });

    it("FO-2: an EXISTS that throws answers false; a SET that throws does not throw", async () => {
        valkey.current = {
            set: async () => {
                throw new Error("valkey down");
            },
            exists: async () => {
                throw new Error("valkey down");
            },
        };
        const { isSessionRefused, markSessionRefused } = await import("@/lib/sessionRefused");
        await expect(markSessionRefused(mint({ sid: SID }), Date.now())).resolves.toBeUndefined();
        expect(await isSessionRefused(SID)).toBe(false);
        expect(refusedWarns().length, "one WARN per window").toBe(1);
    });

    it("FO-3: a token with no sid is never asked (no Valkey call)", async () => {
        let calls = 0;
        valkey.current = {
            set: async () => (calls += 1),
            exists: async () => (calls += 1),
        };
        const { isSessionRefused } = await import("@/lib/sessionRefused");
        expect(await isSessionRefused(undefined)).toBe(false);
        expect(calls).toBe(0);
    });
});
