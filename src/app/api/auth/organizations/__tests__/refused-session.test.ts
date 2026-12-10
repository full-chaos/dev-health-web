/**
 * CHAOS-14956: a validation refusal is kept server-side. A server read (auth() with no request: the organizations route) that
 * refuses the session cannot write a cookie: the browser keeps the pre-refusal cookie. Its next read must still be refused,
 * on any pod, even when the backend answers that read transiently (a 503 keeps a session). The refusal is recorded by the
 * hashed sid of the access token (CHAOS-14956, sessionRefused.ts).
 * Real path: the organizations route, next-auth's server read and the jwt callback with its guards; edges stubbed:
 * next/headers (the request cookie), @/lib/redis (the Valkey edge), fetch (Ops).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";

import { ISSUER, inSeconds, mint } from "@/test/eddsaAnswer";

const SECRET = "chaos-14956-organizations-refused-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const USER_SID = "ses_UUUUUUUUUUUUUUUUUUUUUQ";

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

// The Valkey edge: SET with EX and EXISTS, expiry on the clock.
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

const backend = vi.fn();
let GET: () => Promise<Response>;
let resetValidationMemoForTests: () => void;

beforeAll(async () => {
    vi.stubGlobal("fetch", backend);
    ({ GET } = await import("../route"));
    ({ resetValidationMemoForTests } = await import("@/lib/authValidationMemo"));
}, 120_000);

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    valkey.store.clear();
    backend.mockReset();
    request.cookie = "";
    resetValidationMemoForTests();
});

const json = (body: unknown, code: number) =>
    new Response(JSON.stringify(body), {
        status: code,
        headers: { "content-type": "application/json" },
    });
const paths = () => backend.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname);

/** A member (no status read) whose validation is due. */
async function preRefusalCookie(): Promise<string> {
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
            access_token: mint({ sid: USER_SID, exp: inSeconds(1800) }),
            refresh_token: "refresh-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now - 61_000,
        },
    });
    return `${COOKIE}=${value}`;
}

describe("CHAOS-14956: a refusal computed by a server read is kept server-side", () => {
    it("OR-RED: a cookie refused by an organizations read is refused on the next organizations read (the 401 wrote no cookie)", async () => {
        // The backend refuses the session once, then is flaky (every later validate answers 503).
        let validates = 0;
        backend.mockImplementation(async (input: RequestInfo | URL) => {
            const path = new URL(String(input)).pathname;
            if (path === "/api/v1/auth/validate") {
                validates += 1;
                return validates === 1
                    ? json({ detail: "refused" }, 401)
                    : json({ detail: "unavailable" }, 503);
            }
            if (path === "/api/v1/auth/me/organizations") {
                return json(
                    { active_org_id: "org-1", organizations: [{ id: "org-1", name: "Org 1" }] },
                    200,
                );
            }
            throw new Error(`unexpected call ${path}`);
        });
        request.cookie = await preRefusalCookie();

        const first = await GET();
        expect(
            { status: first.status, setCookie: first.headers.getSetCookie().length },
            "control: the refusing server read answers 401 and writes no cookie",
        ).toEqual({ status: 401, setCookie: 0 });

        // The browser still holds the pre-refusal cookie; the next read lands on another pod.
        resetValidationMemoForTests();
        backend.mockClear();
        const second = await GET();
        expect(
            { status: second.status, orgCall: paths().includes("/api/v1/auth/me/organizations") },
            "OR the next organizations read of the refused cookie is refused, with no Ops call with its bearer",
        ).toEqual({ status: 401, orgCall: false });
    });
});
