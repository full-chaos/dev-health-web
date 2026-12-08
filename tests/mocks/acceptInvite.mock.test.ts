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
import { supersedeValkey } from "@/test/supersedeValkey";
import { handlers } from "./handlers";
import {
    MOCK_ISSUER,
    MOCK_ORGLESS_SID,
    mockAccessToken,
    mockDiscovery,
    mockJwks,
    mockPair,
} from "./mockTokens";

// CHAOS-15077: the accept mock answers like go-api: it needs the verified caller, the invite is for one
// account and is consumed by a success, and the pair it issues is a new session in the invited org.
const ACCEPT = "http://ops.example.test/api/v1/auth/accept-invite";
const RESET = "http://ops.example.test/api/v1/auth/onboarding/reset";
const INVITE = "e2e-invite-ok";

const mockServer = setupServer(
    http.get(`${MOCK_ISSUER}/.well-known/openid-configuration`, () =>
        HttpResponse.json(mockDiscovery()),
    ),
    http.get(`${MOCK_ISSUER}/.well-known/jwks.json`, () => HttpResponse.json(mockJwks())),
    ...handlers,
);

const bearerOf = (who: "admin" | "member") => `Bearer ${mockPair(who).access_token}`;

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
    it("needs a verified bearer: none, malformed, expired and another key's are all 401", async () => {
        const expired = mockAccessToken("admin", { now: Math.floor(Date.now() / 1000) - 7200 });
        const forged = mockAccessToken("admin", { kid: "mock-unknown-kid" });
        for (const authorization of [
            undefined,
            "Bearer nope",
            `Bearer ${expired}`,
            `Bearer ${forged}`,
        ]) {
            const answer = await post(authorization);
            expect(answer.status, String(authorization)).toBe(401);
        }
    });

    it("is for the orgless sign-in account: another account's bearer is refused", async () => {
        const answer = await post(bearerOf("member"));
        expect(answer.status).toBe(403);
        expect(await answer.json()).toEqual({ detail: { message: "invite_email_mismatch" } });
    });

    it("issues a new session in the invited org, not the sign-in pair", async () => {
        const answer = await post(bearerOf("admin"));
        expect(answer.status).toBe(200);
        const body = (await answer.json()) as Record<string, string>;
        expect(body.org_id).toBe("org-e2e");
        expect(body.refresh_token).not.toBe("mock-newuser-refresh-token-e2e");
        expect(body.refresh_token).not.toBe("mock-refresh-token-e2e");
        const read = await readAnswerTokens(
            { accessToken: body.access_token, sessionAccessToken: body.session_access_token },
            { issuer: MOCK_ISSUER, backendUrl: "http://ops.example.test" },
            "accept_invite",
        );
        expect(read).toMatchObject({ ok: true, session: { kind: "ok" } });
        expect(read.ok && read.sid).toMatch(/^ses_/);
        expect(read.ok && read.sid).not.toBe(MOCK_ORGLESS_SID);
        const signIn = await readAnswerTokens(
            {
                accessToken: mockPair("admin").access_token,
                sessionAccessToken: mockPair("admin").session_access_token,
            },
            { issuer: MOCK_ISSUER, backendUrl: "http://ops.example.test" },
            "login",
        );
        expect(signIn.ok && signIn.sid).toBe(MOCK_ORGLESS_SID);
    });

    it("is consumed by a success: the second accept is the refusal of a used invite", async () => {
        expect((await post(bearerOf("admin"))).status).toBe(200);
        const second = await post(bearerOf("admin"));
        expect(second.status).toBe(400);
        expect(await second.json()).toEqual({ detail: { message: "Invalid or expired invite" } });
    });

    it("is open again after the onboarding reset", async () => {
        expect((await post(bearerOf("admin"))).status).toBe(200);
        await fetch(RESET, { method: "POST" });
        expect((await post(bearerOf("admin"))).status).toBe(200);
    });
});

describe("acceptInvite against the accept mock", () => {
    async function accept(access: string) {
        vi.mocked(auth).mockResolvedValue({
            access_token: access,
            user: { id: "user-1" },
            expires: "2099-01-01T00:00:00.000Z",
        } as never);
        const { acceptInvite } = await import("@/lib/onboarding/acceptInvite");
        return acceptInvite(INVITE);
    }

    beforeEach(() => {
        valkey.current = supersedeValkey().client;
        vi.mocked(sealSessionHandoff).mockReset();
        vi.mocked(sealSessionHandoff).mockResolvedValue("sealed-handoff");
    });

    it("hands over the invited org's session once; the second accept is expired", async () => {
        const orgless = mockPair("admin").access_token;
        expect(await accept(orgless)).toEqual({
            ok: true,
            orgId: "org-e2e",
            sessionHandoff: "sealed-handoff",
        });
        const sealed = vi.mocked(sealSessionHandoff).mock.calls[0][1] as unknown as {
            sid: string;
            refresh_token: string;
            user: { org_id: string };
        };
        expect(sealed.sid).not.toBe(MOCK_ORGLESS_SID);
        expect(sealed.refresh_token).toBe("mock-invited-refresh-token-e2e");
        expect(sealed.user.org_id).toBe("org-e2e");

        vi.mocked(sealSessionHandoff).mockClear();
        expect(await accept(orgless)).toEqual({ ok: false, reason: "expired" });
        expect(sealSessionHandoff).not.toHaveBeenCalled();
    });

    it("another account is refused as the wrong account", async () => {
        expect(await accept(mockPair("member").access_token)).toEqual({
            ok: false,
            reason: "wrong_account",
        });
        expect(sealSessionHandoff).not.toHaveBeenCalled();
    });
});
