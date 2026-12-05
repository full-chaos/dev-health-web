/**
 * CHAOS-14908: a burst of session reads inside the refresh lead must not end the session. auth-service
 * replays a consumed refresh credential only within 30 s AND while its successor is unused (ops
 * internal/auth/session/store.go Exchange); any other presentation is reuse: the family and the session
 * are revoked. With an access token lifetime equal to web's 5 min refresh lead, every new pair is
 * refresh-eligible at once, so a read that arrives late with the first credential, after a later read
 * rotated its successor, is reuse.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { ISSUER, discoveryResponse, inSeconds, keysResponse, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-14908-burst-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const BACKEND = "http://backend.test";
const GRACE_MS = 30_000;

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", BACKEND);
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);

/** auth-service's refresh store, with the real grace rule. */
const store = {
    lifetimeS: 300,
    seq: 0,
    revoked: false,
    reuse: 0,
    presented: [] as string[],
    creds: new Map<string, { consumedAt?: number; successor?: string }>(),
};

function pairAnswer(refresh: string): Response {
    // exp - iat = the lifetime exactly (web refuses a token longer than the 60 min ceiling).
    const iat = inSeconds(0);
    const exp = iat + store.lifetimeS;
    return new Response(
        JSON.stringify({
            access_token: mint({ iat, exp }),
            refresh_token: refresh,
            expires_in: store.lifetimeS,
            session_access_token: mint({ aud: "auth-service", iat, exp }),
            user: {
                id: "user-1",
                email: "u@example.test",
                org_id: "org-1",
                role: "member",
                is_superuser: false,
            },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
    );
}

const refused = () =>
    new Response(JSON.stringify({ detail: "refresh credential reuse" }), {
        status: 401,
        headers: { "content-type": "application/json" },
    });

function exchange(presented: string): Response {
    store.presented.push(presented);
    const cred = store.creds.get(presented);
    if (store.revoked || cred === undefined) return refused();
    const now = Date.now();
    if (cred.consumedAt === undefined) {
        store.seq += 1;
        const next = `dhr1_${store.seq}`;
        store.creds.set(next, {});
        cred.consumedAt = now;
        cred.successor = next;
        return pairAnswer(next);
    }
    const successor = store.creds.get(cred.successor!)!;
    if (now - cred.consumedAt <= GRACE_MS && successor.consumedAt === undefined) {
        return pairAnswer(cred.successor!);
    }
    store.revoked = true;
    store.reuse += 1;
    return refused();
}

const backend = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === `${ISSUER}/.well-known/openid-configuration`) return discoveryResponse();
    if (url === `${ISSUER}/.well-known/jwks.json`) return keysResponse();
    if (url === `${BACKEND}/api/v1/auth/refresh`) {
        const { refresh_token } = JSON.parse(String(init?.body)) as { refresh_token: string };
        // A real exchange takes time: parallel reads overlap it, as on the wire.
        await new Promise((r) => setTimeout(r, 20));
        return exchange(refresh_token);
    }
    throw new Error(`unexpected fetch ${url}`);
});

type Route = (req: NextRequest) => Promise<Response>;
let GET: Route;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET } = (await import("../route")) as unknown as { GET: Route });
}, 120_000);

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    store.seq = 0;
    store.revoked = false;
    store.reuse = 0;
    store.presented = [];
    store.creds = new Map([["dhr1_0", {}]]);
});

/** The signed-in cookie: credential dhr1_0, a pair of the store's lifetime 60 s from its expiry (refresh-eligible). */
async function signedIn(): Promise<string> {
    const expS = Math.floor(Date.now() / 1000) + 60;
    return cookieWith(accessToken(expS - store.lifetimeS, store.lifetimeS), expS * 1000);
}

function written(res: Response): string | undefined {
    return res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith(`${COOKIE}=`));
}

async function read(cookie: string, get: Route = GET) {
    const res = await get(new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie } }));
    const body = (await res.json()) as { user?: { id?: string }; error?: string } | null;
    return { user: body?.user?.id, error: body?.error, written: written(res) };
}

describe("a burst of session reads inside the refresh lead (CHAOS-14908)", () => {
    it.each([
        ["venue: lifetime 5 min = the refresh lead", 300],
        ["prod: lifetime 60 min", 3600],
    ] as const)(
        "C1 %s: a read arriving late with the first credential after a later read rotated its successor ends nothing",
        async (_name, lifetimeS) => {
            store.lifetimeS = lifetimeS;
            const c0 = await signedIn();
            let jar = c0;
            const a = await read(c0);
            jar = a.written ?? jar;
            const beforeB = store.presented.length;
            const b = await read(jar);
            jar = b.written ?? jar;
            const bCalls = store.presented.length - beforeB;
            const late = await read(c0);
            jar = late.written ?? jar;
            const after = await read(jar);
            expect(store.presented[0], "read A refreshed").toBe("dhr1_0");
            expect(
                { a: a.user, b: b.user, late: late.user, after: after.user },
                "every read names the user",
            ).toEqual({ a: "user-1", b: "user-1", late: "user-1", after: "user-1" });
            expect(
                { a: a.error, b: b.error, late: late.error, after: after.error },
                "no read carries a session error",
            ).toEqual({ a: undefined, b: undefined, late: undefined, after: undefined });
            expect(store.reuse, "no refresh credential reuse (family revoked)").toBe(0);
            expect(bCalls, "read B (a just-rotated pair) makes no refresh call").toBe(0);
        },
    );

    it("C3 (control) N parallel reads in one instance make one backend refresh", async () => {
        store.lifetimeS = 300;
        const c0 = await signedIn();
        const reads = await Promise.all(Array.from({ length: 6 }, () => read(c0)));
        expect(reads.map((r) => r.user)).toEqual(Array(6).fill("user-1"));
        expect(store.presented).toEqual(["dhr1_0"]);
        expect(store.reuse).toBe(0);
    });
});

/** An access token with the given iat and lifetime: only its payload is read for the refresh decision. */
function accessToken(iatS: number, lifetimeS: number): string {
    const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
    return `${b64({ alg: "EdDSA", typ: "at+jwt", kid: "kid-1" })}.${b64({ iss: ISSUER, iat: iatS, exp: iatS + lifetimeS })}.sig`;
}

async function cookieWith(access: string, expiresAt: number): Promise<string> {
    const value = await encode({
        secret: SECRET,
        salt: COOKIE,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            access_token: access,
            refresh_token: "dhr1_0",
            expires_at: expiresAt,
            last_validated: Date.now(),
        },
    });
    return `${COOKIE}=${value}`;
}

describe("the refresh skew is min(5 min, lifetime / 2) (CHAOS-14908)", () => {
    it.each([
        [300, 10, false],
        [300, 160, true],
        [360, 70, false],
        [360, 190, true],
        [600, 290, false],
        [600, 310, true],
        [3600, 3290, false],
        [3600, 3310, true],
    ] as const)(
        "lifetime %i s, pair %i s old: refreshes = %s",
        async (lifetimeS, ageS, wantRefresh) => {
            store.lifetimeS = lifetimeS;
            const iatS = Math.floor(Date.now() / 1000) - ageS;
            await read(await cookieWith(accessToken(iatS, lifetimeS), (iatS + lifetimeS) * 1000));
            expect(store.presented.length > 0).toBe(wantRefresh);
        },
    );

    it.each([
        [290, true],
        [310, false],
    ] as const)(
        "an access token without a readable iat keeps the 5 min skew: %i s to expiry refreshes = %s",
        async (toExpiryS, wantRefresh) => {
            store.lifetimeS = 3600;
            await read(await cookieWith("opaque-access-token", Date.now() + toExpiryS * 1000));
            expect(store.presented.length > 0).toBe(wantRefresh);
        },
    );
});
