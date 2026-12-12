/**
 * CHAOS-14962: the delegated-expired cleanup of the impersonation step (S4 case (c) of CHAOS-12913). When the delegated
 * token and the administrator access token have both run out, the step refreshes the administrator pair first. A
 * transient refresh answer (429, 5xx, a call failure) keeps the refresh token, serves no bearer and retries after the
 * back-off (the never-drop-on-transient rule of CHAOS-14946); a terminal refusal (401) still signs out.
 * Ported from the Astra round web-2156 r3 cell R3-3.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextAuthConfig } from "next-auth";
import { decode, encode, type JWT } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { ISSUER, inSeconds, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-14962-delegated-expired-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const ADMIN_SID = "ses_FFFFFFFFFFFFFFFFFFFFFQ";
const DELEGATED_SID = "ses_GGGGGGGGGGGGGGGGGGGGGQ";
const ADMIN_REFRESH = "refresh-admin-1";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

vi.mock("next/headers", () => ({
    headers: async () => new Headers(),
    cookies: async () => ({
        get: () => undefined,
        getAll: () => [],
        has: () => false,
        set: () => undefined,
    }),
}));

// The real Auth.js, passed through: only the config auth.ts hands it is kept, so the raw session callback
// can be called with no auth() filter in front of it.
const captured = vi.hoisted(() => ({ config: undefined as NextAuthConfig | undefined }));
vi.mock("next-auth", async (importOriginal) => {
    const real = await importOriginal<typeof import("next-auth")>();
    return {
        ...real,
        default: (config: NextAuthConfig) => {
            captured.config = config;
            return real.default(config);
        },
    };
});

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
let auth: typeof import("@/lib/auth").auth;
let resetValidationMemoForTests: () => void;
let resetImpersonationStatusForTests: () => void;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET } = (await import("../route")) as unknown as { GET: Route });
    ({ auth } = await import("@/lib/auth"));
    ({ resetValidationMemoForTests } = await import("@/lib/authValidationMemo"));
    ({ resetImpersonationStatusForTests } = await import("@/lib/impersonationStatusMemo"));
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

type Answer = 429 | 503 | "network" | 401;

/** The refresh answers as named; any other Ops call answers 503 (recorded, never a pass). */
function refreshAnswers(answer: Answer, retryAfter?: string) {
    backend.mockImplementation(async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname;
        if (path !== "/api/v1/auth/refresh") return json({ detail: "unavailable" }, 503);
        if (answer === "network") throw new TypeError("fetch failed");
        if (answer === 401) return json({ detail: "invalid refresh token" }, 401);
        const res = json({ detail: "busy" }, answer);
        if (retryAfter !== undefined) res.headers.set("Retry-After", retryAfter);
        return res;
    });
}

const pathsCalled = () =>
    backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname);
const refreshCalls = () => pathsCalled().filter((p) => p === "/api/v1/auth/refresh");

const ADMIN = { sub: "admin-1", id: "admin-1", org_id: "org-1", role: "admin", is_superuser: true };

async function cookieOf(token: Record<string, unknown>): Promise<string> {
    return `${COOKIE}=${await encode({ secret: SECRET, salt: COOKIE, token })}`;
}

/** The session cookie pair a response writes (undefined for none or a clearing line). */
function writtenPair(res: Response): string | undefined {
    return res.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .find((pair) => pair.startsWith(`${COOKIE}=`) && pair.length > COOKIE.length + 1);
}

const decodePair = async (pair: string | undefined) =>
    pair
        ? await decode({ secret: SECRET, salt: COOKIE, token: pair.slice(COOKIE.length + 1) })
        : null;

/** Which bearer a server-side session read serves: named, never printed. */
function bearerOf(session: { access_token?: string } | null, delegated: string): string {
    if (!session?.access_token) return "no bearer";
    return session.access_token === delegated ? "the delegated bearer" : "another bearer";
}

/** Both the delegated token and the administrator access token have run out; the refresh token is held. */
function bothExpired(now: number, delegated: string): Record<string, unknown> {
    return {
        ...ADMIN,
        access_token: mint({ sid: ADMIN_SID, exp: inSeconds(-1) }),
        refresh_token: ADMIN_REFRESH,
        expires_at: now - 1_000,
        last_validated: now,
        imp_access_token: delegated,
        imp_expires_at: now - 1_000,
        impersonated_user_id: "target-1",
    };
}

const sessionRead = (cookie: string) =>
    GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }));
const serverRead = (cookie: string) =>
    auth({
        request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie } }),
    } as never) as Promise<{
        access_token?: string;
    } | null>;

describe("CHAOS-14962 delegated-expired cleanup: a transient refresh error keeps the administrator session", () => {
    it.each([
        [429, "refresh_rate_limited"],
        [503, "refresh_unavailable"],
        ["network", "refresh_unavailable"],
    ] as const)(
        "R3-3 refresh %s: the refresh token is kept, no bearer is served, the next read retries",
        async (answer, transientError) => {
            refreshAnswers(answer);
            const now = Date.now();
            const delegated = mint({
                sid: DELEGATED_SID,
                exp: inSeconds(-1),
                sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
            });
            const res = await sessionRead(await cookieOf(bothExpired(now, delegated)));
            const pair = writtenPair(res);
            const written = await decodePair(pair);
            expect(refreshCalls(), `control: the cleanup refresh answered ${answer}`).toHaveLength(
                1,
            );
            expect(
                { refresh: written?.refresh_token, error: written?.error },
                `R3-3 a transient refresh (${answer}) keeps the administrator session (refresh token kept, no refresh_failed)`,
            ).toEqual({ refresh: ADMIN_REFRESH, error: transientError });
            expect(
                written?.access_token,
                "no expired administrator access token is kept",
            ).toBeUndefined();

            // Inside the back-off: no bearer is served, delegated or administrator.
            backend.mockClear();
            expect(
                bearerOf(await serverRead(pair!), delegated),
                "R3-3 the back-off read serves no bearer",
            ).toBe("no bearer");
            expect(refreshCalls(), "R3-3 no refresh inside the back-off").toHaveLength(0);

            // After the back-off the next read refreshes again (the retry). The clock moves past the retry time
            // (expires_at - 5 min) and the written cookie is replayed: this process keeps the back-off too (CHAOS-15260).
            backend.mockClear();
            freezeClockAt((written?.expires_at as number) - FIVE_MIN + 1);
            const retry = await sessionRead(pair!);
            const retried = await decodePair(writtenPair(retry));
            expect(
                refreshCalls(),
                "R3-3 the read after the back-off retries the refresh",
            ).toHaveLength(1);
            expect(
                retried?.refresh_token,
                "R3-3 a second transient answer still keeps the refresh token",
            ).toBe(ADMIN_REFRESH);
        },
    );

    it("control: a terminal refresh refusal (401) in the cleanup still signs out", async () => {
        refreshAnswers(401);
        const now = Date.now();
        const delegated = mint({
            sid: DELEGATED_SID,
            exp: inSeconds(-1),
            sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
        });
        const res = await sessionRead(await cookieOf(bothExpired(now, delegated)));
        const written = await decodePair(writtenPair(res));
        expect(refreshCalls(), "control: the cleanup refresh answered 401").toHaveLength(1);
        expect({
            refresh: written?.refresh_token,
            access: written?.access_token,
            delegated: written?.imp_access_token,
            error: written?.error,
        }).toEqual({
            refresh: undefined,
            access: undefined,
            delegated: undefined,
            error: "refresh_failed",
        });
    });
});

const FIVE_MIN = 5 * 60 * 1000;

/** Only Date is fake (the fetch and promise timers stay real): every clock read in the read is `at`. */
function freezeClockAt(at: number) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at);
}

/** The first read with the clock frozen at `at`: the cookie it writes, decoded. */
async function backoffRead(answer: Answer, retryAfter: string | undefined, at: number) {
    refreshAnswers(answer, retryAfter);
    freezeClockAt(at);
    const delegated = mint({
        sid: DELEGATED_SID,
        exp: inSeconds(-1),
        sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
    });
    const res = await sessionRead(await cookieOf(bothExpired(at, delegated)));
    expect(refreshCalls(), `control: the cleanup refresh answered ${answer}`).toHaveLength(1);
    const written = await decodePair(writtenPair(res));
    expect(written, "control: the read wrote a session cookie").not.toBeNull();
    return written as JWT;
}

/** A whole second, so the minted token times and the frozen clock agree. */
const frozenNow = () => Math.floor(Date.now() / 1000) * 1000;

describe("delegated-expired cleanup: the written back-off deadline", () => {
    it("D1 refresh 429 with Retry-After 120: expires_at is receivedAt + 5 min + 120 s exactly", async () => {
        const receivedAt = frozenNow();
        const written = await backoffRead(429, "120", receivedAt);
        expect(written.error).toBe("refresh_rate_limited");
        expect(written.refresh_failures).toBe(1);
        expect(written.expires_at, "D1 the deadline is the answer's Retry-After").toBe(
            receivedAt + FIVE_MIN + 120_000,
        );
    });

    it.each([
        [429, "refresh_rate_limited", 0, 5_000],
        [429, "refresh_rate_limited", 1, 60_000],
        [503, "refresh_unavailable", 0, 5_000],
        [503, "refresh_unavailable", 1, 60_000],
        ["network", "refresh_unavailable", 0, 5_000],
        ["network", "refresh_unavailable", 1, 60_000],
    ] as const)(
        "D1 refresh %s (%s) with no Retry-After, jitter draw %s: expires_at is now + 5 min + %s ms (failures 1)",
        async (answer, transientError, draw, wait) => {
            const now = frozenNow();
            // The jitter draw is pinned: 0 gives the 5 s floor, 1 gives the 60 s first step.
            const random = vi.spyOn(Math, "random").mockReturnValue(draw);
            try {
                const written = await backoffRead(answer, undefined, now);
                expect(written.error).toBe(transientError);
                expect(written.refresh_failures).toBe(1);
                expect(written.expires_at, "D1 the jittered deadline").toBe(now + FIVE_MIN + wait);
            } finally {
                random.mockRestore();
            }
        },
    );
});

describe("delegated-expired cleanup: the raw session callback output inside the back-off", () => {
    it.each([
        [429, "refresh_rate_limited"],
        [503, "refresh_unavailable"],
        ["network", "refresh_unavailable"],
    ] as const)(
        "D3 refresh %s: the session callback serves no bearer and names the transient error",
        async (answer, transientError) => {
            const now = frozenNow();
            const written = await backoffRead(answer, undefined, now);
            const insideBackoff = now + 1_000;
            expect(
                insideBackoff,
                "control: the session read is before the retry time (expires_at - 5 min)",
            ).toBeLessThan((written.expires_at as number) - FIVE_MIN);
            vi.setSystemTime(insideBackoff);

            const sessionCallback = captured.config?.callbacks?.session as unknown as (params: {
                session: { user: Record<string, unknown>; expires: string };
                token: JWT;
            }) => Promise<Record<string, unknown>>;
            expect(sessionCallback, "control: the Auth.js config was captured").toBeTypeOf(
                "function",
            );
            // The arguments Auth.js passes on a JWT-strategy read (@auth/core lib/actions/session.js).
            const served = await sessionCallback({
                session: {
                    user: { name: written.name, email: written.email, image: written.picture },
                    expires: new Date(insideBackoff + 30 * 24 * 60 * 60 * 1000).toISOString(),
                },
                token: written,
            });
            expect(
                {
                    access_token: served.access_token,
                    session_access_token: served.session_access_token,
                    admin_access_token: served.admin_access_token,
                    error: served.error,
                },
                "D3 the raw session output serves no bearer (delegated, service or administrator)",
            ).toEqual({
                access_token: undefined,
                session_access_token: undefined,
                admin_access_token: undefined,
                error: transientError,
            });
        },
    );
});

describe("delegated-expired cleanup: the unchanged written cookie retries at expires_at - 5 min", () => {
    it.each([
        [429, "120"],
        [503, undefined],
        ["network", undefined],
    ] as const)(
        "D2 refresh %s: the same written cookie makes no call 1 ms before the retry time and one call 1 ms after it",
        async (answer, retryAfter) => {
            const now = frozenNow();
            refreshAnswers(answer, retryAfter);
            freezeClockAt(now);
            const delegated = mint({
                sid: DELEGATED_SID,
                exp: inSeconds(-1),
                sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
            });
            const pair = writtenPair(
                await sessionRead(await cookieOf(bothExpired(now, delegated))),
            );
            expect(refreshCalls(), `control: the cleanup refresh answered ${answer}`).toHaveLength(
                1,
            );
            const written = await decodePair(pair);
            // No access token: the refresh skew is the full 5 min (refreshSkew.ts).
            const retryAt = (written?.expires_at as number) - FIVE_MIN;

            backend.mockClear();
            vi.setSystemTime(retryAt - 1);
            await sessionRead(pair!);
            expect(refreshCalls(), "D2 no refresh call 1 ms before the retry time").toHaveLength(0);

            backend.mockClear();
            vi.setSystemTime(retryAt + 1);
            await sessionRead(pair!);
            expect(refreshCalls(), "D2 one refresh call 1 ms after the retry time").toHaveLength(1);
        },
    );
});

describe("a transient refresh error with a live delegated token: the raw session callback output", () => {
    it.each(["refresh_rate_limited", "refresh_unavailable"] as const)(
        "D3-live %s: the session callback serves no bearer even while the delegated and administrator tokens are live",
        async (transientError) => {
            const now = Date.now();
            const token = {
                ...ADMIN,
                name: "Admin",
                email: "admin@example.test",
                access_token: mint({ sid: ADMIN_SID, exp: inSeconds(3000) }),
                refresh_token: ADMIN_REFRESH,
                expires_at: now + 3_000_000,
                last_validated: now,
                imp_access_token: mint({
                    sid: DELEGATED_SID,
                    exp: inSeconds(3000),
                    sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
                }),
                imp_expires_at: now + 3_000_000,
                impersonated_user_id: "target-1",
                error: transientError,
            } as JWT;

            const sessionCallback = captured.config?.callbacks?.session as unknown as (params: {
                session: { user: Record<string, unknown>; expires: string };
                token: JWT;
            }) => Promise<Record<string, unknown>>;
            expect(sessionCallback, "control: the Auth.js config was captured").toBeTypeOf(
                "function",
            );
            const served = await sessionCallback({
                session: {
                    user: { name: token.name, email: token.email },
                    expires: new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString(),
                },
                token,
            });
            expect(
                { impersonating: (served.user as { is_impersonating?: boolean }).is_impersonating },
                "control: the served session is the impersonated view",
            ).toEqual({ impersonating: true });
            expect(
                {
                    access_token: served.access_token,
                    session_access_token: served.session_access_token,
                    admin_access_token: served.admin_access_token,
                    error: served.error,
                },
                "D3-live the error alone keeps every bearer out of the session",
            ).toEqual({
                access_token: undefined,
                session_access_token: undefined,
                admin_access_token: undefined,
                error: transientError,
            });
        },
    );
});
