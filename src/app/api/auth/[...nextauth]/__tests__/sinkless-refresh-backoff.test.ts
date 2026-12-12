/**
 * A session read that cannot write the session cookie (a server component's auth(), no request, no
 * response sink) must still keep the refresh back-off. The refresh arm writes the back-off on the token only, so the
 * next read carries the old cookie; the back-off is also kept per process, keyed by a hash of the refresh token.
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode, type JWT } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { processMemo } from "@/lib/processMemo";
import { ISSUER, discoveryResponse, inSeconds, keysResponse, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-15260-sinkless-refresh-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const ADMIN_SID = "ses_FFFFFFFFFFFFFFFFFFFFFQ";
const DELEGATED_SID = "ses_GGGGGGGGGGGGGGGGGGGGGQ";
const REFRESH_1 = "refresh-admin-1";
const REFRESH_2 = "refresh-admin-2";
const REFRESH_3 = "refresh-admin-3";
const REFRESH_4 = "refresh-admin-4";
const FIVE_MIN = 5 * 60 * 1000;

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

// A server component render: headers() and cookies() carry the request's cookie, and cookies().set writes nothing.
const rsc = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
    headers: async () => new Headers(rsc.cookie ? { cookie: rsc.cookie } : {}),
    cookies: async () => {
        const pairs = rsc.cookie
            ? rsc.cookie.split("; ").map((pair) => {
                  const at = pair.indexOf("=");
                  return { name: pair.slice(0, at), value: pair.slice(at + 1) };
              })
            : [];
        return {
            get: (name: string) => pairs.find((pair) => pair.name === name),
            getAll: () => pairs,
            has: (name: string) => pairs.some((pair) => pair.name === name),
            set: () => undefined,
        };
    },
}));

// The Valkey edge: an empty store, so no session carries a sign-out or supersede mark.
const valkey = vi.hoisted(() => ({ store: new Map<string, number>() }));
vi.mock("@/lib/redis", () => {
    const client = {
        status: "ready",
        async set(key: string, _value: string, _ex: string, seconds: number) {
            valkey.store.set(key, Date.now() + seconds * 1000);
            return "OK";
        },
        async exists(key: string) {
            return (valkey.store.get(key) ?? 0) > Date.now() ? 1 : 0;
        },
    };
    return { getRedis: async () => client };
});

// The Ops edge.
const backend = vi.fn();
type Route = (req: NextRequest) => Promise<Response>;
let GET: Route;
let POST: Route;
let auth: typeof import("@/lib/auth").auth;
let sealSessionHandoff: typeof import("@/lib/auth").sealSessionHandoff;
let resetValidationMemoForTests: () => void;
let resetImpersonationStatusForTests: () => void;
let setRefreshBackoffMemoLimitForTests: (limit: number) => void;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET, POST } = (await import("../route")) as unknown as { GET: Route; POST: Route });
    ({ auth, sealSessionHandoff } = await import("@/lib/auth"));
    ({ resetValidationMemoForTests } = await import("@/lib/authValidationMemo"));
    ({ resetImpersonationStatusForTests } = await import("@/lib/impersonationStatusMemo"));
    ({ setRefreshBackoffMemoLimitForTests } = await import("@/lib/authRefreshBackoffMemo"));
}, 120_000);

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

afterEach(() => {
    vi.useRealTimers();
});

beforeEach(() => {
    valkey.store.clear();
    backend.mockReset();
    resetValidationMemoForTests();
    resetImpersonationStatusForTests();
});

const json = (body: unknown, code: number) =>
    new Response(JSON.stringify(body), {
        status: code,
        headers: { "content-type": "application/json" },
    });

type Answer = 429 | 503 | "network" | 401 | "rotated";

/** A rotated pair for the presented credential: its successor is `<presented>-rotated`, the access token lives 60 min. */
function rotatedAnswer(presented: string): Response {
    const iat = inSeconds(0);
    const exp = iat + 3600;
    return json(
        {
            access_token: mint({ sid: ADMIN_SID, iat, exp }),
            refresh_token: `${presented}-rotated`,
            expires_in: 3600,
            session_access_token: mint({ aud: "auth-service", sid: ADMIN_SID, iat, exp }),
            user: {
                id: "admin-1",
                email: "admin@example.test",
                org_id: "org-1",
                role: "admin",
                is_superuser: true,
            },
        },
        200,
    );
}

/** The refresh answers as named; any other Ops call answers 503 (recorded, never a pass). */
function refreshAnswers(
    answer: Answer,
    retryAfter?: string | ((presented: string) => string | undefined),
) {
    backend.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === `${ISSUER}/.well-known/openid-configuration`) return discoveryResponse();
        if (url === `${ISSUER}/.well-known/jwks.json`) return keysResponse();
        if (new URL(url).pathname !== "/api/v1/auth/refresh") {
            return json({ detail: "unavailable" }, 503);
        }
        const { refresh_token: presented } = JSON.parse(String(init?.body)) as {
            refresh_token: string;
        };
        if (answer === "network") throw new TypeError("fetch failed");
        if (answer === 401) return json({ detail: "invalid refresh token" }, 401);
        if (answer === "rotated") return rotatedAnswer(presented);
        const res = json({ detail: "busy" }, answer);
        const after = typeof retryAfter === "function" ? retryAfter(presented) : retryAfter;
        if (after !== undefined) res.headers.set("Retry-After", after);
        return res;
    });
}

const refreshCalls = () =>
    backend.mock.calls
        .map((c) => new URL(String((c as unknown[])[0])).pathname)
        .filter((p) => p === "/api/v1/auth/refresh");

const ADMIN = { sub: "admin-1", id: "admin-1", org_id: "org-1", role: "admin", is_superuser: true };

/** The administrator access token has run out; the refresh token is held. */
function expiredAdmin(now: number, refresh: string): Record<string, unknown> {
    return {
        ...ADMIN,
        access_token: mint({ sid: ADMIN_SID, exp: inSeconds(-1) }),
        refresh_token: refresh,
        expires_at: now - 1_000,
        last_validated: now,
    };
}

/** The same, with an expired delegated token held: the impersonation step makes the refresh call. */
function expiredDelegated(now: number, refresh: string): Record<string, unknown> {
    return {
        ...expiredAdmin(now, refresh),
        imp_access_token: mint({
            sid: DELEGATED_SID,
            exp: inSeconds(-1),
            sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
        }),
        imp_expires_at: now - 1_000,
        impersonated_user_id: "target-1",
    };
}

async function cookieOf(token: Record<string, unknown>): Promise<string> {
    return `${COOKIE}=${await encode({ secret: SECRET, salt: COOKIE, token })}`;
}

/** A server component's read: no request and no response sink, so nothing it decides reaches the cookie. */
async function sinklessRead(cookie: string) {
    rsc.cookie = cookie;
    try {
        return await auth();
    } finally {
        rsc.cookie = "";
    }
}

/** GET /api/auth/session with the cookie: the session cookie it writes, decoded. */
async function routeRead(cookie: string): Promise<JWT | null> {
    const res = await GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }));
    const pair = res.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .find((p) => p.startsWith(`${COOKIE}=`) && p.length > COOKIE.length + 1);
    return pair
        ? await decode({ secret: SECRET, salt: COOKIE, token: pair.slice(COOKIE.length + 1) })
        : null;
}

/** Only Date is fake (the fetch and promise timers stay real): every clock read in the read is `at`. */
function freezeClockAt(at: number) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at);
}

/** A whole second, so the minted token times and the frozen clock agree. */
const frozenNow = () => Math.floor(Date.now() / 1000) * 1000;

/** Whether this process keeps a back-off for the refresh token (the memo key is its SHA-256, hex). */
const memoHas = (refresh: string) =>
    processMemo<unknown>("authRefreshBackoffMemo").has(
        createHash("sha256").update(refresh).digest("hex"),
    );

/** A sink-less read of an expired session with `refresh`, the clock frozen at `at`: one refresh call. */
async function sinklessBackoff(
    at: number,
    refresh: string,
    sessionOf: (now: number, refresh: string) => Record<string, unknown> = expiredAdmin,
): Promise<string> {
    freezeClockAt(at);
    const cookie = await cookieOf(sessionOf(at, refresh));
    backend.mockClear();
    expect(await sinklessRead(cookie), "control: the sink-less read serves no session").toBeNull();
    expect(refreshCalls(), "control: the sink-less read made one refresh call").toHaveLength(1);
    return cookie;
}

describe("a read with no response sink keeps the refresh back-off", () => {
    it.each([
        ["an administrator session", expiredAdmin],
        ["a delegated-expired session", expiredDelegated],
    ] as const)(
        "S1 %s: after a sink-less read got 429 Retry-After 120, a read of the same old cookie inside the window makes no refresh call",
        async (_name, sessionOf) => {
            const t = frozenNow();
            refreshAnswers(429, "120");
            const cookie = await sinklessBackoff(t, REFRESH_1, sessionOf);

            backend.mockClear();
            vi.setSystemTime(t + 1_000);
            const written = await routeRead(cookie);
            expect(refreshCalls(), "S1 no refresh call inside the back-off window").toHaveLength(0);
            expect(
                {
                    refresh: written?.refresh_token,
                    access: written?.access_token,
                    service: written?.session_access_token,
                    error: written?.error,
                    failures: written?.refresh_failures,
                    expiresAt: written?.expires_at,
                },
                "S1 the kept outcome: no bearer, the same deadline and failure count",
            ).toEqual({
                refresh: REFRESH_1,
                access: undefined,
                service: undefined,
                error: "refresh_rate_limited",
                failures: 1,
                expiresAt: t + FIVE_MIN + 120_000,
            });
        },
    );

    it.each([503, "network"] as const)(
        "S2 refresh %s: a read of the same old cookie inside the window makes no refresh call",
        async (answer) => {
            const t = frozenNow();
            refreshAnswers(answer);
            const cookie = await sinklessBackoff(t, REFRESH_1);

            backend.mockClear();
            vi.setSystemTime(t + 1_000);
            const written = await routeRead(cookie);
            expect(refreshCalls(), "S2 no refresh call inside the back-off window").toHaveLength(0);
            expect({
                refresh: written?.refresh_token,
                access: written?.access_token,
                error: written?.error,
                failures: written?.refresh_failures,
            }).toEqual({
                refresh: REFRESH_1,
                access: undefined,
                error: "refresh_unavailable",
                failures: 1,
            });
            expect(written?.expires_at).toBeGreaterThanOrEqual(t + FIVE_MIN + 5_000);
            expect(written?.expires_at).toBeLessThanOrEqual(t + FIVE_MIN + 60_000);
        },
    );

    it("S3 control: after the window one refresh call is made; a rotated answer drops the entry; a later expiry refreshes again", async () => {
        const t = frozenNow();
        refreshAnswers(429, "120");
        const cookie = await sinklessBackoff(t, REFRESH_1);

        backend.mockClear();
        refreshAnswers("rotated");
        // The retry time of the kept outcome: expires_at - 5 min (no access token: the full skew).
        vi.setSystemTime(t + 120_000 + 1);
        const rotated = await routeRead(cookie);
        expect(refreshCalls(), "S3 the read after the window refreshes").toHaveLength(1);
        expect({ refresh: rotated?.refresh_token, error: rotated?.error }).toEqual({
            refresh: `${REFRESH_1}-rotated`,
            error: undefined,
        });
        expect(memoHas(REFRESH_1), "S3 the rotated answer drops the spent token's entry").toBe(
            false,
        );

        backend.mockClear();
        vi.setSystemTime((rotated?.expires_at as number) - FIVE_MIN + 1);
        await routeRead(await cookieOf(rotated as Record<string, unknown>));
        expect(refreshCalls(), "S3 the next expiry refreshes again").toHaveLength(1);
    });

    it("S4 control: a terminal 401 after the window drops the entry", async () => {
        const t = frozenNow();
        refreshAnswers(429, "120");
        const cookie = await sinklessBackoff(t, REFRESH_1);

        backend.mockClear();
        refreshAnswers(401);
        vi.setSystemTime(t + 120_000 + 1);
        const ended = await routeRead(cookie);
        expect(refreshCalls(), "S4 the read after the window refreshes").toHaveLength(1);
        expect({ refresh: ended?.refresh_token, error: ended?.error }).toEqual({
            refresh: undefined,
            error: "refresh_failed",
        });
        expect(memoHas(REFRESH_1), "S4 the terminal answer drops the spent token's entry").toBe(
            false,
        );
    });

    it("S4 control: a terminal 401 to a sink-less read is not kept: the next reads call Ops", async () => {
        const t = frozenNow();
        refreshAnswers(401);
        const cookie = await sinklessBackoff(t, REFRESH_2);
        expect(memoHas(REFRESH_2), "S4 no entry for a terminal answer").toBe(false);

        backend.mockClear();
        vi.setSystemTime(t + 1_000);
        await routeRead(cookie);
        expect(refreshCalls(), "S4 the same old cookie calls Ops").toHaveLength(1);

        backend.mockClear();
        await routeRead(await cookieOf(expiredAdmin(t, REFRESH_3)));
        expect(refreshCalls(), "S4 a new refresh token calls Ops").toHaveLength(1);
    });

    it("S5 control: another refresh token is not blocked by the first one's entry", async () => {
        const t = frozenNow();
        refreshAnswers(429, "120");
        await sinklessBackoff(t, REFRESH_1);

        backend.mockClear();
        vi.setSystemTime(t + 1_000);
        await routeRead(await cookieOf(expiredAdmin(t, REFRESH_2)));
        expect(refreshCalls(), "S5 a different refresh token calls Ops").toHaveLength(1);
    });

    it("EXPIRY: past the kept deadline the next read of the old cookie calls Ops", async () => {
        const t = frozenNow();
        refreshAnswers(429, "120");
        const cookie = await sinklessBackoff(t, REFRESH_1);

        backend.mockClear();
        vi.setSystemTime(t + 1_000);
        await routeRead(cookie);
        expect(refreshCalls(), "control: inside the window no call").toHaveLength(0);

        backend.mockClear();
        refreshAnswers("rotated");
        vi.setSystemTime(t + FIVE_MIN + 120_000 + 1);
        await routeRead(cookie);
        expect(refreshCalls(), "EXPIRY the read past the deadline calls Ops").toHaveLength(1);
        expect(memoHas(REFRESH_1), "EXPIRY the entry is gone").toBe(false);
    });
});

describe("the refresh back-off memo is bounded", () => {
    /** Route reads of each cookie in turn, at the current clock: the refresh calls each made. */
    async function callsPerRead(cookies: Record<string, string>) {
        const calls: Record<string, number> = {};
        for (const [name, cookie] of Object.entries(cookies)) {
            backend.mockClear();
            await routeRead(cookie);
            calls[name] = refreshCalls().length;
        }
        return calls;
    }

    it("BOUND at the cap, a new entry evicts the oldest insertion: its token calls Ops, the others do not", async () => {
        setRefreshBackoffMemoLimitForTests(3);
        const t = frozenNow();
        refreshAnswers(429, "600");
        const cookies: Record<string, string> = {};
        for (const refresh of [REFRESH_1, REFRESH_2, REFRESH_3, REFRESH_4]) {
            cookies[refresh] = await sinklessBackoff(t, refresh);
        }

        vi.setSystemTime(t + 1_000);
        // The kept tokens first: a read that calls Ops writes an entry and would evict another.
        expect(
            await callsPerRead({
                [REFRESH_2]: cookies[REFRESH_2],
                [REFRESH_3]: cookies[REFRESH_3],
                [REFRESH_4]: cookies[REFRESH_4],
                [REFRESH_1]: cookies[REFRESH_1],
            }),
        ).toEqual({ [REFRESH_2]: 0, [REFRESH_3]: 0, [REFRESH_4]: 0, [REFRESH_1]: 1 });
    });

    it("BOUND at the cap, an expired entry is dropped before a live one is evicted", async () => {
        setRefreshBackoffMemoLimitForTests(3);
        const t = frozenNow();
        // REFRESH_2 waits the 5 s floor (deadline t + 5 min + 5 s); the others wait 600 s.
        refreshAnswers(429, (presented) => (presented === REFRESH_2 ? "1" : "600"));
        const cookies: Record<string, string> = {};
        for (const refresh of [REFRESH_1, REFRESH_2, REFRESH_3]) {
            cookies[refresh] = await sinklessBackoff(t, refresh);
        }
        const pastShort = t + FIVE_MIN + 5_000 + 1;
        cookies[REFRESH_4] = await sinklessBackoff(pastShort, REFRESH_4);

        expect(
            await callsPerRead({
                [REFRESH_1]: cookies[REFRESH_1],
                [REFRESH_3]: cookies[REFRESH_3],
                [REFRESH_4]: cookies[REFRESH_4],
            }),
            "BOUND the oldest live entry (REFRESH_1) is kept",
        ).toEqual({ [REFRESH_1]: 0, [REFRESH_3]: 0, [REFRESH_4]: 0 });
    });
});

describe("the refresh back-off is kept for the credential the refresh presented", () => {
    /** POST /api/auth/session (an update) that applies a sealed handoff: the session cookie it writes, decoded. */
    async function updateRead(cookie: string, sessionHandoff: string): Promise<JWT | null> {
        const csrfRes = await GET(
            new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie } }),
        );
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const csrfCookie = csrfRes.headers
            .getSetCookie()
            .map((line) => line.split(";")[0])
            .find((pair) => pair.startsWith("authjs.csrf-token="));
        const res = await POST(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                method: "POST",
                headers: { cookie: `${cookie}; ${csrfCookie}`, "content-type": "application/json" },
                body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
            }),
        );
        const pair = res.headers
            .getSetCookie()
            .map((line) => line.split(";")[0])
            .find((p) => p.startsWith(`${COOKIE}=`) && p.length > COOKIE.length + 1);
        return pair
            ? await decode({ secret: SECRET, salt: COOKIE, token: pair.slice(COOKIE.length + 1) })
            : null;
    }

    it("a pair handoff installed after the step's refresh answered 503: the presented token holds the entry, the new pair's token none", async () => {
        const t = frozenNow();
        freezeClockAt(t);
        refreshAnswers(503);
        const refreshOnly = backend.getMockImplementation()!;
        backend.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
            new URL(String(input)).pathname.endsWith("/impersonate/stop")
                ? json({ status: "stopped" }, 200)
                : refreshOnly(input, init),
        );
        const nowS = t / 1000;
        // The delegated token has run out; the administrator access token is live but inside its 5 min skew, so the
        // impersonation step refreshes it, then stops the delegation with it.
        const cookie = await cookieOf({
            ...ADMIN,
            access_token: mint({ sid: ADMIN_SID, iat: nowS - 3000, exp: nowS + 60 }),
            refresh_token: REFRESH_1,
            expires_at: t + 60_000,
            last_validated: t,
            imp_access_token: mint({
                sid: DELEGATED_SID,
                exp: inSeconds(-1),
                sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
            }),
            imp_expires_at: t - 1_000,
            impersonated_user_id: "target-1",
        });
        const handoff = await sealSessionHandoff(
            "activeOrg",
            {
                access_token: "access-pair-2",
                refresh_token: REFRESH_2,
                expires_in: 3600,
                user: { org_id: "org-2", role: "admin" },
            },
            "admin-1",
        );

        backend.mockClear();
        const written = await updateRead(cookie, handoff);
        expect(refreshCalls(), "control: the step refreshed once (503)").toHaveLength(1);
        expect(
            { refresh: written?.refresh_token, error: written?.error },
            "control: the pair was installed after the step's refresh",
        ).toEqual({ refresh: REFRESH_2, error: "refresh_unavailable" });
        expect(
            { presented: memoHas(REFRESH_1), installed: memoHas(REFRESH_2) },
            "the entry is keyed on the token the refresh presented",
        ).toEqual({ presented: true, installed: false });
    });
});
