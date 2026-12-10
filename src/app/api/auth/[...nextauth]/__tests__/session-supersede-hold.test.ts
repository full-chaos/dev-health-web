/**
 * CHAOS-14884: a session read that carries the id of a session replaced less than 120 s ago (an org
 * switch, a password change, onboarding) writes no session cookie, whatever its refresh or validation
 * outcome, so a read in flight on a raw channel cannot clear or roll back the new session. The record is
 * a Valkey key of the sha256 of the session id, written by the replacing route; without Valkey nothing
 * is held (the behaviour before), with one warning.
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { ACTOR, ISSUER, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-14884-hold-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const SID_O = "ses_OOOOOOOOOOOOOOOOOOOOOQ";
const SID_B = "ses_BBBBBBBBBBBBBBBBBBBBBQ";
const SID_C = "ses_CCCCCCCCCCCCCCCCCCCCCQ";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

// An in-memory Valkey with expiry on the (fakeable) clock, and the three ways it can fail.
const valkey = vi.hoisted(() => ({
    mode: "ok" as "ok" | "none" | "throw" | "hang",
    store: new Map<string, number>(),
    checks: 0,
}));
vi.mock("@/lib/redis", () => {
    const client = {
        status: "ready",
        async set(key: string, _value: string, ex: string, seconds: number) {
            if (valkey.mode === "throw") throw new Error("valkey down");
            if (valkey.mode === "hang") return new Promise(() => undefined);
            expect(ex).toBe("EX");
            valkey.store.set(key, Date.now() + seconds * 1000);
            return "OK";
        },
        async exists(key: string) {
            if (key.startsWith("web:session-superseded:")) valkey.checks += 1;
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
let seal: typeof import("@/lib/auth").sealSessionHandoff;
let auth: typeof import("@/lib/auth").auth;
let resetValidationMemoForTests: () => void;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET, POST } = (await import("../route")) as unknown as { GET: Route; POST: Route });
    ({ sealSessionHandoff: seal, auth } = await import("@/lib/auth"));
    ({ resetValidationMemoForTests } = await import("@/lib/authValidationMemo"));
}, 120_000);

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    valkey.mode = "ok";
    valkey.store.clear();
    valkey.checks = 0;
    backend.mockReset();
    // CHAOS-14956: a refused access token stays in the process memo until its exp; tokens minted in one second are equal.
    resetValidationMemoForTests();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** The record the replacing routes write: the sha256 of the session id, never the id. */
const markedKey = (sid: string) =>
    `web:session-superseded:${createHash("sha256").update(sid).digest("hex")}`;
const markReplaced = (sid: string) => valkey.store.set(markedKey(sid), Date.now() + 120_000);

type Arm = "plain" | "refresh" | "validation";

async function sessionCookie(sid: string, org: string, arm: Arm): Promise<string> {
    const now = Date.now();
    const value = await encode({
        secret: SECRET,
        salt: COOKIE,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: org,
            role: "member",
            is_superuser: false,
            sid,
            // The hold keys on the sid claim of the access token the read carries.
            access_token: mint({ sid, exp: inSeconds(1800) }),
            refresh_token: `refresh-${org}`,
            expires_at: arm === "refresh" ? now + 60 * 1000 : now + 60 * 60 * 1000,
            last_validated: arm === "validation" ? now - 120 * 1000 : now,
        },
    });
    return `${COOKIE}=${value}`;
}

const refused = () =>
    new Response(JSON.stringify({ detail: "session revoked" }), {
        status: 401,
        headers: { "content-type": "application/json" },
    });

function sessionCookieOf(res: Response): string | undefined {
    return res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith(`${COOKIE}=`));
}

async function pairOf(cookie: string) {
    const token = await decode({
        secret: SECRET,
        salt: COOKIE,
        token: cookie.slice(COOKIE.length + 1),
    });
    return { org: token?.org_id, access: token?.access_token, sid: token?.sid };
}

async function applyUpdate(cookie: string, sessionHandoff: string): Promise<string> {
    const csrfRes = await GET(new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie } }));
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfCookie = csrfRes.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith("authjs.csrf-token="));
    const res = await POST(
        new NextRequest(`${ORIGIN}/api/auth/session`, {
            method: "POST",
            headers: { cookie: `${cookie}; ${csrfCookie}`, "content-type": "application/json" },
            body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
        }),
    );
    expect(res.status).toBe(200);
    const jar = sessionCookieOf(res);
    expect(jar, "the update wrote a session cookie").toBeDefined();
    return jar!;
}

const backendPaths = () =>
    backend.mock.calls.map((call) => new URL(String((call as unknown[])[0])).pathname);
const holdWarnings = () =>
    warnCalls.filter(([fields]) => (fields as { module?: string })?.module === "session-supersede");

describe("a raw session read in flight over the org switch update (sid O replaced)", () => {
    it.each([
        ["plain", []],
        ["refresh", ["/api/v1/auth/refresh"]],
        ["validation", ["/api/v1/auth/validate"]],
    ] as const)("%s read: the cookie ends on org B", async (arm, calls) => {
        backend.mockImplementation(async () => refused());
        const jarO = await sessionCookie(SID_O, "org-O", arm);
        // The switch-org route marks O before it answers the browser.
        markReplaced(SID_O);
        const readInFlight = GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie: jarO } }),
        );
        const handoff = await seal(
            "activeOrg",
            {
                access_token: "access-B",
                refresh_token: "refresh-B",
                expires_in: 3600,
                sid: SID_B,
                user: { org_id: "org-B", role: "member" },
            },
            "user-1",
        );
        let jar = await applyUpdate(jarO, handoff);
        const read = await readInFlight;
        jar = sessionCookieOf(read) ?? jar;
        expect(backendPaths(), "the backend calls of the read in flight").toEqual(calls);
        expect(await pairOf(jar)).toEqual({ org: "org-B", access: "access-B", sid: SID_B });
    });
});

describe("the new session after a handoff that keeps the old sid in the cookie (onboard, a legacy activeOrg pair)", () => {
    const SID_N = "ses_NNNNNNNNNNNNNNNNNNNNNQ";
    const rotatedAnswer = (refreshToken: string) => () =>
        new Response(
            JSON.stringify({
                // A 60 min pair 200 s from its exp: inside the 5 min lead, so the next read refreshes again and must
                // send this rotation's refresh token (the skew is half the token's lifetime capped at 5 min, CHAOS-14908).
                access_token: mint({
                    sid: SID_N,
                    iat: inSeconds(200 - 3600),
                    exp: inSeconds(200),
                    act: ACTOR,
                }),
                refresh_token: refreshToken,
                expires_in: 60,
            }),
            { status: 200, headers: { "content-type": "application/json" } },
        );

    it.each([
        [
            "onboardComplete",
            (access: string) => ({
                access_token: access,
                refresh_token: "refresh-N1",
                org_id: "org-N",
                role: "owner",
                expires_in: 360,
            }),
        ],
        [
            "activeOrg",
            (access: string) => ({
                access_token: access,
                refresh_token: "refresh-N1",
                expires_in: 360,
                user: { org_id: "org-N", role: "member" },
            }),
        ],
    ] as const)(
        "%s: the new pair's refresh inside 120 s is written, and the next read sends the rotated refresh token",
        async (kind, pairOfAccess) => {
            // The route marked the old session O; the handoff pair belongs to the new session N and
            // carries no sid field, so the cookie keeps token.sid O.
            markReplaced(SID_O);
            const jarO = await sessionCookie(SID_O, "org-O", "plain");
            const handoff = await seal(
                kind as "activeOrg",
                // A 60 min pair whose exp matches the answer's expires_in (360 s): the refresh skew is half the token's
                // lifetime capped at 5 min (CHAOS-14908), so at +100 s it is inside the 5 min lead.
                pairOfAccess(
                    mint({
                        sid: SID_N,
                        iat: inSeconds(360 - 3600),
                        exp: inSeconds(360),
                        act: ACTOR,
                    }),
                ) as never,
                "user-1",
            );
            const jarN = await applyUpdate(jarO, handoff);
            expect((await pairOf(jarN)).sid, "the cookie still names the old sid").toBe(SID_O);

            // 100 s later (inside the 120 s mark, inside the 5 min refresh lead): the new pair refreshes.
            vi.useFakeTimers({ now: Date.now() + 100_000, toFake: ["Date"] });
            let rotations = 0;
            backend.mockImplementation(
                eddsaFetch({
                    "/api/v1/auth/refresh": () => {
                        rotations += 1;
                        return rotatedAnswer(`refresh-N${rotations + 1}`)();
                    },
                }),
            );
            const sent = () =>
                backend.mock.calls
                    .filter((call) =>
                        String((call as unknown[])[0]).endsWith("/api/v1/auth/refresh"),
                    )
                    .map((call) => {
                        const body = ((call as unknown[])[1] as RequestInit | undefined)?.body;
                        return (JSON.parse(String(body)) as { refresh_token: string })
                            .refresh_token;
                    });
            const first = await GET(
                new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie: jarN } }),
            );
            const jar2 = sessionCookieOf(first);
            expect(jar2, "the new session's rotated pair is written").toBeDefined();
            await GET(
                new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie: jar2! } }),
            );
            expect(sent(), "each refresh sends the token the last rotation stored").toEqual([
                "refresh-N1",
                "refresh-N2",
            ]);
        },
    );
});

describe("the hold", () => {
    it("a plain read (nothing to write) asks the supersede record nothing, even for a marked sid", async () => {
        markReplaced(SID_O);
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: await sessionCookie(SID_O, "org-O", "plain") },
            }),
        );
        expect(res.status).toBe(200);
        expect(backendPaths()).toEqual([]);
        expect(valkey.checks).toBe(0);
    });

    it("a refused read of a marked sid writes no session cookie", async () => {
        backend.mockImplementation(async () => refused());
        markReplaced(SID_O);
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: await sessionCookie(SID_O, "org-O", "refresh") },
            }),
        );
        expect(backendPaths()).toEqual(["/api/v1/auth/refresh"]);
        expect(sessionCookieOf(res)).toBeUndefined();
        // The session as it came: no error that would make the page act as signed out.
        const body = (await res.json()) as { error?: unknown; user?: { org_id?: unknown } };
        expect(body.error).toBeUndefined();
        expect(body.user?.org_id).toBe("org-O");
    });

    it("the proxy read of a marked sid hands the proxy no cookie lines", async () => {
        backend.mockImplementation(async () => refused());
        markReplaced(SID_O);
        const onSessionCookies = vi.fn();
        await auth({
            request: new Request(`${ORIGIN}/dashboard`, {
                headers: { cookie: await sessionCookie(SID_O, "org-O", "validation") },
            }),
            onSessionCookies,
        });
        expect(backendPaths()).toEqual(["/api/v1/auth/validate"]);
        expect(onSessionCookies).not.toHaveBeenCalled();
    });

    it("a mark older than 120 s holds nothing: the refused read clears as before", async () => {
        backend.mockImplementation(async () => refused());
        markReplaced(SID_O);
        const cookie = await sessionCookie(SID_O, "org-O", "refresh");
        vi.useFakeTimers({ now: Date.now() + 121_000, toFake: ["Date"] });
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }),
        );
        const jar = sessionCookieOf(res);
        expect(jar, "the cleared session is written").toBeDefined();
        expect((await pairOf(jar!)).access).toBeUndefined();
    });

    it("the successor B (not marked) refreshes and writes its rotated pair", async () => {
        markReplaced(SID_O);
        const rotated = mint({ sid: SID_B, exp: inSeconds(1800), act: ACTOR });
        backend.mockImplementation(
            eddsaFetch({
                "/api/v1/auth/refresh": () =>
                    new Response(
                        JSON.stringify({
                            access_token: rotated,
                            refresh_token: "refresh-B2",
                            expires_in: 3600,
                        }),
                        { status: 200, headers: { "content-type": "application/json" } },
                    ),
            }),
        );
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: await sessionCookie(SID_B, "org-B", "refresh") },
            }),
        );
        const jar = sessionCookieOf(res);
        expect(jar, "the successor's refresh is written").toBeDefined();
        expect((await pairOf(jar!)).access).toBe(rotated);
    });

    it("an unrelated session C of the same user is not held: its refused read clears", async () => {
        backend.mockImplementation(async () => refused());
        markReplaced(SID_O);
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: await sessionCookie(SID_C, "org-O", "refresh") },
            }),
        );
        const jar = sessionCookieOf(res);
        expect(jar).toBeDefined();
        expect((await pairOf(jar!)).access).toBeUndefined();
    });

    it("a read whose cookie holds no access token (dropped after a failed refresh) is held, with no warning (CHAOS-15079)", async () => {
        backend.mockImplementation(async () => refused());
        markReplaced(SID_O);
        const now = Date.now();
        const cookie = `${COOKIE}=${await encode({
            secret: SECRET,
            salt: COOKIE,
            token: {
                sub: "user-1",
                id: "user-1",
                org_id: "org-O",
                role: "member",
                is_superuser: false,
                // The kept sid is marked, but there is no access token and so no claim.
                sid: SID_O,
                refresh_token: "refresh-O",
                expires_at: now + 60 * 1000,
                last_validated: now,
                error: "refresh_unavailable",
            },
        })}`;
        warnCalls.length = 0;
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }),
        );
        expect(backendPaths()).toEqual(["/api/v1/auth/refresh"]);
        // CHAOS-15079: the cookie is still the replaced session O (its refresh credential and its sid); only
        // the access token was dropped after a transient refresh failure.
        expect(
            sessionCookieOf(res) === undefined,
            "CHAOS-15079: the replaced session O, which lost only its access token, is not held and writes its cookie",
        ).toBe(true);
        expect(holdWarnings(), "no no_sid warning: the session is known").toEqual([]);
    });

    it.each(["none", "throw", "hang"] as const)(
        "Valkey %s: the refused read clears as before, with exactly one warning",
        async (mode) => {
            backend.mockImplementation(async () => refused());
            markReplaced(SID_O);
            valkey.mode = mode;
            warnCalls.length = 0;
            const res = await GET(
                new NextRequest(`${ORIGIN}/api/auth/session`, {
                    headers: { cookie: await sessionCookie(SID_O, "org-O", "refresh") },
                }),
            );
            const jar = sessionCookieOf(res);
            expect(jar).toBeDefined();
            expect((await pairOf(jar!)).access).toBeUndefined();
            const lines = holdWarnings();
            expect(lines).toHaveLength(1);
            expect(JSON.stringify(lines)).not.toContain(SID_O);
        },
    );
});

describe("CHAOS-14956 review O6: a refused read keeps the carried session id for the hold", () => {
    const SID_S = "ses_SSSSSSSSSSSSSSSSSSSSSQ";
    const SID_A = "ses_AAAAAAAAAAAAAAAAAAAAAQ";
    const refusedKey = (sid: string) =>
        `web:session-refused:${createHash("sha256").update(sid).digest("hex")}`;

    it("HOLD-REF: a read whose access token's sid is refused and replaced, with an older sid kept in the cookie, writes no cookie", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            throw new Error(`unexpected call ${new URL(String(input)).pathname}`);
        });
        const now = Date.now();
        // The cookie's signed access token belongs to S; the sid the cookie kept is an earlier session A (no generation).
        const value = await encode({
            secret: SECRET,
            salt: COOKIE,
            token: {
                sub: "user-1",
                id: "user-1",
                org_id: "org-S",
                role: "member",
                is_superuser: false,
                sid: SID_A,
                access_token: mint({ sid: SID_S, exp: inSeconds(1800) }),
                refresh_token: "refresh-S",
                expires_at: now + 60 * 60 * 1000,
                last_validated: now,
            },
        });
        // S was replaced (its successor is in the browser) and refused; A is not marked.
        markReplaced(SID_S);
        valkey.store.set(refusedKey(SID_S), now + 15 * 60 * 1000);
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: `${COOKIE}=${value}` },
            }),
        );
        const answer = (await res.json()) as { user?: { id?: string } } | null;
        expect(
            {
                written: sessionCookieOf(res) === undefined ? "none" : "a session cookie",
                user: answer?.user?.id ?? "none",
            },
            "HOLD-REF the refused read of a replaced session serves no user and writes no cookie over the successor",
        ).toEqual({ written: "none", user: "none" });
    });
});
