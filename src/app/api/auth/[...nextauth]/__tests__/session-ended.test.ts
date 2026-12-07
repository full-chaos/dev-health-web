/**
 * CHAOS-14892: a web session cookie copied before a complete sign-out and replayed later names no user.
 * The revoke route marks the ended session (a Valkey key of the sha256 of its sid claim, ENDED_TTL_SECONDS); a session
 * read of a marked session serves no session and clears the cookie. After the mark, the periodic validation
 * ends it: a session the backend refused ("user_invalid", "refresh_failed") serves no user. A transient
 * refresh error (network, 5xx, 429) keeps the user.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { VALIDATION_BACKOFF_CAP_MS, VALIDATION_INTERVAL_MS } from "@/lib/authValidationMemo";
import { processMemo } from "@/lib/processMemo";
import { ENDED_TTL_SECONDS, markSessionEnded } from "@/lib/sessionEnded";
import { REFRESH_IDLE_TTL_SECONDS } from "@/lib/sessionTiming";
import { ISSUER, inSeconds, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-14892-ended-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const SID = "ses_EEEEEEEEEEEEEEEEEEEEEQ";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

const valkey = vi.hoisted(() => ({
    mode: "ok" as "ok" | "none" | "throw" | "hang",
    store: new Map<string, number>(),
    endedChecks: 0,
}));
vi.mock("@/lib/redis", () => {
    const client = {
        async set(key: string, _value: string, ex: string, seconds: number) {
            if (valkey.mode === "throw") throw new Error("valkey down");
            if (valkey.mode === "hang") return new Promise(() => undefined);
            expect(ex).toBe("EX");
            valkey.store.set(key, Date.now() + seconds * 1000);
            return "OK";
        },
        async exists(key: string) {
            if (key.startsWith("web:session-ended:")) valkey.endedChecks += 1;
            if (valkey.mode === "throw") throw new Error("valkey down");
            if (valkey.mode === "hang") return new Promise(() => undefined);
            return (valkey.store.get(key) ?? 0) > Date.now() ? 1 : 0;
        },
    };
    return { getRedis: async () => (valkey.mode === "none" ? null : client) };
});

// The real logger, with its warn calls recorded (the logger is a Proxy: vi.spyOn cannot wrap it).
const { warnCalls } = vi.hoisted(() => ({ warnCalls: [] as unknown[][] }));
vi.mock("@/lib/logger", async (importOriginal) => {
    const real = await importOriginal<typeof import("@/lib/logger")>();
    const logger = new Proxy(real.logger, {
        get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver) as unknown;
            if (prop !== "warn" || typeof value !== "function") return value;
            return (...args: unknown[]) => {
                warnCalls.push(args);
                return (value as (...a: unknown[]) => unknown).apply(target, args);
            };
        },
    });
    return { ...real, logger };
});

const backend = vi.fn();
type Route = (req: NextRequest) => Promise<Response>;
let GET: Route;
let POST: Route;
let auth: typeof import("@/lib/auth").auth;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET, POST } = (await import("../route")) as unknown as { GET: Route; POST: Route });
    ({ auth } = await import("@/lib/auth"));
}, 120_000);

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    valkey.mode = "ok";
    valkey.store.clear();
    valkey.endedChecks = 0;
    backend.mockReset();
    warnCalls.length = 0;
    // The sign-out record warning throttle (src/lib/sessionEnded.ts) lives per process.
    processMemo<number>("sessionEndedWarn").delete("lastWarnAt");
});

afterEach(() => {
    vi.useRealTimers();
});

// The hand-made marks live as long as the real writer's (ENDED_TTL_SECONDS), never a literal.
const MARK_MS = ENDED_TTL_SECONDS * 1000;
const endedKey = (sid: string) =>
    `web:session-ended:${createHash("sha256").update(sid).digest("hex")}`;
const supersededKey = (sid: string) =>
    `web:session-superseded:${createHash("sha256").update(sid).digest("hex")}`;
const status = (code: number) => async () =>
    new Response(JSON.stringify({ detail: "refused" }), {
        status: code,
        headers: { "content-type": "application/json" },
    });

let serial = 0;
/** A signed-in cookie as it was at sign-out time `at` (its last validation then). */
async function cookieAt(
    at: number,
    extra: Record<string, unknown> = {},
    sid = SID,
): Promise<string> {
    serial += 1;
    const value = await encode({
        secret: SECRET,
        salt: COOKIE,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            // A distinct access token per cookie: the per-process validation memo keys on it.
            access_token: mint({
                sid,
                exp: inSeconds(1800),
                sub: `prn_${String(serial).padStart(22, "A")}`,
            }),
            refresh_token: "refresh-1",
            expires_at: at + 60 * 60 * 1000,
            last_validated: at,
            ...extra,
        },
    });
    return `${COOKIE}=${value}`;
}

/** The session token a Set-Cookie line writes (undefined for a clearing line). */
async function writtenToken(lines: string[]) {
    const pair = lines
        .map((l) => l.split(";")[0])
        .find((p) => p.startsWith(`${COOKIE}=`) && p.length > COOKIE.length + 1);
    return pair
        ? decode({ secret: SECRET, salt: COOKIE, token: pair.slice(COOKIE.length + 1) })
        : undefined;
}

async function read(cookie: string) {
    const res = await GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }));
    const body = (await res.json()) as { user?: { id?: string }; error?: string } | null;
    const sessionLines = res.headers.getSetCookie().filter((c) => c.startsWith(`${COOKIE}`));
    return { body, sessionLines };
}

describe("a cookie replayed after a complete sign-out", () => {
    it("t = 0 (marked): no session, and the cookie is cleared", async () => {
        const t0 = Date.now();
        const cookie = await cookieAt(t0);
        valkey.store.set(endedKey(SID), t0 + MARK_MS);
        const { body, sessionLines } = await read(cookie);
        expect(body?.user, "no user").toBeUndefined();
        expect(sessionLines.length, "a line that clears the session cookie").toBeGreaterThan(0);
        expect(sessionLines.every((l) => /=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(l))).toBe(
            true,
        );
        expect(backend).not.toHaveBeenCalled();
    });

    it("the proxy read of a marked session is no session and hands the proxy the clearing lines", async () => {
        const t0 = Date.now();
        valkey.store.set(endedKey(SID), t0 + MARK_MS);
        const lines: string[] = [];
        const session = await auth({
            request: new Request(`${ORIGIN}/dashboard`, {
                headers: { cookie: await cookieAt(t0) },
            }),
            onSessionCookies: (setCookies) => lines.push(...setCookies),
        });
        expect(session).toBeNull();
        const sessionLines = lines.filter((l) => l.startsWith(COOKIE));
        expect(sessionLines.length, "the proxy writes the clearing lines").toBeGreaterThan(0);
        expect(sessionLines.every((l) => /=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(l))).toBe(
            true,
        );
    });

    it("t = 121 s (still marked): the copy names no user and no validate call goes out", async () => {
        backend.mockImplementation(status(401));
        const t0 = Date.now();
        const cookie = await cookieAt(t0);
        valkey.store.set(endedKey(SID), t0 + MARK_MS);
        vi.useFakeTimers({ now: t0 + 121_000, toFake: ["Date"] });
        const { body } = await read(cookie);
        expect(body?.user, "the mark still names no user").toBeUndefined();
        expect(backend).not.toHaveBeenCalled();
    });

    it("t = the mark's TTL + 1 s (mark gone): the backend refuses and the session names no user", async () => {
        backend.mockImplementation(status(401));
        const t0 = Date.now();
        const cookie = await cookieAt(t0);
        valkey.store.set(endedKey(SID), t0 + MARK_MS);
        vi.useFakeTimers({ now: t0 + MARK_MS + 1_000, toFake: ["Date"] });
        const { body } = await read(cookie);
        // Past the mark the read reaches the backend: validation while the access token lives, else its refresh.
        const paths = backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname);
        expect(paths).toHaveLength(1);
        expect(["/api/v1/auth/validate", "/api/v1/auth/refresh"]).toContain(paths[0]);
        expect(body?.user, "no user after the backend refused").toBeUndefined();
    });

    it("Valkey down, t >= the validation age (61 s): the validation refuses and no user is named", async () => {
        backend.mockImplementation(status(401));
        valkey.mode = "throw";
        const t0 = Date.now();
        const cookie = await cookieAt(t0);
        vi.useFakeTimers({ now: t0 + 61_000, toFake: ["Date"] });
        const { body } = await read(cookie);
        expect(body?.user).toBeUndefined();
    });

    it("a session read asks the sign-out record once, an unmarked update once, and other auth calls never", async () => {
        const cookie = await cookieAt(Date.now());
        const csrfRes = await GET(
            new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie } }),
        );
        expect(valkey.endedChecks, "the csrf call asks nothing").toBe(0);
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const csrfCookie = csrfRes.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .find((c) => c.startsWith("authjs.csrf-token="));
        const res = await POST(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                method: "POST",
                headers: { cookie: `${cookie}; ${csrfCookie}`, "content-type": "application/json" },
                body: JSON.stringify({ csrfToken, data: {} }),
            }),
        );
        expect(res.status).toBe(200);
        expect(((await res.json()) as { user?: { id?: string } } | null)?.user?.id).toBe("user-1");
        expect(valkey.endedChecks, "an unmarked update asks once and proceeds").toBe(1);
        await read(cookie);
        expect(valkey.endedChecks, "a session read asks once").toBe(2);
    });

    it("an update (POST /api/auth/session) with the old cookie + its csrf token after the sign-out mark names no user", async () => {
        const t0 = Date.now();
        const cookie = await cookieAt(t0);
        valkey.store.set(endedKey(SID), t0 + MARK_MS);
        const csrfRes = await GET(
            new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie } }),
        );
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const csrfCookie = csrfRes.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .find((c) => c.startsWith("authjs.csrf-token="));
        const res = await POST(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                method: "POST",
                headers: { cookie: `${cookie}; ${csrfCookie}`, "content-type": "application/json" },
                body: JSON.stringify({ csrfToken, data: {} }),
            }),
        );
        const body = (await res.json()) as { user?: unknown } | null;
        expect(body?.user, "the update names no user").toBeUndefined();
        const lines = res.headers.getSetCookie().filter((c) => c.startsWith(COOKIE));
        expect(lines.length, "the update clears the session cookie").toBeGreaterThan(0);
        expect(lines.every((l) => /=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(l))).toBe(true);
    });

    it("an unmarked session is served (control)", async () => {
        const { body } = await read(await cookieAt(Date.now()));
        expect(body?.user?.id).toBe("user-1");
    });

    it("a session marked by the 14884 hold (superseded) is not an ended one", async () => {
        valkey.store.set(supersededKey(SID), Date.now() + 120_000);
        const { body } = await read(await cookieAt(Date.now()));
        expect(body?.user?.id).toBe("user-1");
    });
});

describe("sign-out everywhere: another device's cookie (its sid not marked)", () => {
    const SID_D = "ses_DDDDDDDDDDDDDDDDDDDDDQ";

    it("ends through the validation: served for at most 60 s after its last check, then no user (a dead token)", async () => {
        backend.mockImplementation(status(401));
        valkey.store.set(endedKey(SID), Date.now() + MARK_MS);
        const t0 = Date.now();
        const cookie = await cookieAt(t0, {}, SID_D);
        vi.useFakeTimers({ now: t0 + 30_000, toFake: ["Date"] });
        const early = await read(cookie);
        expect(
            early.body?.user?.id,
            "inside 60 s: no backend check yet (the documented bound)",
        ).toBe("user-1");
        expect(backend).not.toHaveBeenCalled();
        vi.useFakeTimers({ now: t0 + 61_000, toFake: ["Date"] });
        const late = await read(cookie);
        expect(late.body?.user, "after the validation refused: no user").toBeUndefined();
        const dead = await writtenToken(late.sessionLines);
        expect({
            access: dead?.access_token,
            refresh: dead?.refresh_token,
            error: dead?.error,
        }).toEqual({
            access: undefined,
            refresh: undefined,
            error: "user_invalid",
        });
    });
});

describe("which refusals end the session answer", () => {
    // Inside the 5 min refresh lead: the read refreshes.
    const refreshing = () => cookieAt(Date.now(), { expires_at: Date.now() + 60 * 1000 });

    it("terminal: a refused refresh (401) names no user and keeps a dead token (not cleared)", async () => {
        backend.mockImplementation(status(401));
        const { body, sessionLines } = await read(await refreshing());
        expect(body?.user).toBeUndefined();
        expect(body?.error).toBe("refresh_failed");
        const dead = await writtenToken(sessionLines);
        expect(
            dead?.id,
            "the cookie stays (the 14882 switch confirm applies its handoff over it)",
        ).toBe("user-1");
        expect({ access: dead?.access_token, refresh: dead?.refresh_token }).toEqual({
            access: undefined,
            refresh: undefined,
        });
    });

    it("terminal: a refused validation (401) names no user and keeps a dead token (not cleared)", async () => {
        backend.mockImplementation(status(401));
        const { body, sessionLines } = await read(await cookieAt(Date.now() - 61_000));
        expect(body?.user).toBeUndefined();
        expect(body?.error).toBe("user_invalid");
        const dead = await writtenToken(sessionLines);
        expect(dead?.id).toBe("user-1");
        expect(dead?.access_token).toBeUndefined();
    });

    it.each([
        ["refresh_failed (refresh 401)", () => refreshing()],
        ["user_invalid (validate 401)", () => cookieAt(Date.now() - 61_000)],
    ] as const)(
        "after rule 3 (%s), the dead token is written, not a clear, and the same cookie names no user and calls no backend",
        async (_name, makeCookie) => {
            backend.mockImplementation(status(401));
            const first = await read(await makeCookie());
            expect(first.body?.user, "no user").toBeUndefined();
            const pair = first.sessionLines
                .map((l) => l.split(";")[0])
                .find((p) => p.startsWith(`${COOKIE}=`));
            expect(pair, "a session cookie line").toBeDefined();
            expect(pair!.length > COOKIE.length + 1, "a written token, NOT a clearing line").toBe(
                true,
            );
            expect(
                first.sessionLines.some((l) => /Max-Age=0/i.test(l)),
                "no clearing line",
            ).toBe(false);
            const dead = await decode({
                secret: SECRET,
                salt: COOKIE,
                token: pair!.slice(COOKIE.length + 1),
            });
            expect({
                id: dead?.id,
                access: dead?.access_token,
                refresh: dead?.refresh_token,
            }).toEqual({
                id: "user-1",
                access: undefined,
                refresh: undefined,
            });
            backend.mockClear();
            vi.useFakeTimers({ now: Date.now() + 10 * 60_000, toFake: ["Date"] });
            const again = await read(pair!);
            expect(again.body?.user, "still no user").toBeUndefined();
            expect(
                backend,
                "no refresh or validate call with the dead token",
            ).not.toHaveBeenCalled();
        },
    );

    it("a replay of the OLDER pre-refusal cookie still names no user (the backend refuses it again)", async () => {
        backend.mockImplementation(status(401));
        const older = await refreshing();
        await read(older);
        backend.mockClear();
        const replay = await read(older);
        expect(
            backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname),
        ).toEqual(["/api/v1/auth/refresh"]);
        expect(replay.body?.user).toBeUndefined();
        expect(replay.body?.error).toBe("refresh_failed");
    });

    it("transient: a 5xx refresh keeps the user", async () => {
        backend.mockImplementation(status(503));
        const { body, sessionLines } = await read(await refreshing());
        expect(body?.user?.id).toBe("user-1");
        expect(body?.error).toBe("refresh_unavailable");
        expect(
            sessionLines.some((l) => /=;|Max-Age=0/i.test(l)),
            "no clearing line",
        ).toBe(false);
    });

    it("transient: a network failure keeps the user", async () => {
        backend.mockImplementation(async () => {
            throw new TypeError("fetch failed");
        });
        const { body } = await read(await refreshing());
        expect(body?.user?.id).toBe("user-1");
    });

    it("transient: a rate-limited refresh (429) keeps the user", async () => {
        backend.mockImplementation(status(429));
        const { body, sessionLines } = await read(await refreshing());
        expect(body?.user?.id).toBe("user-1");
        expect(body?.error).toBe("refresh_rate_limited");
        expect(
            sessionLines.some((l) => /=;|Max-Age=0/i.test(l)),
            "no clearing line",
        ).toBe(false);
    });
});

describe("the sign-out mark outlives the longest validation wait (CHAOS-14948)", () => {
    // A copy of the cookie taken before the sign-out, while validation backs off after transient answers (503): the
    // mark must still be there at the next due check, or the copy is served until then.
    async function transientAt(t0: number, failuresBefore: number) {
        backend.mockImplementation(status(503));
        const cookie = await cookieAt(t0 - 61_000, { validation_failures: failuresBefore });
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        const first = await read(cookie);
        expect(first.body?.user?.id, "a transient validate answer keeps the user").toBe("user-1");
        expect(backend).toHaveBeenCalledTimes(1);
        return cookie;
    }
    async function signOutAt(at: number) {
        vi.setSystemTime(at);
        await markSessionEnded(SID);
        expect(valkey.store.has(endedKey(SID)), "the real writer marked the sid").toBe(true);
    }

    it("RED-1: a sign-out during the third transient wait: at the next due check the mark is there and the copy names no user", async () => {
        const random = vi.spyOn(Math, "random").mockReturnValue(0.999999);
        try {
            const t0 = Date.now();
            const copy = await transientAt(t0, 2);
            await signOutAt(t0 + 1_000);
            vi.setSystemTime(t0 + 241_000);
            const { body, sessionLines } = await read(copy);
            expect(body?.user, "the copy names no user (the mark is still there)").toBeUndefined();
            expect(sessionLines.some((l) => /=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(l))).toBe(
                true,
            );
        } finally {
            random.mockRestore();
        }
    });

    it("RED-2: the 15-minute tail (failures 9): at T0 + 901 s the mark is there and the copy names no user", async () => {
        const random = vi.spyOn(Math, "random").mockReturnValue(0.999999);
        try {
            const t0 = Date.now();
            const copy = await transientAt(t0, 8);
            await signOutAt(t0 + 1_000);
            vi.setSystemTime(t0 + 901_000);
            const { body } = await read(copy);
            expect(body?.user, "the copy names no user (the mark is still there)").toBeUndefined();
        } finally {
            random.mockRestore();
        }
    });

    it("CONTROL-1: right after the sign-out the copy names no user", async () => {
        const t0 = Date.now();
        const copy = await transientAt(t0, 2);
        await signOutAt(t0 + 1_000);
        vi.setSystemTime(t0 + 2_000);
        const { body } = await read(copy);
        expect(body?.user).toBeUndefined();
    });

    it("CONTROL-3: no sign-out: the backoff is unchanged, the third transient wait ends with a new validate call and the user", async () => {
        const random = vi.spyOn(Math, "random").mockReturnValue(0.999999);
        try {
            const t0 = Date.now();
            const copy = await transientAt(t0, 2);
            vi.setSystemTime(t0 + 239_000);
            expect((await read(copy)).body?.user?.id, "inside the wait: no validate call").toBe(
                "user-1",
            );
            expect(backend).toHaveBeenCalledTimes(1);
            vi.setSystemTime(t0 + 241_000);
            expect((await read(copy)).body?.user?.id).toBe("user-1");
            expect(backend, "the wait ended: a new validate call").toHaveBeenCalledTimes(2);
        } finally {
            random.mockRestore();
        }
    });

    // The copy's refresh token is what can still re-serve it after its access token dies: a transient refresh answer
    // (5xx, 429, a call failure) keeps the refresh token and names the user (auth.ts refresh step). The mark must last
    // the refresh token's idle life (REFRESH_IDLE_TTL_SECONDS, sessionTiming.ts).
    it("H1-RED-A: sustained transient validate answers past 960 s: the copy still names no user", async () => {
        const random = vi.spyOn(Math, "random").mockReturnValue(0.999999);
        try {
            const t0 = Date.now();
            const copy = await transientAt(t0, 0);
            await signOutAt(t0 + 1_000);
            backend.mockClear();
            vi.setSystemTime(t0 + 1_000 + 961_000);
            const { body } = await read(copy);
            expect(body?.user, "the copy names no user (the mark is still there)").toBeUndefined();
            expect(backend, "no backend call while marked").not.toHaveBeenCalled();
        } finally {
            random.mockRestore();
        }
    });

    it.each([
        ["503", () => status(503)],
        ["429", () => status(429)],
    ])(
        "H1-RED-B: the access token dead, refresh answering %s: the copy still names no user",
        async (_label, answer) => {
            const t0 = Date.now();
            const copy = await transientAt(t0, 0);
            await signOutAt(t0 + 1_000);
            backend.mockReset();
            backend.mockImplementation(answer());
            // Two hours on: the copy's access token (1 h) is dead, so its read would refresh.
            vi.setSystemTime(t0 + 2 * 60 * 60 * 1000);
            const { body } = await read(copy);
            expect(body?.user, "the copy names no user (the mark is still there)").toBeUndefined();
            expect(backend, "no refresh call while marked").not.toHaveBeenCalled();
        },
    );

    it("H1-CONTROL: 7 d + 61 s after the sign-out the mark is gone: the read reaches the backend, which refuses", async () => {
        const t0 = Date.now();
        const copy = await transientAt(t0, 0);
        await signOutAt(t0 + 1_000);
        backend.mockReset();
        backend.mockImplementation(status(401));
        vi.setSystemTime(t0 + 1_000 + (7 * 24 * 3600 + 61) * 1000);
        const { body } = await read(copy);
        expect(backend, "past the mark the read reaches the backend").toHaveBeenCalled();
        expect(body?.user).toBeUndefined();
    });

    it("PIN: the mark lives at least the refresh token's idle life plus 60 s", () => {
        expect(ENDED_TTL_SECONDS).toBeGreaterThanOrEqual(REFRESH_IDLE_TTL_SECONDS + 60);
    });

    it("PIN: the mark lives at least the validation backoff cap plus one validation interval", () => {
        expect(ENDED_TTL_SECONDS * 1000).toBeGreaterThanOrEqual(
            VALIDATION_BACKOFF_CAP_MS + VALIDATION_INTERVAL_MS,
        );
    });
});

describe("the 14884 hold path", () => {
    it("is byte-same: the holdReplacedSessionWrite text of #2140 with the CHAOS-14946 refused-read and serve-gate answer and the CHAOS-15079 generation check", () => {
        const source = readFileSync(path.resolve(__dirname, "../../../../../lib/auth.ts"), "utf8");
        const start = source.indexOf("function holdReplacedSessionWrite<");
        const end = source.indexOf("\n}\n", start) + 3;
        expect(start).toBeGreaterThan(0);
        expect(createHash("sha256").update(source.slice(start, end)).digest("hex")).toBe(
            "7b3c33daa3c0c8da6a2e9e70a12e04599f9042079b4e8b82c5b889656af548d7",
        );
    });
});
