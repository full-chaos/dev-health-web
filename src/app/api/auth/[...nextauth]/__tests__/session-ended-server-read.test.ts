/**
 * CHAOS-14947: a server read of a signed-out session names no user. A server read is auth() with no request (RSC pages and
 * guards, requireSession, the public /auth/signin page and the change-password / switch-org / organizations route handlers): it
 * reads the cookie through next/headers, outside any session read scope. The sign-out record (CHAOS-14892, sessionEnded.ts)
 * must be asked there too, as on the HTTP route and the proxy read. Fail open stays: an unknown answer is "not ended", with one
 * WARN per process window that carries the count of unknown checks (D6465: unavailable_checks, a number only).
 * Real path: next-auth's own server read (lib/index.js getSession, Auth.js session action, the jwt callback with its guards);
 * edges stubbed: next/headers (the request cookie), @/lib/redis (the Valkey edge), fetch (Ops; not called).
 */
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { processMemo } from "@/lib/processMemo";
import { ENDED_TTL_SECONDS } from "@/lib/sessionEnded";
import { ISSUER, inSeconds, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-14947-server-read-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const SID = "ses_SSSSSSSSSSSSSSSSSSSSSQ";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

// The RSC request edge: next-auth's server read takes the cookie from next/headers (it decides nothing).
const request = vi.hoisted(() => ({ cookie: "" }));
vi.mock("next/headers", () => ({
    headers: async () => new Headers(request.cookie ? { cookie: request.cookie } : {}),
    cookies: async () => ({ get: () => undefined, getAll: () => [] }),
}));

const valkey = vi.hoisted(() => ({
    mode: "ok" as "ok" | "none" | "throw" | "hang",
    store: new Map<string, number>(),
    endedChecks: [] as string[],
    clients: 0,
}));
vi.mock("@/lib/redis", () => {
    const client = {
        async set(key: string, _value: string, _ex: string, seconds: number) {
            valkey.store.set(key, Date.now() + seconds * 1000);
            return "OK";
        },
        async exists(key: string) {
            if (key.startsWith("web:session-ended:")) valkey.endedChecks.push(key);
            if (valkey.mode === "throw") throw new Error("valkey down");
            if (valkey.mode === "hang") return new Promise(() => undefined);
            return (valkey.store.get(key) ?? 0) > Date.now() ? 1 : 0;
        },
    };
    return {
        getRedis: async () => {
            valkey.clients += 1;
            return valkey.mode === "none" ? null : client;
        },
    };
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
let auth: typeof import("@/lib/auth").auth;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET } = (await import("../route")) as unknown as { GET: Route });
    ({ auth } = await import("@/lib/auth"));
}, 120_000);

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    valkey.mode = "ok";
    valkey.store.clear();
    valkey.endedChecks = [];
    valkey.clients = 0;
    request.cookie = "";
    backend.mockReset();
    warnCalls.length = 0;
    // The sign-out record warning window lives per process (src/lib/sessionEnded.ts).
    const memo = processMemo<number>("sessionEndedWarn");
    memo.delete("lastWarnAt");
    memo.delete("unavailableChecks");
});

afterEach(() => {
    vi.useRealTimers();
});

const endedKey = (sid: string) =>
    `web:session-ended:${createHash("sha256").update(sid).digest("hex")}`;

let serial = 0;
/** A signed-in, validated-now cookie (no refresh, no validation call, not a superuser: no status read). */
async function cookie(extra: Record<string, unknown> = {}): Promise<string> {
    serial += 1;
    const now = Date.now();
    const value = await encode({
        secret: SECRET,
        salt: COOKIE,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            access_token: mint({
                sid: SID,
                exp: inSeconds(1800),
                sub: `prn_${String(serial).padStart(22, "A")}`,
            }),
            refresh_token: "refresh-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now,
            ...extra,
        },
    });
    return `${COOKIE}=${value}`;
}

/** The server read: auth() with no request, the cookie on the RSC request edge. */
async function serverRead(c: string) {
    request.cookie = c;
    return auth();
}
const markEnded = () => valkey.store.set(endedKey(SID), Date.now() + ENDED_TTL_SECONDS * 1000);
const unavailableWarns = () =>
    warnCalls.filter((args) => args[1] === "session sign-out record unavailable");
const countOf = (args: unknown[]) =>
    (args[0] as { unavailable_checks?: unknown }).unavailable_checks;

describe("controls", () => {
    it("SR-C1: a server read of an unmarked session names the user (the cookie reaches the server read)", async () => {
        const session = await serverRead(await cookie());
        expect(session?.user?.id).toBe("user-1");
        expect(backend).not.toHaveBeenCalled();
    });

    it("SR-C2: the proxy read of the marked session names no user (the guard on the client path)", async () => {
        markEnded();
        const session = await auth({
            request: new Request(`${ORIGIN}/dashboard`, { headers: { cookie: await cookie() } }),
        });
        expect(session).toBeNull();
    });
});

describe("SR-1: a server read of a signed-out session", () => {
    it("SR-1: auth() with no request of a marked session names no user", async () => {
        markEnded();
        const session = await serverRead(await cookie());
        expect(session).toBeNull();
    });
});

describe("ADD-1: the cost of the server read (one bounded EXISTS per call, no result memo)", () => {
    it("SR-COST-1: one server read asks the sign-out record exactly once, by the hashed sid", async () => {
        await serverRead(await cookie());
        expect(valkey.endedChecks).toEqual([endedKey(SID)]);
    });

    it("SR-COST-2: two server reads ask twice (no memo: React cache() is a pass-through under vitest)", async () => {
        const c = await cookie();
        await serverRead(c);
        await serverRead(c);
        expect(valkey.endedChecks.length).toBe(2);
    });
});

describe("ADD-2: no session, no Valkey call", () => {
    it("SR-ANON: a server read with no session cookie (the anonymous /auth/signin render) calls Valkey 0 times", async () => {
        const session = await serverRead("");
        expect(session).toBeNull();
        expect(valkey.clients).toBe(0);
        expect(valkey.endedChecks).toEqual([]);
    });

    it("SR-NOSID: a session whose access token carries no sid is served and calls Valkey 0 times", async () => {
        const session = await serverRead(
            await cookie({ access_token: "opaque-access-without-sid" }),
        );
        expect(session?.user?.id).toBe("user-1");
        expect(valkey.clients).toBe(0);
    });
});

describe("ADD-3: Valkey down or slow: fail open, one WARN per window with the unknown-check count", () => {
    it("SR-DOWN-1: no Valkey client: the server read names the user and one WARN carries unavailable_checks 1", async () => {
        valkey.mode = "none";
        const session = await serverRead(await cookie());
        expect(session?.user?.id).toBe("user-1");
        const warns = unavailableWarns();
        expect(warns.length).toBe(1);
        expect(warns[0][0]).toMatchObject({
            module: "session-ended",
            operation: "check",
            reason: "no_client",
        });
        expect(countOf(warns[0])).toBe(1);
    });

    it("SR-SLOW: a hanging EXISTS: the read is served after the 250 ms bound, with one WARN reason timeout", async () => {
        valkey.mode = "hang";
        const started = performance.now();
        const session = await serverRead(await cookie());
        const elapsed = performance.now() - started;
        expect(session?.user?.id).toBe("user-1");
        expect(elapsed).toBeGreaterThanOrEqual(240);
        expect(elapsed).toBeLessThan(2_000);
        const warns = unavailableWarns();
        expect(warns.length).toBe(1);
        expect(warns[0][0]).toMatchObject({ operation: "check", reason: "timeout" });
    });

    it("SR-CNT-1: N unknown answers in one window print exactly one WARN (the first, count 1); the next window's WARN counts N; a known answer adds 0", async () => {
        const t0 = Date.now();
        const read = async () =>
            GET(
                new NextRequest(`${ORIGIN}/api/auth/session`, {
                    headers: { cookie: await cookie() },
                }),
            );
        valkey.mode = "throw";
        vi.useFakeTimers({ now: t0, toFake: ["Date"] });
        await read();
        vi.useFakeTimers({ now: t0 + 10_000, toFake: ["Date"] });
        await read();
        valkey.mode = "ok";
        await read(); // a known answer
        valkey.mode = "throw";
        vi.useFakeTimers({ now: t0 + 20_000, toFake: ["Date"] });
        await read();
        expect(unavailableWarns().length, "one WARN in the first window").toBe(1);
        expect(countOf(unavailableWarns()[0]), "the first WARN carries its own count").toBe(1);
        vi.useFakeTimers({ now: t0 + 61_000, toFake: ["Date"] });
        await read();
        const warns = unavailableWarns();
        expect(warns.length, "the next window prints one more WARN").toBe(2);
        expect(
            countOf(warns[1]),
            "2 suppressed unknown checks + this one; the known answer adds 0",
        ).toBe(3);
        expect(typeof countOf(warns[1]), "a number only").toBe("number");
    });
});
