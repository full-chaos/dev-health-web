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
// Contract-shaped synthetic session ids for the writer-route cells (the minted access tokens carry them).
const SID_0 = "ses_OOOOOOOOOOOOOOOOOOOOOQ";
const SID_1 = "ses_BBBBBBBBBBBBBBBBBBBBBQ";
const SID_2 = "ses_CCCCCCCCCCCCCCCCCCCCCQ";
const LINEAGE = "lineage-review";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

// The RSC request edge for the writer routes' auth(): next-auth's server read takes the cookie from next/headers.
const request = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
    headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}),
    cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));

// An in-memory Valkey with values and expiry, the three ways it can fail, a failing SET of a generation key
// only (failGenSet), and a hook that runs right after a supersede check has read its answer.
// A generation SET that answers after the call deadline and then commits (lateGen.ms > 0).
const lateGen = vi.hoisted(() => ({ ms: 0, committed: undefined as Promise<void> | undefined }));
const valkey = vi.hoisted(() => ({
    mode: "ok" as "ok" | "none" | "throw" | "hang",
    failGenSet: false,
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
            if (valkey.failGenSet && key.startsWith("web:session-gen:"))
                throw new Error("valkey down");
            if (lateGen.ms > 0 && key.startsWith("web:session-gen:")) {
                const ms = lateGen.ms;
                lateGen.committed = new Promise<void>((resolve) =>
                    setTimeout(() => {
                        valkey.store.set(key, { value, until: Date.now() + seconds * 1000 });
                        resolve();
                    }, ms),
                );
                await lateGen.committed;
                return "OK";
            }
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
type Writer = (req: Request) => Promise<Response>;
let switchOrg: Writer;
let changePassword: Writer;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET, POST } = (await import("../route")) as unknown as { GET: Route; POST: Route });
    ({ auth } = await import("@/lib/auth"));
    ({ POST: switchOrg } = (await import("../../switch-org/route")) as unknown as { POST: Writer });
    ({ POST: changePassword } = (await import("../../change-password/route")) as unknown as {
        POST: Writer;
    });
}, 120_000);

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    valkey.mode = "ok";
    valkey.failGenSet = false;
    request.cookie = "";
    valkey.store.clear();
    valkey.afterExists = undefined;
    backend.mockReset();
    warnCalls.length = 0;
    lateGen.ms = 0;
    lateGen.committed = undefined;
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

const pairAnswer = (sid: string, org: string, exp: number) => () =>
    answer(200, {
        access_token: mint({ sid, exp, act: ACTOR }),
        refresh_token: `refresh-${org}`,
        expires_in: exp - Math.floor(Date.now() / 1000),
        user: { org_id: org, role: "member", is_superuser: false },
    });

/** The signed-in cookie: lineage L, gen g0, session S0, not due for a refresh. */
async function signedInCookie(): Promise<string> {
    const exp = inSeconds(1800);
    const token = {
        sub: "user-1",
        id: "user-1",
        org_id: "org-O",
        role: "member",
        is_superuser: false,
        sid: SID_0,
        access_token: mint({ sid: SID_0, exp, act: ACTOR }),
        refresh_token: "refresh-O",
        expires_at: exp * 1000,
        last_validated: Date.now(),
        lineage: LINEAGE,
        gen: "gen-0",
    };
    return `${COOKIE}=${await encode({ secret: SECRET, salt: COOKIE, token })}`;
}

const open = async (cookie: string) =>
    ((await decode({ secret: SECRET, salt: COOKIE, token: cookie.slice(COOKIE.length + 1) })) ??
        {}) as Record<string, unknown>;
const setOrUnset = (cookie: string | undefined) => (cookie === undefined ? "unset" : "set");

/** A writer route called with the browser cookie (its auth() is the real server read). */
async function handoff(
    cookie: string,
    writer: Writer,
    path: string,
    body: unknown,
): Promise<string> {
    request.cookie = cookie;
    const res = await writer(
        new Request(`${ORIGIN}${path}`, {
            method: "POST",
            headers: { "content-type": "application/json", cookie },
            body: JSON.stringify(body),
        }),
    );
    const reply = (await res.json()) as { sessionHandoff?: string; error?: string };
    expect(res.status, `${path}: ${reply.error ?? ""}`).toBe(200);
    return reply.sessionHandoff!;
}

/** The browser's update({ sessionHandoff }) (sessionHandoffApply.ts): POST /api/auth/session. */
async function apply(cookie: string, sessionHandoff: string): Promise<string | undefined> {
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
    return sessionCookieOf(res);
}

describe("CHAOS-15079 review (PR #2168): a failed generation write and a retried older handoff", () => {
    it.each([
        ["refused", 401],
        ["unavailable", 503],
    ] as const)(
        "review point 2: a failed generation SET, then a later handoff on the same lineage: the pre-switch cookie is held (%s refresh)",
        async (_name, status) => {
            backend.mockImplementation(
                eddsaFetch({
                    // H1 pair: due for a refresh ~40 s after the handoff (refreshSkew: half its life).
                    "/api/v1/auth/change-password": pairAnswer(SID_1, "org-O", inSeconds(90)),
                    "/api/v1/auth/switch-org": pairAnswer(SID_2, "org-B", inSeconds(1800)),
                    "/api/v1/auth/refresh": () => answer(status, { detail: "x" }),
                }),
            );
            const c0 = await signedInCookie();
            // Handoff 1 (change-password) while the generation SET fails.
            valkey.failGenSet = true;
            const h1 = await handoff(c0, changePassword, "/api/auth/change-password", {
                current_password: "a",
                new_password: "b",
            });
            const c1 = (await apply(c0, h1))!;
            const t1 = await open(c1);
            expect(
                t1.lineage === LINEAGE && t1.gen === undefined && t1.sid === SID_1,
                "precondition: C1 = L, gen unset, sid S1",
            ).toBe(true);
            expect(valkey.store.has(genKey(LINEAGE)), "precondition: no gen record").toBe(false);
            // Valkey recovers; handoff 2 (switch-org) on the same lineage from C1.
            valkey.failGenSet = false;
            const h2 = await handoff(c1, switchOrg, "/api/auth/switch-org", { org_id: "org-B" });
            const c2 = (await apply(c1, h2))!;
            const t2 = await open(c2);
            const g2 = valkey.store.get(genKey(LINEAGE))?.value;
            expect(
                typeof g2 === "string" && t2.gen === g2 && t2.lineage === LINEAGE,
                "control: C2 = L/G2, G2 live",
            ).toBe(true);
            expect(valkey.store.has(markedKey(SID_1)), "control: S1 (C1's sid) is marked").toBe(
                true,
            );
            // A read of the pre-switch cookie C1 once it is due, inside the 120 s record window.
            vi.useFakeTimers({ now: Date.now() + 85_000, toFake: ["Date"] });
            backend.mockClear();
            const res = await read(c1);
            expect(backendPaths(), "control: the C1 read called refresh").toContain(
                "/api/v1/auth/refresh",
            );
            expect(valkey.store.get(genKey(LINEAGE))?.value === g2, "control: G2 still live").toBe(
                true,
            );
            expect(
                setOrUnset(sessionCookieOf(res)),
                "REVIEW POINT 2: the pre-switch cookie (lineage L, gen unset) wrote a session cookie over the successor (L/G2 live, its sid S1 marked)",
            ).toBe("unset");
        },
    );

    it("review point 3: a retried older sealed handoff does not overwrite the current generation", async () => {
        const answers = [
            pairAnswer(SID_1, "org-A", inSeconds(1800)),
            pairAnswer(SID_2, "org-B", inSeconds(1800)),
        ];
        backend.mockImplementation(
            eddsaFetch({ "/api/v1/auth/switch-org": () => answers.shift()!() }),
        );
        const c0 = await signedInCookie();
        // Tab A switches: H1 with G1, applied.
        const h1 = await handoff(c0, switchOrg, "/api/auth/switch-org", { org_id: "org-A" });
        const g1 = valkey.store.get(genKey(LINEAGE))?.value;
        const c1 = (await apply(c0, h1))!;
        expect((await open(c1)).gen === g1, "control: C1 carries G1").toBe(true);
        // Tab B switches on the shared cookie: H2 with G2, applied.
        const h2 = await handoff(c1, switchOrg, "/api/auth/switch-org", { org_id: "org-B" });
        const g2 = valkey.store.get(genKey(LINEAGE))?.value;
        const c2 = (await apply(c1, h2))!;
        expect(
            typeof g1 === "string" && typeof g2 === "string" && g1 !== g2,
            "control: G1 != G2",
        ).toBe(true);
        expect((await open(c2)).gen === g2, "control: C2 carries G2").toBe(true);
        // Tab A's retry (sessionHandoffApply.ts): update({ sessionHandoff: H1 }) with the G2 cookie.
        const written = await apply(c2, h1);
        expect(
            valkey.store.get(genKey(LINEAGE))?.value === g2,
            "control: G2 is the live record",
        ).toBe(true);
        const w = written ? await open(written) : undefined;
        expect(
            w?.gen === g1,
            `REVIEW POINT 3: the retried H1 wrote gen G1 over the live G2 (written org ${String(w?.org_id)})`,
        ).toBe(false);
    });

    it.each(["refused", "unavailable"] as const)(
        "a stamped cookie (lineage + gen) that lost its access token is held by a live newer generation record alone (terminal and transient refresh): %s",
        async (outcome) => {
            backend.mockImplementation(async () => outcomes[outcome]());
            setCurrentGen("lineage-1", "gen-2");
            const res = await read(
                await sessionCookie({
                    sid: SID_B,
                    withAccessToken: false,
                    lineage: "lineage-1",
                    gen: "gen-1",
                }),
            );
            expect(backendPaths()).toEqual(["/api/v1/auth/refresh"]);
            expect(valkey.store.has(markedKey(SID_B)), "control: no sid mark").toBe(false);
            expect(
                setOrUnset(sessionCookieOf(res)),
                "a G1 cookie without its access token wrote a session cookie while G2 is the live record",
            ).toBe("unset");
        },
    );
});

/** A real credentials sign-in; the login answer is the test's backend stub. */
async function signInStamped(): Promise<string> {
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
    expect(sealed, "control: the sign-in wrote a session cookie").toBeDefined();
    return sealed!;
}

describe("CHAOS-15079 review r2 (PR #2168): a failed or late generation write", () => {
    it.each(["null", "still G0"] as const)(
        "r2 point C: a stamped cookie's refresh write after a password change whose generation SET failed but whose sid mark landed is held (record %s)",
        async (record) => {
            let refreshStatus = 401;
            backend.mockImplementation(
                eddsaFetch({
                    "/api/v1/auth/login": () =>
                        answer(200, {
                            access_token: mint({ sid: SID_0, exp: inSeconds(90) }),
                            refresh_token: "refresh-O",
                            expires_in: 90,
                            needs_onboarding: false,
                            user: {
                                id: "user-1",
                                email: "a@example.com",
                                org_id: "org-O",
                                role: "member",
                            },
                        }),
                    // A first handoff (record G0 case): its pair is session S0 again, due ~45 s later.
                    "/api/v1/auth/switch-org": pairAnswer(SID_0, "org-O", inSeconds(90)),
                    "/api/v1/auth/change-password": pairAnswer(SID_1, "org-O", inSeconds(1800)),
                    "/api/v1/auth/refresh": () => answer(refreshStatus, { detail: "x" }),
                }),
            );
            // Sign-in: lineage L + gen minted in the cookie, no generation record written (auth.ts:569-571).
            let c0 = await signInStamped();
            const t0s = await open(c0);
            const lineage = t0s.lineage as string;
            expect(
                typeof lineage === "string" && typeof t0s.gen === "string",
                "control: sign-in cookie stamped",
            ).toBe(true);
            expect(valkey.store.has(genKey(lineage)), "control: sign-in wrote no gen record").toBe(
                false,
            );
            if (record === "still G0") {
                // A real earlier handoff (switch-org, SET ok) stores G0 and the browser applies it: C0 = L/G0.
                const h0 = await handoff(c0, switchOrg, "/api/auth/switch-org", {
                    org_id: "org-O",
                });
                c0 = (await apply(c0, h0))!;
            }
            const t0 = await open(c0);
            const g0 = t0.gen as string;
            const g0Record = valkey.store.get(genKey(lineage))?.value;
            expect(
                t0.lineage === lineage &&
                    typeof g0 === "string" &&
                    t0.sid === SID_0 &&
                    (record === "null" ? g0Record === undefined : g0Record === g0),
                "control: C0 = L/G0 sid S0 with the record as named",
            ).toBe(true);
            // change-password: the generation SET fails, the sid mark of S0 is written.
            valkey.failGenSet = true;
            const h1 = await handoff(c0, changePassword, "/api/auth/change-password", {
                current_password: "a",
                new_password: "b",
            });
            valkey.failGenSet = false;
            expect(valkey.store.has(markedKey(SID_0)), "control: S0 sid mark written").toBe(true);
            expect(
                valkey.store.get(genKey(lineage))?.value === (record === "null" ? undefined : g0),
                "control: gen record unchanged by the failed SET",
            ).toBe(true);
            const c1 = await apply(c0, h1);
            const t1 = c1 ? await open(c1) : {};
            expect(
                t1.sid === SID_1 && t1.lineage === lineage ? "applied" : "refused",
                "R2 POINT C: the browser's apply of its own change-password handoff (gen unset) was refused",
            ).toBe("applied");
            // The pre-change C0 is due inside the 120 s record window.
            vi.useFakeTimers({ now: Date.now() + 85_000, toFake: ["Date"] });
            const verdicts: string[] = [];
            for (const status of [401, 503]) {
                refreshStatus = status;
                backend.mockClear();
                const res = await read(c0);
                expect(backendPaths(), "control: the C0 read called refresh").toContain(
                    "/api/v1/auth/refresh",
                );
                expect(valkey.store.has(markedKey(SID_0)), "control: S0 mark still live").toBe(
                    true,
                );
                verdicts.push(`${status}:${setOrUnset(sessionCookieOf(res))}`);
            }
            expect(
                verdicts,
                "R2 POINT C: the pre-change G0 cookie wrote a session cookie on its refresh (set = written, unset = held) while its sid mark is live",
            ).toEqual(["401:unset", "503:unset"]);
        },
    );

    it("r2 retried older no-generation handoff after a newer handoff stored a gen is refused", async () => {
        backend.mockImplementation(
            eddsaFetch({
                "/api/v1/auth/change-password": pairAnswer(SID_1, "org-O", inSeconds(1800)),
                "/api/v1/auth/switch-org": pairAnswer(SID_2, "org-B", inSeconds(1800)),
            }),
        );
        const c0 = await signedInCookie();
        // H1: change-password while the generation SET fails (gen unset, pair session S1), applied.
        valkey.failGenSet = true;
        const h1 = await handoff(c0, changePassword, "/api/auth/change-password", {
            current_password: "a",
            new_password: "b",
        });
        valkey.failGenSet = false;
        const c1 = (await apply(c0, h1))!;
        const t1 = await open(c1);
        expect(
            t1.sid === SID_1 && t1.lineage === LINEAGE && t1.gen === undefined,
            "control: C1 = L, gen unset, sid S1",
        ).toBe(true);
        // A switch-org from S1 stores G2 and marks S1; the browser applies H2.
        const h2 = await handoff(c1, switchOrg, "/api/auth/switch-org", { org_id: "org-B" });
        const g2 = valkey.store.get(genKey(LINEAGE))?.value;
        const c2 = (await apply(c1, h2))!;
        const t2 = await open(c2);
        expect(
            typeof g2 === "string" && t2.gen === g2 && t2.sid === SID_2,
            "control: C2 = L/G2 sid S2, G2 live",
        ).toBe(true);
        expect(valkey.store.has(markedKey(SID_1)), "control: S1 is marked").toBe(true);
        // The retry of H1 (sessionHandoffApply.ts) with the G2 cookie.
        const written = await apply(c2, h1);
        const w = written ? await open(written) : undefined;
        expect(
            w === undefined || (w.sid === SID_2 && w.gen === g2) ? "refused" : "applied",
            "the retried no-generation H1 (its session S1 marked replaced) was applied over the live G2 session",
        ).toBe("refused");
    });

    it("r2 point B: a generation SET that commits after the call deadline does not refuse the user's own first handoff", async () => {
        backend.mockImplementation(
            eddsaFetch({ "/api/v1/auth/switch-org": pairAnswer(SID_1, "org-B", inSeconds(1800)) }),
        );
        const c0 = await signedInCookie();
        lateGen.ms = 400;
        const h1 = await handoff(c0, switchOrg, "/api/auth/switch-org", { org_id: "org-B" });
        lateGen.ms = 0;
        const timeoutWarn = warnCalls.some(
            ([f]) =>
                (f as { operation?: string; reason?: string })?.operation === "generation_set" &&
                (f as { reason?: string })?.reason === "timeout",
        );
        expect(
            timeoutWarn,
            "control: the generation SET passed the call deadline (timeout warning)",
        ).toBe(true);
        expect(
            valkey.store.has(genKey(LINEAGE)),
            "control: no record yet at the handoff answer",
        ).toBe(false);
        await lateGen.committed;
        expect(valkey.store.has(genKey(LINEAGE)), "control: the late SET committed a record").toBe(
            true,
        );
        const c1 = await apply(c0, h1);
        const t1 = c1 ? await open(c1) : {};
        expect(
            t1.sid === SID_1 && t1.org_id === "org-B" ? "applied" : "refused",
            "R2 POINT B: the user's own first handoff was refused (not applied) after its generation SET committed late",
        ).toBe("applied");
    });
});
