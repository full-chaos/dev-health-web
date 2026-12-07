/**
 * CHAOS-14892: a complete sign-out (Ops logout answered 200) marks the ended session: a Valkey key of the
 * sha256 of the access token's sid claim, ENDED_TTL_SECONDS, so a copy of the cookie replayed later names no user. A
 * refused or failed logout marks nothing. No key or log line holds the raw sid.
 */
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";

import { processMemo } from "@/lib/processMemo";
import { ENDED_TTL_SECONDS } from "@/lib/sessionEnded";
import { inSeconds, mint } from "@/test/eddsaAnswer";
import { supersedeValkey } from "@/test/supersedeValkey";

const SECRET = "chaos-14892-revoke-test-secret";
const ORIGIN = "https://app.example.test";
const SID = "ses_EEEEEEEEEEEEEEEEEEEEEQ";

const { valkey, logs } = vi.hoisted(() => ({
    valkey: { current: undefined as unknown },
    logs: [] as unknown[],
}));
vi.mock("@/lib/redis", () => ({ getRedis: async () => valkey.current }));
vi.mock("@/lib/logger", () => {
    const capture = (...args: unknown[]) => logs.push(args);
    const child = () => ({ child, debug: capture, error: capture, info: capture, warn: capture });
    return { logger: child() };
});

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://ops.example.test");

const fetchMock = vi.fn();
let POST: (request: Request) => Promise<Response>;
let fake = supersedeValkey();

beforeAll(async () => {
    vi.stubGlobal("fetch", fetchMock);
    ({ POST } = (await import("../route")) as unknown as { POST: typeof POST });
});
afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});
beforeEach(() => {
    // The sign-out record warning throttle (src/lib/sessionEnded.ts) lives per process.
    processMemo<number>("sessionEndedWarn").delete("lastWarnAt");
    fetchMock.mockReset();
    logs.length = 0;
    fake = supersedeValkey();
    valkey.current = fake.client;
});

const endedKey = `web:session-ended:${createHash("sha256").update(SID).digest("hex")}`;

async function revoke(accessToken = mint({ sid: SID, exp: inSeconds(1800) })): Promise<Response> {
    const name = "__Secure-authjs.session-token";
    const value = await encode({
        salt: name,
        secret: SECRET,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            access_token: accessToken,
            refresh_token: "refresh-1",
            expires_at: Date.now() + 60 * 60 * 1000,
            last_validated: Date.now(),
        },
    });
    return POST(
        new Request(`${ORIGIN}/api/auth/revoke-session`, {
            headers: { origin: ORIGIN, cookie: `${name}=${value}` },
            method: "POST",
        }),
    );
}

describe("POST /api/auth/revoke-session marks the ended session (CHAOS-14892)", () => {
    it("a logout Ops answered 200 marks the sid claim's hash for ENDED_TTL_SECONDS", async () => {
        fetchMock.mockResolvedValue(Response.json({ message: "Logout successful" }));
        expect((await revoke()).status).toBe(204);
        expect([...fake.store.keys()]).toEqual([endedKey]);
        expect(fake.store.get(endedKey)?.seconds).toBe(ENDED_TTL_SECONDS);
        expect([...fake.store.keys()].join() + JSON.stringify(logs)).not.toContain(SID);
    });

    it.each([
        ["a refused logout (401)", () => new Response(null, { status: 401 })],
        ["a failed logout (502)", () => new Response(null, { status: 502 })],
    ])("%s marks nothing", async (_name, answer) => {
        fetchMock.mockResolvedValue(answer());
        expect((await revoke()).status).toBe(502);
        expect(fake.store.size).toBe(0);
    });

    it("an access token with no sid claim marks nothing, with one warning", async () => {
        fetchMock.mockResolvedValue(Response.json({ message: "Logout successful" }));
        expect((await revoke("opaque-access-token-without-claims")).status).toBe(204);
        expect(fake.store.size).toBe(0);
        const warnings = logs.filter(
            (args) =>
                (args as unknown[])[0] &&
                ((args as unknown[])[0] as { module?: string }).module === "session-ended",
        );
        expect(
            warnings.map((args) => ((args as unknown[])[0] as { reason?: string }).reason),
        ).toEqual(["no_sid"]);
    });
});
