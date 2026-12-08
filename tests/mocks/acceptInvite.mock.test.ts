import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

const { valkey } = vi.hoisted(() => ({ valkey: { current: undefined as unknown } }));
vi.mock("@/lib/redis", () => ({ getRedis: async () => valkey.current }));
vi.mock("@/lib/auth", () => ({
    auth: vi.fn(),
    sealSessionHandoff: vi.fn(),
    forgetOwnImpersonationStatus: vi.fn(),
}));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://ops.example.test" }));
vi.mock("@/lib/logger", () => {
    const noop = () => undefined;
    const child = () => ({ info: noop, warn: noop, error: noop, debug: noop, child });
    return { logger: { ...child(), child } };
});

import { auth, sealSessionHandoff } from "@/lib/auth";
import { readAnswerTokens, resetKeySetCacheForTests } from "@/lib/authServiceWire";
import { supersedeValkey, supersededKey } from "@/test/supersedeValkey";
import { handlers } from "./handlers";
import {
    MOCK_ISSUER,
    mockAccessToken,
    mockDiscovery,
    mockJwks,
    mockPrincipal,
    mockSessionToken,
} from "./mockTokens";

// CHAOS-15077: the accept mock answers like go-api: it needs the verified caller, the invite is for one
// account and is consumed by a success, and the pair it issues is a new session in the invited org.
const OPS = "http://ops.example.test";
const ACCEPT = `${OPS}/api/v1/auth/accept-invite`;
const RESET = `${OPS}/api/v1/auth/onboarding/reset`;
const INVITE = "e2e-invite-ok";
const CFG = { issuer: MOCK_ISSUER, backendUrl: OPS };

const mockServer = setupServer(
    http.get(`${MOCK_ISSUER}/.well-known/openid-configuration`, () =>
        HttpResponse.json(mockDiscovery()),
    ),
    http.get(`${MOCK_ISSUER}/.well-known/jwks.json`, () => HttpResponse.json(mockJwks())),
    ...handlers,
);

type Pair = { access_token: string; session_access_token: string; refresh_token: string };

// The pair a real sign-in answer carries, so a cell cannot assemble a pair the mock never issues.
async function signIn(email: string, password: string): Promise<Pair> {
    const answer = await fetch(`${OPS}/api/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
    });
    expect(answer.status, email).toBe(200);
    return (await answer.json()) as Pair;
}
const orglessLogin = () => signIn("newuser@example.com", "password123");
const adminLogin = () => signIn("admin@devhealth.example", "devhealth123");
const memberLogin = () => signIn("member@example.com", "password123");

const bearerOf = (pair: { access_token: string }) => `Bearer ${pair.access_token}`;

function post(authorization: string | undefined, token = INVITE) {
    return fetch(ACCEPT, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            ...(authorization === undefined ? {} : { Authorization: authorization }),
        },
        body: JSON.stringify({ token }),
    });
}

const readPair = (pair: { access_token: string; session_access_token: string }) =>
    readAnswerTokens(
        { accessToken: pair.access_token, sessionAccessToken: pair.session_access_token },
        CFG,
        "login",
    );

const withBadSignature = (token: string) => {
    const [header, payload] = token.split(".");
    return `${header}.${payload}.${Buffer.alloc(64).toString("base64url")}`;
};

beforeAll(() => mockServer.listen({ onUnhandledRequest: "error" }));
afterAll(() => mockServer.close());
beforeEach(async () => {
    vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", MOCK_ISSUER);
    resetKeySetCacheForTests();
    await fetch(RESET, { method: "POST" });
});
afterEach(() => {
    mockServer.resetHandlers();
    vi.unstubAllEnvs();
});

describe("the accept-invite mock", () => {
    it("needs a verified bearer: every unverifiable one is 401 and consumes nothing", async () => {
        const login = await orglessLogin();
        const now = Math.floor(Date.now() / 1000);
        const refused: Record<string, string | undefined> = {
            none: undefined,
            malformed: "Bearer nope",
            expired: `Bearer ${mockAccessToken("orgless", { now: now - 7200 })}`,
            "not yet valid": `Bearer ${mockAccessToken("orgless", { now: now + 60 })}`,
            "unknown key": `Bearer ${mockAccessToken("orgless", { kid: "mock-unknown-kid" })}`,
            "wrong signature": `Bearer ${withBadSignature(mockAccessToken("orgless"))}`,
            "wrong audience": `Bearer ${mockSessionToken("orgless")}`,
        };
        for (const [name, authorization] of Object.entries(refused)) {
            expect((await post(authorization)).status, name).toBe(401);
        }
        expect((await post(bearerOf(login))).status).toBe(200);
    });

    it("answers 401 to an empty request: the bearer is read before the body", async () => {
        const answer = await fetch(ACCEPT, { method: "POST" });
        expect(answer.status).toBe(401);
    });

    it("is for the orgless sign-in account: the admin and the member sign-ins are refused", async () => {
        for (const login of [await adminLogin(), await memberLogin()]) {
            const answer = await post(bearerOf(login));
            expect(answer.status).toBe(403);
            expect(await answer.json()).toEqual({ detail: { message: "invite_email_mismatch" } });
        }
        expect((await post(bearerOf(await orglessLogin()))).status).toBe(200);
    });

    it("issues a new session in the invited org, not the sign-in pair", async () => {
        const login = await orglessLogin();
        const answer = await post(bearerOf(login));
        expect(answer.status).toBe(200);
        const body = (await answer.json()) as Pair & { org_id: string };
        expect(body.org_id).toBe("org-e2e");
        expect(body.refresh_token).toBe("mock-invited-refresh-token-e2e");
        expect(body.refresh_token).not.toBe(login.refresh_token);

        const issued = await readPair(body);
        const before = await readPair(login);
        expect(issued).toMatchObject({
            ok: true,
            sub: mockPrincipal("invited").sub,
            sid: mockPrincipal("invited").sid,
        });
        expect(before).toMatchObject({
            ok: true,
            sub: mockPrincipal("orgless").sub,
            sid: mockPrincipal("orgless").sid,
        });
    });

    it("is consumed by a success: any later accept is the refusal of a used invite", async () => {
        const login = await orglessLogin();
        const first = await post(bearerOf(login));
        expect(first.status).toBe(200);
        const issued = (await first.json()) as Pair;
        for (const bearer of [bearerOf(login), bearerOf(issued), bearerOf(await adminLogin())]) {
            const again = await post(bearer);
            expect(again.status).toBe(400);
            expect(await again.json()).toEqual({
                detail: { message: "Invalid or expired invite" },
            });
        }
    });

    it("accepts a fresh invite from the access token of a refresh, first and rotated credential", async () => {
        let credential = (await orglessLogin()).refresh_token;
        for (const round of ["first", "rotated"]) {
            await fetch(RESET, { method: "POST" });
            const refreshed = await fetch(`${OPS}/api/v1/auth/refresh`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ refresh_token: credential }),
            });
            expect(refreshed.status, round).toBe(200);
            const pair = (await refreshed.json()) as Pair;
            expect((await post(bearerOf(pair))).status, round).toBe(200);
            expect(await readPair(pair), round).toMatchObject({
                ok: true,
                sub: mockPrincipal("orgless").sub,
                session: { kind: "ok" },
            });
            credential = pair.refresh_token;
        }
    });

    it("is open again after the onboarding reset", async () => {
        const login = await orglessLogin();
        expect((await post(bearerOf(login))).status).toBe(200);
        expect((await post(bearerOf(login))).status).toBe(400);
        await fetch(RESET, { method: "POST" });
        expect((await post(bearerOf(login))).status).toBe(200);
    });

    it("refreshes the invited credential as the same account, in its own session", async () => {
        const login = await orglessLogin();
        const issued = (await (await post(bearerOf(login))).json()) as Pair;
        let credential = issued.refresh_token;
        for (const round of ["first", "rotated"]) {
            const answer = await fetch(`${OPS}/api/v1/auth/refresh`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ refresh_token: credential }),
            });
            expect(answer.status, round).toBe(200);
            const body = (await answer.json()) as Pair & {
                user: { id: string; email: string; org_id: string };
            };
            expect(body.user, round).toMatchObject({
                id: "e2e-user-new",
                email: "newuser@example.com",
                org_id: "org-e2e",
            });
            expect(await readPair(body), round).toMatchObject({
                ok: true,
                sub: mockPrincipal("invited").sub,
                sid: mockPrincipal("invited").sid,
            });
            if (round === "first") expect(body.refresh_token).not.toBe(credential);
            credential = body.refresh_token;
        }
    });
});

describe("acceptInvite against the accept mock", () => {
    let fake = supersedeValkey();

    async function accept(login: { access_token: string }) {
        vi.mocked(auth).mockResolvedValue({
            access_token: login.access_token,
            user: { id: "user-1" },
            expires: "2099-01-01T00:00:00.000Z",
        } as never);
        const { acceptInvite } = await import("@/lib/onboarding/acceptInvite");
        return acceptInvite(INVITE);
    }

    beforeEach(() => {
        fake = supersedeValkey();
        valkey.current = fake.client;
        vi.mocked(sealSessionHandoff).mockReset();
        vi.mocked(sealSessionHandoff).mockResolvedValue("sealed-handoff");
    });

    it("hands over the invited org's session once, and marks only the sign-in session", async () => {
        const login = await orglessLogin();
        expect(await accept(login)).toEqual({
            ok: true,
            orgId: "org-e2e",
            sessionHandoff: "sealed-handoff",
        });
        const sealed = vi.mocked(sealSessionHandoff).mock.calls[0][1] as unknown as Record<
            string,
            unknown
        >;
        expect(sealed).toMatchObject({
            refresh_token: "mock-invited-refresh-token-e2e",
            user: { org_id: "org-e2e", role: "member" },
            sid: mockPrincipal("invited").sid,
        });
        expect(sealed.access_token).toEqual(expect.any(String));
        expect(sealed.session_access_token).toEqual(expect.any(String));
        expect(sealed.access_exp).toEqual(expect.any(Number));
        expect(sealed.session_exp).toBe(sealed.access_exp);
        expect(
            [...fake.store.keys()].filter((key) => key.startsWith("web:session-superseded:")),
        ).toEqual([supersededKey(mockPrincipal("orgless").sid)]);

        vi.mocked(sealSessionHandoff).mockClear();
        expect(await accept(login)).toEqual({ ok: false, reason: "expired" });
        expect(sealSessionHandoff).not.toHaveBeenCalled();
    });

    it("another account is refused as the wrong account", async () => {
        for (const login of [await adminLogin(), await memberLogin()]) {
            expect(await accept(login)).toEqual({ ok: false, reason: "wrong_account" });
        }
        expect(sealSessionHandoff).not.toHaveBeenCalled();
    });
});
