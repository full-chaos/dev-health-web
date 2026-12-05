/**
 * CHAOS-14946: a session the backend refused ("user_invalid", "refresh_failed") stays ended while it holds a
 * delegated (impersonation) token. A start handoff refused for want of an administrator bearer does not
 * replace the terminal error, and a validation refusal drops the delegated token with the administrator's.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

import { ISSUER, inSeconds, mint } from "@/test/eddsaAnswer";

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
const valkey = vi.hoisted(() => ({ store: new Map<string, number>() }));
vi.mock("@/lib/redis", () => {
    const client = {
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
});
