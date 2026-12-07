/**
 * CHAOS-15079 red: the CHAOS-14884 hold keys on the session id of the ACCESS token only
 * (src/lib/sessionSupersede.ts:25 sessionIdOf). After a transient refresh failure the cookie keeps its
 * refresh credential but drops the access token (src/lib/auth.ts:669-675), so a read of a replaced
 * session finds no session id (auth.ts:256: isSessionSuperseded(sessionIdOf(carried)) -> no_sid -> false)
 * and writes the old session's cookie over the new one (authBrowserSession.ts:157-158 lets an unheld,
 * changed read through). The hold is also checked once, before the answer, not at the write.
 *
 * The cells encode the planned fix (FIX-PLAN-15079-1): a session generation in the session cookie
 * (`lineage` minted at sign-in, `gen` set by each handoff), its current value in Valkey under
 * web:session-gen:<sha256(lineage)>, a read whose gen is not the current one is held, and the hold is
 * re-checked at the write. Cells named "control" pass today by design.
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { ACTOR, ISSUER, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-15079-red-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
// Synthetic session ids (any string is a session id to the hold).
const SID_O = "sid-old-session";
const SID_B = "sid-new-session";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

// An in-memory Valkey with values and expiry, the three ways it can fail, and a hook that runs right after a
// supersede check has read its answer.
const valkey = vi.hoisted(() => ({
    mode: "ok" as "ok" | "none" | "throw" | "hang",
    store: new Map<string, { value: string; until: number }>(),
    afterExists: undefined as ((key: string) => void) | undefined,
}));
vi.mock("@/lib/redis", () => {
    const live = (key: string) => {
        const entry = valkey.store.get(key);
        return entry && entry.until > Date.now() ? entry : undefined;
    };
    const fail = () => {
        if (valkey.mode === "throw") throw new Error("valkey down");
        if (valkey.mode === "hang") return new Promise<never>(() => undefined);
        return undefined;
    };
    const client = {
        async set(key: string, value: string, _ex: string, seconds: number) {
            await fail();
            valkey.store.set(key, { value, until: Date.now() + seconds * 1000 });
            return "OK";
        },
        async get(key: string) {
            await fail();
            return live(key)?.value ?? null;
        },
        async exists(key: string) {
            await fail();
            const hit = live(key) ? 1 : 0;
            if (key.startsWith("web:session-superseded:")) valkey.afterExists?.(key);
            return hit;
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
    valkey.afterExists = undefined;
    backend.mockReset();
    warnCalls.length = 0;
});

afterEach(() => {
    vi.useRealTimers();
});

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
/** The record the replacing routes write today (switch-org, change-password, onboarding, accept-invite). */
const markedKey = (sid: string) => `web:session-superseded:${sha(sid)}`;
const markReplaced = (sid: string) =>
    valkey.store.set(markedKey(sid), { value: "1", until: Date.now() + 120_000 });
/** The planned record: the current generation of a lineage (FIX-PLAN-15079-1, section 2). */
const genKey = (lineage: string) => `web:session-gen:${sha(lineage)}`;
const setCurrentGen = (lineage: string, gen: string) =>
    valkey.store.set(genKey(lineage), { value: gen, until: Date.now() + 120_000 });

const answer = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const outcomes = {
    // The auth-service refuses the replaced session's refresh credential: the read would clear the cookie.
    refused: () => answer(401, { detail: "session revoked" }),
    // Another transient failure: the read would write the backoff state again.
    unavailable: () => answer(503, { detail: "unavailable" }),
} as const;

type CookieShape = {
    sid?: string;
    withAccessToken: boolean;
    lineage?: string;
    gen?: string;
};

/** A session cookie due for a refresh. */
async function sessionCookie(shape: CookieShape): Promise<string> {
    const now = Date.now();
    const sid = shape.sid ?? SID_O;
    const token: Record<string, unknown> = {
        sub: "user-1",
        id: "user-1",
        org_id: "org-O",
        role: "member",
        is_superuser: false,
        sid,
        refresh_token: "refresh-O",
        expires_at: now + 60 * 1000,
        last_validated: now,
    };
    if (shape.withAccessToken) token.access_token = mint({ sid, exp: inSeconds(1800) });
    // After a transient refresh failure (auth.ts:669-675): the access token is dropped, the refresh token kept.
    else token.error = "refresh_unavailable";
    if (shape.lineage !== undefined) token.lineage = shape.lineage;
    if (shape.gen !== undefined) token.gen = shape.gen;
    return `${COOKIE}=${await encode({ secret: SECRET, salt: COOKIE, token })}`;
}
const oldCookie = (withAccessToken: boolean) => sessionCookie({ withAccessToken });

const sessionCookieOf = (res: Response) =>
    res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith(`${COOKIE}=`));
const backendPaths = () =>
    backend.mock.calls.map((call) => new URL(String((call as unknown[])[0])).pathname);
const read = (cookie: string) =>
    GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }));
const holdWarnings = () =>
    warnCalls.filter(([fields]) => (fields as { module?: string })?.module === "session-supersede");

describe("CHAOS-15079: a read of a replaced session writes no session cookie", () => {
    it.each(["refused", "unavailable"] as const)(
        "arm A (%s refresh): the cookie lost its access token after a transient refresh failure",
        async (outcome) => {
            backend.mockImplementation(async () => outcomes[outcome]());
            markReplaced(SID_O);
            const res = await read(await oldCookie(false));
            expect(backendPaths()).toEqual(["/api/v1/auth/refresh"]);
            expect(
                sessionCookieOf(res) === undefined,
                "CHAOS-15079: a read of the replaced session O writes its cookie over the new session: the hold reads the session id from the access token only (sessionIdOf), and the cookie dropped its access token after a transient refresh failure",
            ).toBe(true);
        },
    );

    it("control: the same read with its access token is held", async () => {
        backend.mockImplementation(async () => outcomes.refused());
        markReplaced(SID_O);
        const res = await read(await oldCookie(true));
        expect(backendPaths()).toEqual(["/api/v1/auth/refresh"]);
        expect(sessionCookieOf(res), "held: no session cookie").toBeUndefined();
    });

    it("arm B: the session is marked replaced right after the read's hold check, before its answer", async () => {
        backend.mockImplementation(async () => outcomes.refused());
        // The handoff lands between the read's check (which found no mark) and the read's answer.
        valkey.afterExists = () => {
            valkey.afterExists = undefined;
            markReplaced(SID_O);
        };
        const res = await read(await oldCookie(true));
        expect(valkey.store.has(markedKey(SID_O)), "the mark was written after the check").toBe(
            true,
        );
        expect(
            sessionCookieOf(res) === undefined,
            "CHAOS-15079: a read whose hold check ran just before the session was marked replaced still writes the old session's cookie: the hold is checked once, before the answer, not at the write",
        ).toBe(true);
    });
});

describe("CHAOS-15079: the planned session generation (FIX-PLAN-15079-1 cells a-f)", () => {
    it("control (a): a cookie without lineage (minted before the fix) keeps today's rule: held by its access-token sid mark", async () => {
        backend.mockImplementation(async () => outcomes.refused());
        markReplaced(SID_O);
        const res = await read(await sessionCookie({ withAccessToken: true }));
        expect(sessionCookieOf(res), "held by the sid mark, as today").toBeUndefined();
    });

    it("(b) two handoffs in a row: a cookie of the first handoff's generation is held after the second", async () => {
        backend.mockImplementation(async () => outcomes.refused());
        // The first handoff gave session B gen-1; a second handoff of the same lineage set gen-2.
        setCurrentGen("lineage-1", "gen-2");
        const res = await read(
            await sessionCookie({
                sid: SID_B,
                withAccessToken: true,
                lineage: "lineage-1",
                gen: "gen-1",
            }),
        );
        expect(backendPaths()).toEqual(["/api/v1/auth/refresh"]);
        expect(
            sessionCookieOf(res) === undefined,
            "CHAOS-15079: a cookie of an earlier generation of its lineage writes its cookie over the later session: the hold has no session generation (it reads only the access token's sid, which no handoff marked here)",
        ).toBe(true);
    });

    it("control (g): the successor's refresh write inside the record window (its gen is the current one) is not held", async () => {
        setCurrentGen("lineage-1", "gen-2");
        // The rotated pair of the same session (mint's contract-shaped default sid).
        const rotated = mint({ exp: inSeconds(1800), act: ACTOR });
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
        const res = await read(
            await sessionCookie({
                sid: SID_B,
                withAccessToken: true,
                lineage: "lineage-1",
                gen: "gen-2",
            }),
        );
        expect(backendPaths()).toContain("/api/v1/auth/refresh");
        const jar = sessionCookieOf(res);
        expect(
            jar,
            "CHAOS-15079: the successor (its gen is the current one, the record lives) must write its rotated pair: the hold held the current generation",
        ).toBeDefined();
        const written = (await decode({
            secret: SECRET,
            salt: COOKIE,
            token: jar!.slice(COOKIE.length + 1),
        })) as Record<string, unknown> | null;
        expect(written?.access_token).toBe(rotated);
        expect(written?.lineage).toBe("lineage-1");
        expect(written?.gen).toBe("gen-2");
        expect(holdWarnings()).toHaveLength(0);
    });

    it("control (c): a handoff that carried no gen (its generation SET failed) is not held", async () => {
        backend.mockImplementation(async () => outcomes.refused());
        // The lineage has no current-gen record and the cookie has no gen: nothing to compare.
        const res = await read(
            await sessionCookie({ sid: SID_B, withAccessToken: true, lineage: "lineage-1" }),
        );
        expect(sessionCookieOf(res), "not held: the refused read clears as before").toBeDefined();
    });

    it("(d) the proxy read: the session is marked right after the hold check, so the proxy gets no cookie lines", async () => {
        backend.mockImplementation(async () => outcomes.refused());
        valkey.afterExists = () => {
            valkey.afterExists = undefined;
            markReplaced(SID_O);
        };
        const onSessionCookies = vi.fn();
        await auth({
            request: new Request(`${ORIGIN}/dashboard`, {
                headers: { cookie: await oldCookie(true) },
            }),
            onSessionCookies,
        });
        expect(valkey.store.has(markedKey(SID_O)), "the mark was written after the check").toBe(
            true,
        );
        expect(
            onSessionCookies.mock.calls.length,
            "CHAOS-15079: the proxy read hands the old session's cookie lines to the proxy although the session was marked replaced before its answer: the hold is not re-checked at the write",
        ).toBe(0);
    });

    it("(e) a credentials sign-in mints a lineage in the session cookie, a fresh one per sign-in", async () => {
        // The login answer's tokens carry the default (well-formed) session id of the test minter.
        const access = mint({ exp: inSeconds(3000) });
        backend.mockImplementation(
            eddsaFetch({
                "/api/v1/auth/login": () =>
                    answer(200, {
                        access_token: access,
                        refresh_token: "refresh-B",
                        expires_in: 3000,
                        needs_onboarding: false,
                        user: {
                            id: "user-1",
                            email: "a@example.com",
                            org_id: "o1",
                            role: "member",
                        },
                    }),
            }),
        );
        const signIn = async () => {
            const csrfRes = await GET(new NextRequest(`${ORIGIN}/api/auth/csrf`));
            const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
            const csrfCookie = csrfRes.headers
                .getSetCookie()
                .map((c) => c.split(";")[0])
                .find((c) => c.startsWith("authjs.csrf-token="));
            const res = await POST(
                new NextRequest(`${ORIGIN}/api/auth/callback/credentials`, {
                    method: "POST",
                    headers: {
                        cookie: String(csrfCookie),
                        "content-type": "application/x-www-form-urlencoded",
                    },
                    body: new URLSearchParams({
                        csrfToken,
                        email: "a@example.com",
                        password: "pw",
                        callbackUrl: `${ORIGIN}/dashboard`,
                    }).toString(),
                }),
            );
            const sealed = sessionCookieOf(res);
            expect(sealed, "the sign-in wrote a session cookie").toBeDefined();
            const token = await decode({
                secret: SECRET,
                salt: COOKIE,
                token: sealed!.slice(COOKIE.length + 1),
            });
            return token?.lineage;
        };
        const first = await signIn();
        const second = await signIn();
        expect(
            typeof first === "string" &&
                first !== "" &&
                typeof second === "string" &&
                first !== second,
            "CHAOS-15079: a sign-in writes no session lineage into the cookie, so nothing survives the access token's removal to key the hold on",
        ).toBe(true);
    });

    it.each(["none", "throw", "hang"] as const)(
        "control (f): Valkey %s on the generation path: not held, exactly one warning",
        async (mode) => {
            backend.mockImplementation(async () => outcomes.refused());
            setCurrentGen("lineage-1", "gen-2");
            valkey.mode = mode;
            const res = await read(
                await sessionCookie({
                    sid: SID_B,
                    withAccessToken: true,
                    lineage: "lineage-1",
                    gen: "gen-1",
                }),
            );
            expect(
                sessionCookieOf(res),
                "fail-open: the refused read clears as before",
            ).toBeDefined();
            expect(holdWarnings()).toHaveLength(1);
        },
    );
});
