/**
 * CHAOS-14962: the delegated-expired cleanup of the impersonation step (S4 case (c) of CHAOS-12913). When the delegated
 * token and the administrator access token have both run out, the step refreshes the administrator pair first. A
 * transient refresh answer (429, 5xx, a call failure) keeps the refresh token, serves no bearer and retries after the
 * back-off (the never-drop-on-transient rule of CHAOS-14946); a terminal refusal (401) still signs out.
 * Ported from the Astra round web-2156 r3 cell R3-3.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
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
function refreshAnswers(answer: Answer) {
    backend.mockImplementation(async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname;
        if (path !== "/api/v1/auth/refresh") return json({ detail: "unavailable" }, 503);
        if (answer === "network") throw new TypeError("fetch failed");
        if (answer === 401) return json({ detail: "invalid refresh token" }, 401);
        return json({ detail: "busy" }, answer);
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

            // After the back-off the next read refreshes again (the retry).
            backend.mockClear();
            const retry = await sessionRead(
                await cookieOf({ ...written, expires_at: Date.now() - 1_000 }),
            );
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
