/**
 * CHAOS-14946: a session the backend refused ("user_invalid", "refresh_failed") stays ended while it holds a
 * delegated (impersonation) token. A start handoff refused for want of an administrator bearer does not
 * replace the terminal error, and a validation refusal drops the delegated token with the administrator's.
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { supersedeKey } from "@/lib/sessionSupersede";
import { ISSUER, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-14946-handoff-terminal-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const ADMIN_SID = "ses_FFFFFFFFFFFFFFFFFFFFFQ";
const DELEGATED_SID = "ses_GGGGGGGGGGGGGGGGGGGGGQ";
const HANDOFF_SID = "ses_HHHHHHHHHHHHHHHHHHHHHQ";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

// The Valkey edge: an empty store, so no session carries a sign-out or supersede mark.
const valkey = vi.hoisted(() => ({
    store: new Map<string, number>(),
    // A test hook called after each exists() answer (R5-a arms its boundary clock at the supersede check).
    onExists: undefined as ((key: string) => void | Promise<void>) | undefined,
}));
vi.mock("@/lib/redis", () => {
    const client = {
        status: "ready",
        async set(key: string, _value: string, _ex: string, seconds: number) {
            valkey.store.set(key, Date.now() + seconds * 1000);
            return "OK";
        },
        async exists(key: string) {
            const hit = (valkey.store.get(key) ?? 0) > Date.now() ? 1 : 0;
            await valkey.onExists?.(key);
            return hit;
        },
    };
    return { getRedis: async () => client };
});

// The real logger with its warn / error events recorded (child loggers too). A recorder only: it decides nothing.
const { events } = vi.hoisted(() => ({
    events: [] as { level: string; event?: string; reason?: string; keys: string[] }[],
}));
vi.mock("@/lib/logger", async (importOriginal) => {
    const real = await importOriginal<typeof import("@/lib/logger")>();
    const record = (target: object): object =>
        new Proxy(target, {
            get(t, prop, receiver) {
                const value = Reflect.get(t, prop, receiver) as unknown;
                if (typeof value !== "function") return value;
                const fn = value as (...a: unknown[]) => unknown;
                if (prop === "child")
                    return (...args: unknown[]) => record(fn.apply(t, args) as object);
                if (prop !== "warn" && prop !== "error") return value;
                return (...args: unknown[]) => {
                    const fields = (args[0] ?? {}) as { event?: unknown; reason?: unknown };
                    events.push({
                        level: prop,
                        event: typeof fields.event === "string" ? fields.event : undefined,
                        reason: typeof fields.reason === "string" ? fields.reason : undefined,
                        keys: Object.keys(fields).sort(),
                    });
                    return fn.apply(t, args);
                };
            },
        });
    return { ...real, logger: record(real.logger) };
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

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET, POST } = (await import("../route")) as unknown as { GET: Route; POST: Route });
    ({ auth, sealSessionHandoff } = await import("@/lib/auth"));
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

afterEach(() => {
    vi.useRealTimers();
});

const json = (body: unknown, code: number) =>
    new Response(JSON.stringify(body), {
        status: code,
        headers: { "content-type": "application/json" },
    });

const delegatedToken = () =>
    mint({ sid: DELEGATED_SID, exp: inSeconds(600), sub: "prn_TTTTTTTTTTTTTTTTTTTTTT" });

async function sessionCookie(token: Record<string, unknown>): Promise<string> {
    return `${COOKIE}=${await encode({ secret: SECRET, salt: COOKIE, token })}`;
}

/** The session cookie pair a response writes (undefined for none or a clearing line). */
function writtenPair(res: Response): string | undefined {
    return res.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .find((pair) => pair.startsWith(`${COOKIE}=`) && pair.length > COOKIE.length + 1);
}

/** Which bearer a server-side session read serves: named, never printed. */
function bearerOf(session: { access_token?: string } | null, delegated: string): string {
    if (!session?.access_token) return "no bearer";
    return session.access_token === delegated ? "the delegated bearer" : "another bearer";
}

const proxyRead = (cookie: string) =>
    auth({ request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie } }) });

describe("an ended superuser session that holds a delegated token", () => {
    it("a start handoff refused for no bearer does not revive a user_invalid session that holds a delegated token", async () => {
        const delegated = delegatedToken();
        const dead = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            error: "user_invalid",
            imp_access_token: delegated,
            imp_expires_at: Date.now() + 10 * 60 * 1000,
            imp_handoff_floor: 0,
            impersonated_user_id: "target-1",
        });
        expect(await proxyRead(dead), "control: the refused session serves no bearer").toBeNull();

        const sessionHandoff = await sealSessionHandoff(
            "impersonation",
            {
                access_token: mint({ sid: HANDOFF_SID, exp: inSeconds(600) }),
                expires_in: 600,
                handoff_id: "handoff-1",
            },
            "admin-1",
        );
        const csrfRes = await GET(
            new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie: dead } }),
        );
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const csrfCookie = csrfRes.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .find((c) => c.startsWith("authjs.csrf-token="));
        const res = await POST(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                method: "POST",
                headers: { cookie: `${dead}; ${csrfCookie}`, "content-type": "application/json" },
                body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
            }),
        );
        const after = writtenPair(res) ?? dead;

        const session = await proxyRead(after);
        expect(session, "an ended session stays ended").toBeNull();
        expect(
            backend,
            "no Ops call: the session holds no administrator bearer",
        ).not.toHaveBeenCalled();
    });

    it("a validation refusal of an impersonating superuser drops the delegated token", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "unavailable" }, 503);
            return json({ detail: "refused" }, 401);
        });
        const now = Date.now();
        const cookie = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now - 61_000,
            imp_access_token: delegatedToken(),
            imp_expires_at: now + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }),
        );
        const pair = writtenPair(res);
        expect(pair, "the refused session is written").toBeDefined();
        const written = await decode({
            secret: SECRET,
            salt: COOKIE,
            token: pair!.slice(COOKIE.length + 1),
        });
        expect({
            imp: written?.imp_access_token,
            exp: written?.imp_expires_at,
            error: written?.error,
        }).toEqual({ imp: undefined, exp: undefined, error: "user_invalid" });
        expect(
            backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname),
            "no stop call with the refused bearer",
        ).toEqual(["/api/v1/admin/impersonate/status", "/api/v1/auth/validate"]);
    });

    it("a start handoff sealed before a validation refusal is refused by the moved floor", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "unavailable" }, 503);
            return json({ detail: "refused" }, 401);
        });
        const t0 = Date.now();
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        const live = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-1",
            expires_at: t0 + 60 * 60 * 1000,
            last_validated: t0 - 61_000,
            imp_access_token: delegatedToken(),
            imp_expires_at: t0 + 10 * 60 * 1000,
            imp_handoff_floor: t0 - 60_000,
            impersonated_user_id: "target-1",
        });
        // A second start, sealed while the session is live.
        const sessionHandoff = await sealSessionHandoff(
            "impersonation",
            {
                access_token: mint({ sid: HANDOFF_SID, exp: inSeconds(600) }),
                expires_in: 600,
                handoff_id: "handoff-2",
            },
            "admin-1",
        );

        const refusedAt = t0 + 1_000;
        vi.setSystemTime(refusedAt);
        const refusal = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie: live } }),
        );
        const refused = writtenPair(refusal);
        expect(refused, "the refused session is written").toBeDefined();
        const dead = await decode({
            secret: SECRET,
            salt: COOKIE,
            token: refused!.slice(COOKIE.length + 1),
        });
        const floor = dead?.imp_handoff_floor;
        expect
            .soft(
                {
                    error: dead?.error,
                    floorAtRefusal: typeof floor === "number" && floor >= refusedAt,
                },
                "the refusal moves the start handoff floor past every earlier seal",
            )
            .toEqual({ error: "user_invalid", floorAtRefusal: true });

        backend.mockClear();
        events.length = 0;
        vi.setSystemTime(t0 + 2_000);
        const csrfRes = await GET(
            new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie: refused! } }),
        );
        const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
        const csrfCookie = csrfRes.headers
            .getSetCookie()
            .map((c) => c.split(";")[0])
            .find((c) => c.startsWith("authjs.csrf-token="));
        const res = await POST(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                method: "POST",
                headers: {
                    cookie: `${refused!}; ${csrfCookie}`,
                    "content-type": "application/json",
                },
                body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
            }),
        );
        expect(
            events.map((e) => e.event).filter((e) => e?.startsWith("impersonation_start_handoff")),
            "the floor refuses the handoff (not the unconfirmed arm)",
        ).toEqual(["impersonation_start_handoff_refused"]);
        expect(backend, "no consume call").not.toHaveBeenCalled();
        expect(
            await proxyRead(writtenPair(res) ?? refused!),
            "no session after the POST",
        ).toBeNull();
    });
});

describe("Astra round web-2156 r1: a delegated bearer is never served for a refused administrator session", () => {
    it("O1: a pre-roll residue cookie (no administrator tokens, a live delegated token, the unconfirmed error) serves no delegated bearer", async () => {
        const delegated = delegatedToken();
        const residue = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            error: "impersonation_handoff_unconfirmed",
            imp_access_token: delegated,
            imp_expires_at: Date.now() + 10 * 60 * 1000,
            imp_handoff_floor: 0,
            impersonated_user_id: "target-1",
        });
        const session = await proxyRead(residue);
        expect(bearerOf(session, delegated), "the proxy read serves no delegated bearer").toBe(
            "no bearer",
        );
        expect(
            backend,
            "no Ops call: the cookie holds no administrator credential",
        ).not.toHaveBeenCalled();
    });

    it("O3: a supersede-held read that refuses an impersonating session serves no delegated bearer", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "unavailable" }, 503);
            return json({ detail: "refused" }, 401);
        });
        const now = Date.now();
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now - 61_000,
            imp_access_token: delegated,
            imp_expires_at: now + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        // The administrator session was replaced a moment ago (an org switch finished after the start).
        valkey.store.set(supersedeKey(ADMIN_SID), now + 120_000);
        const session = await proxyRead(cookie);
        expect(
            backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname),
            "control: the read reached the validation refusal",
        ).toEqual(["/api/v1/admin/impersonate/status", "/api/v1/auth/validate"]);
        expect(bearerOf(session, delegated), "the held read serves no delegated bearer").toBe(
            "no bearer",
        );
    });
});

describe("Astra round web-2156 r2: a delegated bearer needs a live administrator credential", () => {
    it("R2-A: a status 401 for the administrator bearer inside the validation interval serves no delegated bearer", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "refused" }, 401);
            throw new Error(`unexpected call ${path}`);
        });
        const now = Date.now();
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-1",
            expires_at: now + 30 * 60 * 1000,
            last_validated: now - 10_000,
            imp_access_token: delegated,
            imp_expires_at: now + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        const session = await proxyRead(cookie);
        expect(
            backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname),
            "control: the status read refused the administrator bearer",
        ).toEqual(["/api/v1/admin/impersonate/status"]);
        expect(bearerOf(session, delegated), "the read serves no delegated bearer").toBe(
            "no bearer",
        );
    });

    it("R2-B: an access-only administrator session whose access token expired serves no delegated bearer", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "unavailable" }, 503);
            throw new Error(`unexpected call ${path}`);
        });
        const now = Date.now();
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            // An access-only pair (the switch-org handoff may carry no refresh token), expired a second ago.
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(-1) }),
            expires_at: now - 1_000,
            last_validated: now - 10_000,
            imp_access_token: delegated,
            imp_expires_at: now + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        events.length = 0;
        const lines: string[] = [];
        const session = await auth({
            request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie } }),
            onSessionCookies: (setCookies) => lines.push(...setCookies),
        });
        expect(bearerOf(session, delegated), "the read serves no delegated bearer").toBe(
            "no bearer",
        );
        const pair = lines
            .map((line) => line.split(";")[0])
            .find((p) => p.startsWith(`${COOKIE}=`) && p.length > COOKIE.length + 1);
        const written = pair
            ? await decode({ secret: SECRET, salt: COOKIE, token: pair.slice(COOKIE.length + 1) })
            : null;
        const stopEvents = events.filter((e) => e.event === "impersonation_stop_not_recorded");
        expect(
            {
                delegation: written
                    ? written.imp_access_token === undefined
                        ? "dropped"
                        : "kept"
                    : "no cookie written",
                error: written?.error,
                reasons: stopEvents.map((e) => e.reason),
                idKeys: stopEvents.flatMap((e) =>
                    e.keys.filter((k) => k === "sid" || k === "delegation_id"),
                ),
            },
            "the delegation is dropped as no usable administrator credential",
        ).toEqual({
            delegation: "dropped",
            error: "user_invalid",
            reasons: ["no_administrator_credential"],
            idKeys: [],
        });
    });
});

describe("acp split ruling: a status 403 ends the delegation and keeps the administrator session", () => {
    it("R2-403: a status 403 for the administrator bearer drops the delegation and keeps the administrator session", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "Access denied" }, 403);
            throw new Error(`unexpected call ${path}`);
        });
        const now = Date.now();
        const admin = mint({ sid: ADMIN_SID, exp: inSeconds(1800) });
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            access_token: admin,
            refresh_token: "refresh-admin-1",
            expires_at: now + 30 * 60 * 1000,
            last_validated: now - 10_000,
            imp_access_token: delegated,
            imp_expires_at: now + 10 * 60 * 1000,
            imp_handoff_floor: now - 60_000,
            impersonated_user_id: "target-1",
        });
        const session = await proxyRead(cookie);
        const served =
            session?.access_token === delegated
                ? "the delegated bearer"
                : session?.access_token === admin
                  ? "the administrator bearer"
                  : session?.access_token
                    ? "another bearer"
                    : "no bearer";
        expect
            .soft(served, "the read serves the administrator's own bearer")
            .toBe("the administrator bearer");

        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }),
        );
        const pair = writtenPair(res);
        const written = pair
            ? await decode({ secret: SECRET, salt: COOKIE, token: pair.slice(COOKIE.length + 1) })
            : null;
        const floor = written?.imp_handoff_floor;
        expect(
            {
                written: pair !== undefined,
                delegation:
                    pair === undefined
                        ? "no cookie written"
                        : written?.imp_access_token === undefined
                          ? "dropped"
                          : "kept",
                floorMoved: typeof floor === "number" && floor >= now,
                adminKept:
                    written?.access_token === admin && written?.refresh_token === "refresh-admin-1",
                error: written?.error,
            },
            "the cookie loses the delegation and keeps the administrator session",
        ).toEqual({
            written: true,
            delegation: "dropped",
            floorMoved: true,
            adminKept: true,
            error: undefined,
        });
    });
});

describe("acp gate ruling: a transient refresh error withholds the bearer and keeps the delegation", () => {
    it("R2-T: a transient refresh 503 with a valid delegated token serves no bearer and keeps the delegation; the next good refresh serves it again", async () => {
        const t0 = Date.now();
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            sub: "admin-1",
            id: "admin-1",
            org_id: "org-1",
            role: "admin",
            is_superuser: true,
            // The administrator access token expired a second ago; the refresh token is still there.
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(-1) }),
            refresh_token: "refresh-admin-1",
            expires_at: t0 - 1_000,
            last_validated: t0,
            imp_access_token: delegated,
            imp_expires_at: t0 + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/auth/refresh") return json({ detail: "unavailable" }, 503);
            throw new Error(`unexpected call ${path}`);
        });
        const lines: string[] = [];
        const first = await auth({
            request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie } }),
            onSessionCookies: (setCookies) => lines.push(...setCookies),
        });
        expect(bearerOf(first, delegated), "the back-off read serves no bearer").toBe("no bearer");
        const pair = lines
            .map((line) => line.split(";")[0])
            .find((p) => p.startsWith(`${COOKIE}=`) && p.length > COOKIE.length + 1);
        expect(pair, "the back-off read is written").toBeDefined();
        const backedOff = await decode({
            secret: SECRET,
            salt: COOKIE,
            token: pair!.slice(COOKIE.length + 1),
        });
        expect(
            {
                delegation: backedOff?.imp_access_token === delegated ? "kept" : "dropped",
                delegationExpiry:
                    backedOff?.imp_expires_at === t0 + 10 * 60 * 1000 ? "kept" : "changed",
                error: backedOff?.error,
                refresh: backedOff?.refresh_token,
            },
            "a transient error keeps the delegation for the retry",
        ).toEqual({
            delegation: "kept",
            delegationExpiry: "kept",
            error: "refresh_unavailable",
            refresh: "refresh-admin-1",
        });

        // After the back-off the refresh answers with a new pair: the delegated bearer is served again.
        vi.setSystemTime(t0 + 2 * 60 * 1000);
        backend.mockImplementation(
            eddsaFetch({
                "/api/v1/auth/refresh": () =>
                    json(
                        {
                            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
                            refresh_token: "refresh-admin-2",
                            expires_in: 1800,
                        },
                        200,
                    ),
                "/api/v1/admin/impersonate/status": () =>
                    json(
                        {
                            is_impersonating: true,
                            target_user_id: "target-1",
                            target_org_id: "org-2",
                        },
                        200,
                    ),
            }),
        );
        const second = await proxyRead(pair!);
        expect(
            bearerOf(second, delegated),
            "the read after a good refresh serves the delegated bearer",
        ).toBe("the delegated bearer");
    });
});

const pathsCalled = () =>
    backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname);
const ADMIN = { sub: "admin-1", id: "admin-1", org_id: "org-1", role: "admin", is_superuser: true };
const decodePair = async (pair: string | undefined) =>
    pair
        ? await decode({ secret: SECRET, salt: COOKIE, token: pair.slice(COOKIE.length + 1) })
        : null;
async function csrfFor(cookie: string): Promise<{ csrfToken: string; csrfCookie: string }> {
    const res = await GET(new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie } }));
    const { csrfToken } = (await res.json()) as { csrfToken: string };
    const csrfCookie = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith("authjs.csrf-token="))!;
    return { csrfToken, csrfCookie };
}
async function update(cookie: string, sessionHandoff: string): Promise<string> {
    const { csrfToken, csrfCookie } = await csrfFor(cookie);
    const res = await POST(
        new NextRequest(`${ORIGIN}/api/auth/session`, {
            method: "POST",
            headers: { cookie: `${cookie}; ${csrfCookie}`, "content-type": "application/json" },
            body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
        }),
    );
    return writtenPair(res) ?? cookie;
}

describe("Astra round web-2156 r3: the serve gate on a held read and the signed administrator expiry", () => {
    it("R3-1: a supersede-held proxy read whose early refresh answers 503 serves no delegated bearer", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/auth/refresh") return json({ detail: "unavailable" }, 503);
            throw new Error(`unexpected call ${path}`);
        });
        const now = Date.now();
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            ...ADMIN,
            // A 30 min administrator token with 4 min left: inside the refresh skew.
            access_token: mint({
                sid: ADMIN_SID,
                iat: inSeconds(-26 * 60),
                exp: inSeconds(4 * 60),
            }),
            refresh_token: "refresh-admin-1",
            expires_at: now + 4 * 60 * 1000,
            last_validated: now - 10_000,
            imp_access_token: delegated,
            imp_expires_at: now + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        valkey.store.set(supersedeKey(ADMIN_SID), now + 120_000);
        const session = await proxyRead(cookie);
        expect(pathsCalled(), "control: the read reached the refresh 503").toEqual([
            "/api/v1/auth/refresh",
        ]);
        expect(
            bearerOf(session, delegated),
            "R3-1 the held read that got a refresh 503 serves no delegated bearer",
        ).toBe("no bearer");
    });

    it("R3-2: an onboarding handoff (signed exp 1800 s, expires_in 3600) serves no delegated bearer past the signed exp", async () => {
        const t0 = Date.now();
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/handoff/consume")
                return json({ status: "consumed" }, 200);
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "unavailable" }, 503);
            if (path === "/api/v1/auth/validate") return json({ valid: true }, 200);
            throw new Error(`unexpected call ${path}`);
        });
        const base = await sessionCookie({
            ...ADMIN,
            needs_onboarding: true,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-0",
            expires_at: t0 + 1800 * 1000,
            last_validated: t0,
        });
        // The repository fixture (onboarding actions.test.ts ONBOARDED): signed exp 1800 s, expires_in 3600.
        const onboard = await sealSessionHandoff(
            "onboardComplete",
            {
                access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
                refresh_token: "onboard-refresh",
                org_id: "org-new",
                role: "owner",
                expires_in: 3600,
            },
            "admin-1",
        );
        const onboarded = await update(base, onboard);
        const o = await decodePair(onboarded);
        expect(
            {
                access: typeof o?.access_token === "string",
                expiresAt: (o?.expires_at as number) - t0,
            },
            "control: the onboarding pair is written with expires_at = t0 + 3600 s",
        ).toEqual({ access: true, expiresAt: 3600 * 1000 });

        // The start at minute 29 min 40 s.
        vi.setSystemTime(t0 + (29 * 60 + 40) * 1000);
        const start = await sealSessionHandoff(
            "impersonation",
            { access_token: delegatedToken(), expires_in: 600, handoff_id: "handoff-r3-2" },
            "admin-1",
        );
        const impersonating = await update(onboarded, start);
        const s = await decodePair(impersonating);
        const delegated = s?.imp_access_token as string;
        expect(
            {
                delegation: typeof delegated === "string",
                validatedAgo: Date.now() - (s?.last_validated as number),
            },
            "control: the start wrote the delegation and a fresh validation",
        ).toEqual({ delegation: true, validatedAgo: 0 });

        // The signed exp plus 1 s: status 503, validation inside its interval, the delegation live.
        vi.setSystemTime(t0 + 1801 * 1000);
        backend.mockClear();
        const session = await proxyRead(impersonating);
        expect(pathsCalled(), "control: only the status read (503) ran").toEqual([
            "/api/v1/admin/impersonate/status",
        ]);
        expect(
            bearerOf(session, delegated),
            "R3-2 a read past the signed exp serves no delegated bearer",
        ).toBe("no bearer");
    });
});

const opsPaths = () =>
    backend.mock.calls
        .map((c) => new URL(String((c as unknown[])[0])))
        .filter((u) => u.origin === "http://backend.test")
        .map((u) => u.pathname);
const rotated = () =>
    json(
        {
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-2",
            expires_in: 1800,
        },
        200,
    );
describe("Astra round web-2156 r4: a held read after a good refresh and the state step refresh lead", () => {
    it("R4-1: a supersede-held read after a good refresh serves the delegated bearer (the rotation is not discarded)", async () => {
        backend.mockImplementation(eddsaFetch({ "/api/v1/auth/refresh": rotated }));
        const now = Date.now();
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            ...ADMIN,
            // Issued 30 min ago, signed exp 1 s ago; the stored expiry is 1 min away.
            access_token: mint({ sid: ADMIN_SID, iat: inSeconds(-30 * 60), exp: inSeconds(-1) }),
            refresh_token: "refresh-admin-1",
            expires_at: now + 60_000,
            last_validated: now - 10_000,
            imp_access_token: delegated,
            imp_expires_at: now + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        valkey.store.set(supersedeKey(ADMIN_SID), now + 120_000);
        const session = await proxyRead(cookie);
        expect(opsPaths(), "control: the refresh ran (and rotated)").toEqual([
            "/api/v1/auth/refresh",
        ]);
        expect(
            bearerOf(session, delegated),
            "R4-1 the held read after a good refresh serves the delegated bearer",
        ).toBe("the delegated bearer");
    });

    it("R4-2: the state step refreshes before the stop when the signed exp is inside the lead and the stored expiry is farther", async () => {
        backend.mockImplementation(
            eddsaFetch({
                "/api/v1/auth/refresh": rotated,
                "/api/v1/admin/impersonate/stop": () => json({ status: "stopped" }, 200),
                "/api/v1/admin/impersonate/status": () => json({ is_impersonating: false }, 200),
            }),
        );
        const now = Date.now();
        const cookie = await sessionCookie({
            ...ADMIN,
            // The onboarding fixture shape at minute 26: signed lifetime 30 min (4 min left), stored 60 min (34 min left).
            access_token: mint({
                sid: ADMIN_SID,
                iat: inSeconds(-26 * 60),
                exp: inSeconds(4 * 60),
            }),
            refresh_token: "refresh-admin-1",
            expires_at: now + 34 * 60 * 1000,
            last_validated: now - 10_000,
            imp_access_token: mint({
                sid: DELEGATED_SID,
                exp: inSeconds(-1),
                sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
            }),
            imp_expires_at: now - 1_000,
            impersonated_user_id: "target-1",
        });
        await proxyRead(cookie);
        expect(opsPaths(), "control: the expired delegation was stopped").toContain(
            "/api/v1/admin/impersonate/stop",
        );
        expect(
            opsPaths()[0],
            "R4-2 the state step refreshes before the stop when the signed exp is inside the lead",
        ).toBe("/api/v1/auth/refresh");
    });
});

describe("Astra round web-2156 r5: one clock for a held read and the refresh lead of a fresh token", () => {
    it("R5-a: a supersede-held read whose good rotation lands at the carried bearer's expiry serves the delegated bearer", async () => {
        const T = (Math.floor(Date.now() / 1000) + 3) * 1000;
        backend.mockImplementation(eddsaFetch({ "/api/v1/auth/refresh": rotated }));
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            ...ADMIN,
            // Signed exp T, stored expiry T + 60 s: the refresh is due, the carried copy lives until T.
            access_token: mint({ sid: ADMIN_SID, iat: T / 1000 - 30 * 60, exp: T / 1000 }),
            refresh_token: "refresh-admin-1",
            expires_at: T + 60_000,
            last_validated: Date.now(),
            imp_access_token: delegated,
            imp_expires_at: Date.now() + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        valkey.store.set(supersedeKey(ADMIN_SID), Date.now() + 120_000);
        // The clock at the boundary: from the supersede check on, the hold's reading is T - 1 ms and every later one is T.
        let spy: { mockRestore: () => void } | undefined;
        valkey.onExists = (key) => {
            if (key !== supersedeKey(ADMIN_SID)) return;
            valkey.onExists = undefined;
            let first = true;
            spy = vi.spyOn(Date, "now").mockImplementation(() => {
                if (first) {
                    first = false;
                    return T - 1;
                }
                return T;
            });
        };
        const lines: string[] = [];
        let session: Awaited<ReturnType<typeof auth>>;
        try {
            session = await auth({
                request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie } }),
                onSessionCookies: (setCookies) => lines.push(...setCookies),
            });
        } finally {
            spy?.mockRestore();
            valkey.onExists = undefined;
        }
        expect(spy, "control: the boundary clock was armed at the supersede check").toBeDefined();
        expect(opsPaths(), "control: the refresh ran (and rotated)").toEqual([
            "/api/v1/auth/refresh",
        ]);
        expect(lines, "control: the held read writes no cookie (the 14884 hold)").toEqual([]);
        expect(
            bearerOf(session, delegated),
            "R5-a the held read after a good rotation at the boundary serves the delegated bearer",
        ).toBe("the delegated bearer");
    });

    it("R5-b: a failed stop after an early rotation does not make the next read rotate the fresh token (no reuse revoke)", async () => {
        const t0 = Date.now();
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        // auth-service's refresh store with its grace rule (session-refresh-burst.test.ts): a consumed credential is
        // replayed within 30 s only while its successor is unused; any other presentation is reuse (family revoked).
        const store = {
            seq: 0,
            revoked: false,
            presented: [] as string[],
            creds: new Map<string, { consumedAt?: number; successor?: string }>([["dhr1_0", {}]]),
        };
        const pair = (refresh: string) => {
            const iat = inSeconds(0);
            return json(
                {
                    access_token: mint({ sid: ADMIN_SID, iat, exp: iat + 300 }),
                    refresh_token: refresh,
                    expires_in: 300,
                },
                200,
            );
        };
        const exchange = (init?: RequestInit) => {
            const presented = (JSON.parse(String(init?.body)) as { refresh_token: string })
                .refresh_token;
            store.presented.push(presented);
            const cred = store.creds.get(presented);
            if (store.revoked || cred === undefined)
                return json({ detail: "refresh credential reuse" }, 401);
            if (cred.consumedAt === undefined) {
                store.seq += 1;
                const next = `dhr1_${store.seq}`;
                store.creds.set(next, {});
                cred.consumedAt = Date.now();
                cred.successor = next;
                return pair(next);
            }
            const successor = store.creds.get(cred.successor!)!;
            if (Date.now() - cred.consumedAt <= 30_000 && successor.consumedAt === undefined)
                return pair(cred.successor!);
            store.revoked = true;
            return json({ detail: "refresh credential reuse" }, 401);
        };
        backend.mockImplementation(
            eddsaFetch({
                "/api/v1/auth/refresh": exchange,
                "/api/v1/admin/impersonate/stop": () => json({ detail: "unavailable" }, 503),
                "/api/v1/admin/impersonate/status": () => json({ detail: "unavailable" }, 503),
                "/api/v1/auth/validate": () => json({ valid: true }, 200),
            }),
        );
        const cookie0 = await sessionCookie({
            ...ADMIN,
            // A 5 min administrator token with 60 s left; the stored expiry 56 min away.
            access_token: mint({ sid: ADMIN_SID, iat: inSeconds(-240), exp: inSeconds(60) }),
            refresh_token: "dhr1_0",
            expires_at: t0 + 56 * 60 * 1000,
            last_validated: t0,
            imp_access_token: mint({
                sid: DELEGATED_SID,
                exp: inSeconds(-1),
                sub: "prn_TTTTTTTTTTTTTTTTTTTTTT",
            }),
            imp_expires_at: t0 - 1_000,
            impersonated_user_id: "target-1",
        });
        const session = (cookie: string) =>
            GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }));
        const readA = await session(cookie0);
        expect(opsPaths(), "control: read A tried the stop (503)").toContain(
            "/api/v1/admin/impersonate/stop",
        );
        const cookieA = writtenPair(readA) ?? cookie0;
        const afterA = store.presented.length;
        vi.setSystemTime(t0 + 1_000);
        await session(cookieA);
        expect
            .soft(
                store.presented.length - afterA,
                "R5-b read B 1 s later rotates no fresh token (0 refresh presentations)",
            )
            .toBe(0);
        // A read in flight with the first cookie lands last.
        vi.setSystemTime(t0 + 2_000);
        await session(cookie0);
        expect(
            store.revoked,
            "R5-b the delayed read with the first credential is no reuse revoke",
        ).toBe(false);
    });
});

describe("Astra round web-2156 r6: the serve gate never reads a time before the serve", () => {
    it("R6: a supersede-held read whose two copies both expire between the copy choice and the serve serves no delegated bearer", async () => {
        const T = (Math.floor(Date.now() / 1000) + 3) * 1000;
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            // A target org the cookie did not hold yet: the status read changes the session (markSessionChanged).
            if (path === "/api/v1/admin/impersonate/status")
                return json(
                    { is_impersonating: true, target_user_id: "target-1", target_org_id: "org-2" },
                    200,
                );
            throw new Error(`unexpected call ${path}`);
        });
        const delegated = delegatedToken();
        const cookie = await sessionCookie({
            ...ADMIN,
            // Access-only (no refresh credential): signed exp = stored expiry = T; the delegation lives to T + 10 min.
            access_token: mint({ sid: ADMIN_SID, iat: T / 1000 - 30 * 60, exp: T / 1000 }),
            expires_at: T,
            last_validated: Date.now(),
            imp_access_token: delegated,
            imp_expires_at: T + 10 * 60 * 1000,
            impersonated_user_id: "target-1",
        });
        valkey.store.set(supersedeKey(ADMIN_SID), Date.now() + 120_000);
        // The clock at the boundary: the first reading after the supersede check is T - 1 ms (before the fix, the hold's copy
        // choice), every later one is T (the serve).
        let spy: { mockRestore: () => void } | undefined;
        valkey.onExists = (key) => {
            if (key !== supersedeKey(ADMIN_SID)) return;
            valkey.onExists = undefined;
            let first = true;
            spy = vi.spyOn(Date, "now").mockImplementation(() => {
                if (first) {
                    first = false;
                    return T - 1;
                }
                return T;
            });
        };
        const lines: string[] = [];
        let session: Awaited<ReturnType<typeof auth>>;
        try {
            session = await auth({
                request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie } }),
                onSessionCookies: (setCookies) => lines.push(...setCookies),
            });
        } finally {
            spy?.mockRestore();
            valkey.onExists = undefined;
        }
        expect(spy, "control: the boundary clock was armed at the supersede check").toBeDefined();
        expect(opsPaths(), "control: one status read (it supplied the target org)").toEqual([
            "/api/v1/admin/impersonate/status",
        ]);
        expect(lines, "control: the held read writes no cookie (the 14884 hold)").toEqual([]);
        expect(
            bearerOf(session, delegated),
            "R6 the held read whose administrator bearer expired at the serve serves no delegated bearer",
        ).toBe("no bearer");
    });

    it("R6-INV: on the held and the non-held path, a serve at or after the administrator expiry serves no delegated bearer", async () => {
        for (const path of ["held", "non-held"] as const) {
            valkey.store.clear();
            backend.mockReset();
            resetValidationMemoForTests();
            resetImpersonationStatusForTests();
            const T = (Math.floor(Date.now() / 1000) + 3) * 1000;
            let spy: { mockRestore: () => void } | undefined;
            // From here on every clock reading is T, the administrator expiry.
            const atT = () => {
                spy = vi.spyOn(Date, "now").mockReturnValue(T);
            };
            backend.mockImplementation(async (input: RequestInfo | URL) => {
                const p = new URL(String(input)).pathname;
                if (p === "/api/v1/admin/impersonate/status") {
                    // non-held: the jwt step began before T; the clock reaches T while the status read is in flight.
                    if (path === "non-held") atT();
                    return json(
                        {
                            is_impersonating: true,
                            target_user_id: "target-1",
                            target_org_id: "org-2",
                        },
                        200,
                    );
                }
                throw new Error(`unexpected call ${p}`);
            });
            const delegated = delegatedToken();
            const cookie = await sessionCookie({
                ...ADMIN,
                access_token: mint({ sid: ADMIN_SID, iat: T / 1000 - 30 * 60, exp: T / 1000 }),
                expires_at: T,
                last_validated: Date.now(),
                imp_access_token: delegated,
                imp_expires_at: T + 10 * 60 * 1000,
                impersonated_user_id: "target-1",
            });
            if (path === "held") {
                valkey.store.set(supersedeKey(ADMIN_SID), Date.now() + 120_000);
                // held: the clock reaches T at the supersede check (the hold and the serve both read T).
                valkey.onExists = (key) => {
                    if (key !== supersedeKey(ADMIN_SID)) return;
                    valkey.onExists = undefined;
                    atT();
                };
            }
            let session: Awaited<ReturnType<typeof auth>>;
            try {
                session = await auth({
                    request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie } }),
                });
            } finally {
                spy?.mockRestore();
                valkey.onExists = undefined;
            }
            expect(spy, `control (${path}): the clock reached T during the read`).toBeDefined();
            expect
                .soft(
                    bearerOf(session, delegated),
                    `R6-INV (${path}) a serve at the administrator expiry serves no delegated bearer`,
                )
                .toBe("no bearer");
        }
    });
});

// The browser's cookie jar: Set-Cookie lines in answer order (an empty value, Max-Age=0 or a past Expires removes the cookie).
type Jar = Map<string, string>;
function applySetCookies(jar: Jar, lines: string[]): void {
    for (const line of lines) {
        const [pair, ...attributes] = line.split(";");
        const eq = pair.indexOf("=");
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1);
        const expired =
            value === "" ||
            attributes.some((a) => /^\s*max-age\s*=\s*0\s*$/iu.test(a)) ||
            attributes.some(
                (a) => /^\s*expires=/iu.test(a) && Date.parse(a.split("=")[1] ?? "") <= Date.now(),
            );
        if (expired) jar.delete(name);
        else jar.set(name, value);
    }
}
const jarHeader = (jar: Jar) => [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
const sessionSetCookies = (res: Response) =>
    res.headers.getSetCookie().filter((l) => /^(?:__Secure-)?authjs\.session-token/u.test(l));
// Auth.js's chunk size (4096 minus its 160 empty-cookie estimate).
const CHUNK = 3936;
async function sealedChunks(token: Record<string, unknown>): Promise<Jar> {
    const value = await encode({ secret: SECRET, salt: COOKIE, token });
    const jar: Jar = new Map();
    if (value.length <= CHUNK) jar.set(COOKIE, value);
    else
        for (let i = 0; i * CHUNK < value.length; i += 1)
            jar.set(`${COOKIE}.${i}`, value.slice(i * CHUNK, (i + 1) * CHUNK));
    return jar;
}
const SUCCESSOR_SID = "ses_JJJJJJJJJJJJJJJJJJJJJQ";
const statusAddsOrg = () =>
    backend.mockImplementation(async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname;
        if (path === "/api/v1/admin/impersonate/status")
            return json(
                { is_impersonating: true, target_user_id: "target-1", target_org_id: "org-2" },
                200,
            );
        throw new Error(`unexpected call ${path}`);
    });
/** The carried session of the held read; extra fields set its size (the status read adds impersonated_org_id, drops impersonated_email). */
function carriedToken(
    now: number,
    delegated: string,
    extra: Record<string, unknown>,
): Record<string, unknown> {
    return {
        ...ADMIN,
        access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
        expires_at: now + 30 * 60 * 1000,
        last_validated: now,
        imp_access_token: delegated,
        imp_expires_at: now + 10 * 60 * 1000,
        impersonated_user_id: "target-1",
        ...extra,
    };
}
const sessionGet = (cookie: string) =>
    GET(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }));
/**
 * A pad that gives the carried copy `carriedChunks` cookies and the jwt step's copy `nextChunks` (measured by an unheld read of
 * the same session: the cookie Auth.js writes for it).
 */
async function calibrate(
    extraOf: (pad: string) => Record<string, unknown>,
    carriedChunks: number,
    nextChunks: number,
): Promise<string> {
    const delegated = delegatedToken();
    for (let n = 0; n < 4000; n += 4) {
        const pad = "p".repeat(n);
        const carried = await sealedChunks(carriedToken(Date.now(), delegated, extraOf(pad)));
        if (carried.size !== carriedChunks) continue;
        // an unheld read: no supersede mark
        valkey.store.clear();
        backend.mockReset();
        resetImpersonationStatusForTests();
        statusAddsOrg();
        const res = await sessionGet(jarHeader(carried));
        const written = sessionSetCookies(res).filter(
            (l) => !/max-age\s*=\s*0/iu.test(l) && !/^[^=]*=;/u.test(l),
        );
        if (written.length === nextChunks) return pad;
    }
    throw new Error("no pad found");
}

describe("Astra round web-2156 r7: a held read writes no session cookie of any kind", () => {
    it("R7: a supersede-held browser read whose own copy grows to two chunks leaves the successor session in the jar", async () => {
        const pad = await calibrate((p) => ({ pad: p }), 1, 2);
        backend.mockReset();
        resetImpersonationStatusForTests();
        valkey.store.clear();
        statusAddsOrg();
        const now = Date.now();
        const carried = await sealedChunks(carriedToken(now, delegatedToken(), { pad }));
        // The successor (a new session after the org switch) is already in the browser's jar when the held read answers.
        const jar = await sealedChunks({
            ...ADMIN,
            access_token: mint({ sid: SUCCESSOR_SID, exp: inSeconds(1800) }),
            expires_at: now + 30 * 60 * 1000,
            last_validated: now,
        });
        expect([...jar.keys()], "control: the successor is one cookie").toEqual([COOKIE]);
        valkey.store.set(supersedeKey(ADMIN_SID), now + 120_000);
        const held = await sessionGet(jarHeader(carried));
        applySetCookies(jar, held.headers.getSetCookie());
        const after = (await (await sessionGet(jarHeader(jar))).json()) as {
            user?: { id?: string; is_impersonating?: boolean };
        } | null;
        expect(
            {
                user: after?.user?.id ?? "none",
                impersonating: after?.user?.is_impersonating ?? "none",
            },
            "R7 the next read authenticates as the successor (the held read deleted no session cookie)",
        ).toEqual({ user: "admin-1", impersonating: false });
    });

    it("R7-INV: a supersede-held browser read writes no session cookie, whether its own copy grows or shrinks in chunks", async () => {
        const variants = [
            // the status read adds the target org: carried 1 cookie, the jwt step's copy 2 chunks
            { name: "next-larger", extraOf: (p: string) => ({ pad: p }), carried: 1, next: 2 },
            // the status read drops the stored target email: carried 2 chunks, the jwt step's copy 1 cookie
            {
                name: "carried-larger",
                extraOf: (p: string) => ({ pad: p, impersonated_email: "e".repeat(600) }),
                carried: 2,
                next: 1,
            },
        ];
        for (const v of variants) {
            const pad = await calibrate(v.extraOf, v.carried, v.next);
            backend.mockReset();
            resetImpersonationStatusForTests();
            valkey.store.clear();
            statusAddsOrg();
            const now = Date.now();
            const carried = await sealedChunks(carriedToken(now, delegatedToken(), v.extraOf(pad)));
            expect(carried.size, `control (${v.name}): the carried copy has its chunk count`).toBe(
                v.carried,
            );
            valkey.store.set(supersedeKey(ADMIN_SID), now + 120_000);
            const held = await sessionGet(jarHeader(carried));
            expect(held.status, `control (${v.name}): the held read answered`).toBe(200);
            expect
                .soft(
                    sessionSetCookies(held),
                    `R7-INV (${v.name}) the held read writes no session cookie (no replacement, no deletion)`,
                )
                .toEqual([]);
        }
    });
});

describe("CHAOS-14956: a validation refusal is kept server-side", () => {
    it("2T-RED: a start-handoff POST held after its guard while tab A's validation refuses the session answers 503 with the pre-refusal cookie, and the replay of that cookie serves no delegated bearer", async () => {
        // The backend refuses the administrator session once, then is flaky (every later validate answers 503).
        let validates = 0;
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/auth/validate") {
                validates += 1;
                return validates === 1
                    ? json({ detail: "refused" }, 401)
                    : json({ detail: "unavailable" }, 503);
            }
            return json({ detail: "unavailable" }, 503);
        });
        const t0 = Date.now();
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        const delegated = delegatedToken();
        const preRefusal = {
            ...ADMIN,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-1",
            expires_at: t0 + 60 * 60 * 1000,
            last_validated: t0 - 61_000,
            imp_access_token: delegated,
            imp_expires_at: t0 + 10 * 60 * 1000,
            imp_handoff_floor: t0 - 60_000,
            impersonated_user_id: "target-1",
        };
        const c0 = jarHeader(await sealedChunks(preRefusal));
        const sessionHandoff = await sealSessionHandoff(
            "impersonation",
            {
                access_token: mint({ sid: HANDOFF_SID, exp: inSeconds(600) }),
                expires_in: 600,
                handoff_id: "handoff-14956",
            },
            "admin-1",
        );
        const jar = await sealedChunks(preRefusal);
        vi.setSystemTime(t0 + 1_000);
        const { csrfToken, csrfCookie } = await csrfFor(c0);

        // Tab B: its start-handoff update asks the refusal record before any mark exists, and is held right there.
        let guardedB!: () => void;
        const bGuarded = new Promise<void>((resolve) => (guardedB = resolve));
        let releaseB!: () => void;
        const bReleased = new Promise<void>((resolve) => (releaseB = resolve));
        valkey.onExists = async (key) => {
            if (key !== refusedKeyOf(ADMIN_SID)) return;
            valkey.onExists = undefined;
            guardedB();
            await bReleased;
        };
        const bPending = POST(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                method: "POST",
                headers: { cookie: `${c0}; ${csrfCookie}`, "content-type": "application/json" },
                body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
            }),
        );
        await bGuarded;

        // Tab A: the validation is due and the backend refuses: A marks the sid and writes the dead token.
        const a = await sessionGet(c0);
        expect(
            {
                error: (await decodePair(writtenPair(a)))?.error,
                marked: valkey.store.has(refusedKeyOf(ADMIN_SID)),
            },
            "control: tab A's read marks the sid and writes the refused session",
        ).toEqual({ error: "user_invalid", marked: true });
        applySetCookies(jar, a.headers.getSetCookie());

        // Tab B runs on (another pod: A's in-process memo is not there); its consume answers 503 and it lands last.
        resetValidationMemoForTests();
        releaseB();
        const b = await bPending;
        const written = await decodePair(writtenPair(b));
        expect(
            {
                status: b.status,
                adminBearer: written?.access_token === preRefusal.access_token,
                delegatedBearer: written?.imp_access_token === delegated,
                error: written?.error,
            },
            "2T tab B passed the guard before the mark: it answers 503 and writes the pre-refusal cookie",
        ).toEqual({
            status: 503,
            adminBearer: true,
            delegatedBearer: true,
            // Not a refusal: the consume failed (cleared on the next read, clearHandoffUnconfirmed).
            error: "impersonation_handoff_unconfirmed",
        });
        applySetCookies(jar, b.headers.getSetCookie());

        // The next read lands on another pod: only a server-side record can know of the refusal.
        resetValidationMemoForTests();
        resetImpersonationStatusForTests();
        vi.setSystemTime(t0 + 3_000);
        expect(
            bearerOf(await proxyRead(jarHeader(jar)), delegated),
            "2T the read after a 503 POST that wrote the pre-refusal cookie last serves no delegated bearer",
        ).toBe("no bearer");
    });

    it("2T-W2: a status 401 of an impersonating session marks the hashed administrator sid, so its pre-refusal cookie is refused on the next read", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/admin/impersonate/status")
                return json({ detail: "refused" }, 401);
            throw new Error(`unexpected call ${path}`);
        });
        const delegated = delegatedToken();
        const now = Date.now();
        const c0 = await sessionCookie({
            ...ADMIN,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-admin-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now,
            imp_access_token: delegated,
            imp_expires_at: now + 10 * 60 * 1000,
            imp_handoff_floor: now - 60_000,
            impersonated_user_id: "target-1",
        });
        expect(
            bearerOf(await proxyRead(c0), delegated),
            "control: the status 401 read serves no bearer",
        ).toBe("no bearer");
        expect(
            valkey.store.has(refusedKeyOf(ADMIN_SID)),
            "2T-W2 the refusing read marks the administrator's sid",
        ).toBe(true);

        // The browser still holds C0 (a server read cannot write); the status read now fails transiently.
        backend.mockImplementation(async () => json({ detail: "unavailable" }, 503));
        resetImpersonationStatusForTests();
        resetValidationMemoForTests();
        backend.mockClear();
        expect(
            bearerOf(await proxyRead(c0), delegated),
            "2T-W2 the next read of the pre-refusal cookie serves no bearer",
        ).toBe("no bearer");
        expect(pathsCalled(), "no Ops call with the refused bearer").toEqual([]);
    });

    it("2T-ORG: a sealed activeOrg handoff still replaces a cookie whose sid is marked refused (CHAOS-14882)", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            throw new Error(`unexpected call ${new URL(String(input)).pathname}`);
        });
        const now = Date.now();
        valkey.store.set(refusedKeyOf(ADMIN_SID), now + 15 * 60 * 1000);
        const c0 = await sessionCookie({
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now,
        });
        expect(await proxyRead(c0), "control: the marked sid names no user").toBeNull();
        const handoff = await sealSessionHandoff(
            "activeOrg",
            {
                access_token: mint({ sid: SUCCESSOR_SID, exp: inSeconds(1800) }),
                refresh_token: "refresh-2",
                expires_in: 1800,
                sid: SUCCESSOR_SID,
                user: { org_id: "org-2", role: "member" },
            },
            "user-1",
        );
        const after = await update(c0, handoff);
        const session = await proxyRead(after);
        expect(
            { user: session?.user?.id, org: session?.user?.org_id },
            "2T-ORG the confirm's handoff applies over the refused session",
        ).toEqual({ user: "user-1", org: "org-2" });
    });

    it.each([
        {
            name: "B-200",
            answerB: 200,
            expected: { markedB: false, bearerB: "the delegated bearer" },
        },
        { name: "B-own-401", answerB: 401, expected: { markedB: true, bearerB: "no bearer" } },
    ] as const)(
        "SH-401 $name (review O1, r2 Q1): a status 401 of profile A's bearer, joined by profile B's read of the same superuser, sends B's own read with B's bearer, and B's own answer decides",
        async ({ answerB, expected }) => {
            // Two browser profiles of one superuser: two sessions, two bearers. Ops refuses A's bearer; B's own read
            // answers answerB.
            const bearerA = mint({ sid: ADMIN_SID, exp: inSeconds(1800) });
            const bearerB = mint({ sid: PROFILE_B_SID, exp: inSeconds(1800) });
            let releaseA!: () => void;
            const aHeld = new Promise<void>((resolve) => (releaseA = resolve));
            let aAnswered = false;
            // Each status read by the bearer it sent (named, never printed), and for B whether A's 401 came first.
            const statusReads: { bearer: string; afterA401?: boolean }[] = [];
            backend.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
                const path = new URL(String(input)).pathname;
                if (path !== "/api/v1/admin/impersonate/status") {
                    throw new Error(`unexpected call ${path}`);
                }
                const authorization = new Headers(init?.headers).get("authorization");
                if (authorization === `Bearer ${bearerA}`) {
                    statusReads.push({ bearer: "A" });
                    await aHeld;
                    aAnswered = true;
                    return json({ detail: "refused" }, 401);
                }
                statusReads.push({
                    bearer: authorization === `Bearer ${bearerB}` ? "B" : "another bearer",
                    afterA401: aAnswered,
                });
                if (answerB === 401) return json({ detail: "refused" }, 401);
                return json(
                    { is_impersonating: true, target_user_id: "target-1", target_org_id: "org-2" },
                    200,
                );
            });
            const now = Date.now();
            const delegated = delegatedToken();
            const profile = (access: string) =>
                sessionCookie({
                    ...ADMIN,
                    access_token: access,
                    refresh_token: "refresh-admin-1",
                    expires_at: now + 60 * 60 * 1000,
                    last_validated: now,
                    imp_access_token: delegated,
                    imp_expires_at: now + 10 * 60 * 1000,
                    imp_handoff_floor: now - 60_000,
                    impersonated_user_id: "target-1",
                    impersonated_org_id: "org-2",
                });
            const [cA, cB] = await Promise.all([profile(bearerA), profile(bearerB)]);

            const readA = proxyRead(cA);
            await vi.waitFor(() => expect(backend).toHaveBeenCalledTimes(1));
            // B's read reaches the status read while A's is in flight (no fresh status is kept).
            const readB = proxyRead(cB);
            await new Promise((resolve) => setTimeout(resolve, 200));
            expect(
                statusReads,
                "control: B joined A's read in flight (no read of its own yet)",
            ).toEqual([{ bearer: "A" }]);
            releaseA();
            const [sessionA, sessionB] = await Promise.all([readA, readB]);
            expect(
                bearerOf(sessionA, delegated),
                "control: A's refused read serves no bearer",
            ).toBe("no bearer");
            expect(
                statusReads,
                "SH-401 after A's 401, B sends its own status read with B's Authorization header",
            ).toEqual([{ bearer: "A" }, { bearer: "B", afterA401: true }]);
            expect(
                {
                    markedB: valkey.store.has(refusedKeyOf(PROFILE_B_SID)),
                    bearerB: bearerOf(sessionB, delegated),
                },
                "SH-401 B's own status answer alone decides B's session",
            ).toEqual(expected);
        },
    );

    it("ONB-REF (review O3): a sealed onboardComplete handoff over a cookie whose sid is marked refused names the user with the new pair", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            throw new Error(`unexpected call ${new URL(String(input)).pathname}`);
        });
        const now = Date.now();
        valkey.store.set(refusedKeyOf(ADMIN_SID), now + 15 * 60 * 1000);
        const c0 = await sessionCookie({
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            needs_onboarding: true,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now,
        });
        expect(await proxyRead(c0), "control: the marked sid names no user").toBeNull();
        const handoff = await sealSessionHandoff(
            "onboardComplete",
            {
                access_token: mint({ sid: SUCCESSOR_SID, exp: inSeconds(1800) }),
                refresh_token: "refresh-2",
                org_id: "org-2",
                role: "owner",
                expires_in: 1800,
            },
            "user-1",
        );
        const after = await update(c0, handoff);
        const session = await proxyRead(after);
        expect(
            { user: session?.user?.id ?? "none", org: session?.user?.org_id ?? "none" },
            "ONB-REF the onboarding handoff applies over the refused session",
        ).toEqual({ user: "user-1", org: "org-2" });
    });

    it("PAIR-REF (review O2): a sealed activeOrg pair whose own sid is marked refused, applied over a live cookie, serves no session and calls no Ops", async () => {
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            throw new Error(`unexpected call ${new URL(String(input)).pathname}`);
        });
        const now = Date.now();
        // The destination session was refused after the handoff was sealed; the cookie's own sid is not marked.
        valkey.store.set(refusedKeyOf(SUCCESSOR_SID), now + 15 * 60 * 1000);
        const c0 = await sessionCookie({
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            access_token: mint({ sid: ADMIN_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now,
        });
        const handoff = await sealSessionHandoff(
            "activeOrg",
            {
                access_token: mint({ sid: SUCCESSOR_SID, exp: inSeconds(1800) }),
                refresh_token: "refresh-2",
                expires_in: 1800,
                sid: SUCCESSOR_SID,
                user: { org_id: "org-2", role: "member" },
            },
            "user-1",
        );
        const { csrfToken, csrfCookie } = await csrfFor(c0);
        const res = await POST(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                method: "POST",
                headers: { cookie: `${c0}; ${csrfCookie}`, "content-type": "application/json" },
                body: JSON.stringify({ csrfToken, data: { sessionHandoff: handoff } }),
            }),
        );
        const answer = (await res.json()) as { user?: { id?: string } } | null;
        const written = await decodePair(writtenPair(res));
        expect(
            {
                answered: answer?.user?.id ?? "none",
                cookieBearer: written?.access_token ? "a bearer" : "no bearer",
                calls: pathsCalled(),
            },
            "PAIR-REF the installed pair's refused sid is refused before the answer and any Ops call",
        ).toEqual({ answered: "none", cookieBearer: "no bearer", calls: [] });
    });
});

const PROFILE_B_SID = "ses_KKKKKKKKKKKKKKKKKKKKKQ";
const refusedKeyOf = (sid: string) =>
    `web:session-refused:${createHash("sha256").update(sid).digest("hex")}`;

describe("CHAOS-14956 review r2 Q2: a refused pair destination is refused before the impersonation step's network work", () => {
    it.each([
        { kind: "activeOrg", refresh: 429 },
        { kind: "activeOrg", refresh: 503 },
        { kind: "onboardComplete", refresh: 429 },
        { kind: "onboardComplete", refresh: 503 },
    ] as const)(
        "PAIR-REF-EARLY $kind refresh $refresh: a sealed pair whose destination sid is marked refused, over an unmarked cookie with an expired delegation and a live administrator bearer near its end, names no user and calls Ops with no credential of the pair",
        async ({ kind, refresh }) => {
            const now = Date.now();
            const pairAccess = mint({ sid: SUCCESSOR_SID, exp: inSeconds(1800) });
            const pairRefresh = "refresh-pair-2";
            // Every Ops call; a call of the pair = its access token in the Authorization header, or either pair
            // token in the body (never printed).
            const pairCalls: string[] = [];
            backend.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
                const path = new URL(String(input)).pathname;
                const authorization = new Headers(init?.headers).get("authorization") ?? "";
                const body = typeof init?.body === "string" ? init.body : "";
                if (
                    authorization.includes(pairAccess) ||
                    body.includes(pairAccess) ||
                    body.includes(pairRefresh)
                ) {
                    pairCalls.push(path);
                }
                if (path === "/api/v1/auth/refresh") {
                    return json({ detail: "busy" }, refresh);
                }
                if (path === "/api/v1/admin/impersonate/stop")
                    return json({ status: "stopped" }, 200);
                throw new Error(`unexpected call ${path}`);
            });
            // The destination session was refused after the handoff was sealed; the cookie's own sid is not marked.
            valkey.store.set(refusedKeyOf(SUCCESSOR_SID), now + 15 * 60 * 1000);
            const c0 = await sessionCookie({
                ...ADMIN,
                // A 30 min administrator token with 4 min left: live, inside the refresh skew.
                access_token: mint({
                    sid: ADMIN_SID,
                    iat: inSeconds(-26 * 60),
                    exp: inSeconds(4 * 60),
                }),
                refresh_token: "refresh-admin-1",
                expires_at: now + 4 * 60 * 1000,
                last_validated: now - 10_000,
                // An expired delegation: the step refreshes the near bearer, then stops with it.
                imp_access_token: delegatedToken(),
                imp_expires_at: now - 1_000,
                imp_handoff_floor: now - 60_000,
                impersonated_user_id: "target-1",
            });
            const handoff = await sealSessionHandoff(
                kind,
                kind === "activeOrg"
                    ? {
                          access_token: pairAccess,
                          refresh_token: pairRefresh,
                          expires_in: 1800,
                          sid: SUCCESSOR_SID,
                          user: { org_id: "org-2", role: "member" },
                      }
                    : {
                          access_token: pairAccess,
                          refresh_token: pairRefresh,
                          org_id: "org-2",
                          role: "owner",
                          expires_in: 1800,
                      },
                "admin-1",
            );
            const { csrfToken, csrfCookie } = await csrfFor(c0);
            const res = await POST(
                new NextRequest(`${ORIGIN}/api/auth/session`, {
                    method: "POST",
                    headers: { cookie: `${c0}; ${csrfCookie}`, "content-type": "application/json" },
                    body: JSON.stringify({ csrfToken, data: { sessionHandoff: handoff } }),
                }),
            );
            const answer = (await res.json()) as { user?: { id?: string } } | null;
            expect(
                { answered: answer?.user?.id ?? "none", pairCalls },
                "PAIR-REF-EARLY the refused destination names no user and no Ops call carries the pair",
            ).toEqual({ answered: "none", pairCalls: [] });
        },
    );
});
