import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Session } from "next-auth";

vi.mock("@/lib/auth", () => ({
    auth: vi.fn(),
}));

vi.mock("@/lib/origin", () => ({
    getBackendUrl: vi.fn(() => "http://localhost:8000"),
}));

vi.mock("@/lib/logger", () => ({
    logger: {
        child: vi.fn(() => ({
            info: vi.fn(),
        })),
    },
}));

vi.mock("@/lib/rate-limit", () => ({
    checkRateLimit: vi.fn(),
}));

import { auth } from "@/lib/auth";
import { checkRateLimit } from "@/lib/rate-limit";
import { shouldProxyToOps } from "@/lib/proxyRouting";
import { isPublicPath, sanitizeCallbackUrl, proxy } from "@/proxy";

const mockCheckRateLimit = vi.mocked(checkRateLimit);

beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    mockCheckRateLimit.mockResolvedValue({ limited: false, retryAfter: 0 });
});

describe("isPublicPath", () => {
    it("returns true for exact public paths", () => {
        expect(isPublicPath("/")).toBe(true);
        expect(isPublicPath("/pricing")).toBe(true);
        expect(isPublicPath("/privacy")).toBe(true);
        expect(isPublicPath("/terms")).toBe(true);
        expect(isPublicPath("/auth/signin")).toBe(true);
        expect(isPublicPath("/favicon.ico")).toBe(true);
    });

    it("returns false for public paths with appended suffixes", () => {
        expect(isPublicPath("/auth/signin.evil")).toBe(false);
        expect(isPublicPath("/pricing-evil")).toBe(false);
        expect(isPublicPath("/privacy-policy")).toBe(false);
        expect(isPublicPath("/terms-and-conditions")).toBe(false);
        expect(isPublicPath("/healthcheck")).toBe(false);
    });

    it("returns true for prefix public paths with sub-routes", () => {
        expect(isPublicPath("/_next/static/chunk.js")).toBe(true);
        expect(isPublicPath("/api/auth/callback/github")).toBe(true);
        expect(isPublicPath("/api/v1/auth/session")).toBe(true);
        // marketing subroutes are public (buyer landings, pricing, privacy, terms, hub)
        expect(isPublicPath("/marketing")).toBe(true);
        expect(isPublicPath("/marketing/pricing")).toBe(true);
        expect(isPublicPath("/marketing/privacy")).toBe(true);
        expect(isPublicPath("/marketing/terms")).toBe(true);
        expect(isPublicPath("/marketing/vp-engineering")).toBe(true);
        expect(isPublicPath("/marketing/platform-devex")).toBe(true);
        expect(isPublicPath("/marketing/engineering-manager")).toBe(true);
        expect(isPublicPath("/marketing/cto-architecture")).toBe(true);
    });
});

describe("sanitizeCallbackUrl", () => {
    it("rejects absolute and protocol-relative callback URLs", () => {
        expect(sanitizeCallbackUrl("https://evil.example/steal")).toBe("/dashboard");
        expect(sanitizeCallbackUrl("//evil.example/steal")).toBe("/dashboard");
    });

    it("allows relative callback URLs", () => {
        expect(sanitizeCallbackUrl("/dashboard")).toBe("/dashboard");
        expect(sanitizeCallbackUrl("/org/123?tab=settings")).toBe("/org/123?tab=settings");
    });

    // CHAOS-6317: this guard is built from the raw, attacker-influenceable
    // request path + query on EVERY protected route (not just /acr/device).
    // `safeReturnTo` (src/lib/onboarding/returnTo.ts) already hardens the
    // identical threat one hop downstream in post-login-redirect.ts -- this
    // pins that proxy.ts's copy of the check gets the same hardening,
    // not a weaker `startsWith("/")` test.
    it("rejects backslash forms that WHATWG URL parsing treats as a host separator", () => {
        expect(sanitizeCallbackUrl("/\\evil.example/p")).toBe("/dashboard");
        expect(sanitizeCallbackUrl("/\\/evil.example/p")).toBe("/dashboard");
    });

    it("rejects control characters (header/redirect splitting)", () => {
        expect(sanitizeCallbackUrl("/acr/device?user_code=A\r\nSet-Cookie:x=y")).toBe("/dashboard");
        expect(sanitizeCallbackUrl("/acr/device?user_code=A\n")).toBe("/dashboard");
    });
});

describe("org-scoped route guard", () => {
    const mockAuth = vi.mocked(auth);

    const makeRequest = (path: string) => new NextRequest(new URL(path, "http://localhost:3000"));

    const baseUser = { id: "u-1", name: "Test", email: "t@t.com" } as const;

    const superuserNoOrg: Session = {
        access_token: "test-token",
        user: { ...baseUser, is_superuser: true },
        expires: "2099-01-01T00:00:00.000Z",
    };

    const superuserWithOrg: Session = {
        access_token: "test-token",
        user: { ...baseUser, is_superuser: true, org_id: "org-123" },
        expires: "2099-01-01T00:00:00.000Z",
    };

    const regularUserNoOrg: Session = {
        access_token: "test-token",
        user: { ...baseUser, is_superuser: false },
        expires: "2099-01-01T00:00:00.000Z",
    };

    const regularUserWithOrg: Session = {
        access_token: "test-token",
        user: { ...baseUser, is_superuser: false, org_id: "org-123" },
        expires: "2099-01-01T00:00:00.000Z",
    };

    it("allows superuser without org to access /settings", async () => {
        mockAuth.mockResolvedValue(superuserNoOrg);
        const res = await proxy(makeRequest("/settings"));
        expect(res.status).not.toBe(303);
    });

    it("allows regular user without org to access /settings", async () => {
        mockAuth.mockResolvedValue(regularUserNoOrg);
        const res = await proxy(makeRequest("/settings"));
        expect(res.status).not.toBe(303);
    });

    it("allows user with org to access /settings", async () => {
        mockAuth.mockResolvedValue(regularUserWithOrg);
        const res = await proxy(makeRequest("/settings"));
        expect(res.status).not.toBe(303);
    });

    // CHAOS-12303 (r2, r3 on #1663): the ACR callback's URL carries a code, a state and an iss.
    // The page must run and scrub it first, so no auth step may answer in its place.
    const CALLBACK = "/ask-dev/oauth/callback?code=c-1&state=s-1&iss=https%3A%2F%2Facr.example";

    it("lets a signed-out ACR callback render, so the query never goes into a sign-in URL", async () => {
        mockAuth.mockResolvedValue(null);

        const res = await proxy(makeRequest(CALLBACK));

        expect(res.status).not.toBe(303);
        expect(res.headers.get("Location")).toBeNull();
        expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
        expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    });

    it("does not answer an ACR callback with 503 while web auth is slow", async () => {
        mockAuth.mockReturnValue(new Promise(() => undefined) as never);

        const res = await proxy(makeRequest(CALLBACK));

        expect(res.status).not.toBe(503);
        expect(res.headers.get("Location")).toBeNull();
    });

    it("preserves the requested path and query when redirecting to sign in", async () => {
        mockAuth.mockResolvedValue(null);

        const res = await proxy(makeRequest("/settings?tab=integrations"));
        const location = new URL(res.headers.get("Location")!);

        expect(res.status).toBe(303);
        expect(location.pathname).toBe("/auth/signin");
        expect(location.searchParams.get("callbackUrl")).toBe("/settings?tab=integrations");
    });

    // CHAOS-6317: a middleware-issued redirect gets no Cache-Control by
    // default (unlike Next's own page-render 200s, which auto-set
    // no-store) -- pin it explicitly so a shared/intermediary cache can
    // never serve a stale sign-in bounce.
    it("marks the sign-in redirect as non-cacheable", async () => {
        mockAuth.mockResolvedValue(null);

        const res = await proxy(makeRequest("/acr/device?user_code=F6KR8VXX"));

        expect(res.status).toBe(303);
        expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    });

    it("redirects superuser without org from non-exempt path to /superadmin", async () => {
        mockAuth.mockResolvedValue(superuserNoOrg);
        const res = await proxy(makeRequest("/dashboard"));
        expect(res.status).toBe(303);
        expect(new URL(res.headers.get("Location")!).pathname).toBe("/superadmin");
    });

    it("redirects regular user without org from non-exempt path to /auth/onboard", async () => {
        mockAuth.mockResolvedValue(regularUserNoOrg);
        const res = await proxy(makeRequest("/dashboard"));
        expect(res.status).toBe(303);
        expect(new URL(res.headers.get("Location")!).pathname).toBe("/auth/onboard");
    });

    it("allows superuser without org to access other exempt paths", async () => {
        mockAuth.mockResolvedValue(superuserNoOrg);
        for (const path of ["/superadmin", "/demo", "/auth/onboard"]) {
            const res = await proxy(makeRequest(path));
            expect(res.status).not.toBe(303);
        }
    });

    it("does not redirect users with org from any path", async () => {
        mockAuth.mockResolvedValue(superuserWithOrg);
        const res = await proxy(makeRequest("/dashboard"));
        expect(res.status).not.toBe(303);
    });
});

describe("proxy rate limiting", () => {
    const mockAuth = vi.mocked(auth);
    const makeRequest = (path: string, method = "POST") =>
        new NextRequest(new URL(path, "http://localhost:3000"), {
            method,
            headers: {
                "user-agent": "proxy-test",
                "x-forwarded-for": "198.51.100.10",
            },
        });

    const session: Session = {
        access_token: "test-token",
        user: { id: "u-123", name: "Test", email: "t@t.com", org_id: "org-123" },
        expires: "2099-01-01T00:00:00.000Z",
    };

    it("limits login with the auth-login route options", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: true, retryAfter: 60 });

        const res = await proxy(makeRequest("/api/v1/auth/login"));

        expect(res.status).toBe(429);
        expect(res.headers.get("Retry-After")).toBe("60");
        await expect(res.json()).resolves.toEqual({
            detail: "Rate limit exceeded",
            retry_after: 60,
        });
        expect(mockCheckRateLimit).toHaveBeenCalledWith(
            expect.stringMatching(/^proxy:POST:auth-login:ip:anon:/),
            { failClosed: true, namespace: "auth-login", windowMs: 15 * 60_000, maxRequests: 10 },
        );
    });

    // CHAOS-7205: the limiter key must not follow a client-written X-Forwarded-For
    // entry or a client-written platform header.
    it("TRUST_PROXY on: a spoofed leftmost x-forwarded-for entry keeps ONE rate-limit key", async () => {
        vi.stubEnv("TRUST_PROXY", "true");
        mockCheckRateLimit.mockResolvedValue({ limited: false, retryAfter: 0 });
        for (const spoof of ["1.1.1.1", "2.2.2.2", "not-an-ip"]) {
            await proxy(
                new NextRequest(new URL("/api/v1/auth/login", "http://localhost:3000"), {
                    method: "POST",
                    headers: {
                        "user-agent": "proxy-test",
                        "x-forwarded-for": `${spoof}, 198.51.100.7`,
                    },
                }),
            );
        }
        const keys = new Set(mockCheckRateLimit.mock.calls.map((call) => call[0]));
        expect([...keys]).toEqual(["proxy:POST:auth-login:ip:198.51.100.7"]);
    });

    it("TRUST_PROXY off: cf-connecting-ip and x-forwarded-for cannot mint keys", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: false, retryAfter: 0 });
        for (const spoof of ["1.1.1.1", "2.2.2.2"]) {
            await proxy(
                new NextRequest(new URL("/api/v1/auth/login", "http://localhost:3000"), {
                    method: "POST",
                    headers: {
                        "user-agent": "proxy-test",
                        "x-forwarded-for": spoof,
                        "cf-connecting-ip": spoof,
                    },
                }),
            );
        }
        const keys = new Set(mockCheckRateLimit.mock.calls.map((call) => call[0]));
        expect(keys.size).toBe(1);
    });

    it("limits password reset with the auth-pwreset route options", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: true, retryAfter: 120 });

        const res = await proxy(makeRequest("/api/v1/auth/password-reset"));

        expect(res.status).toBe(429);
        expect(mockCheckRateLimit).toHaveBeenCalledWith(
            expect.stringMatching(/^proxy:POST:auth-pwreset:ip:anon:/),
            { failClosed: true, namespace: "auth-pwreset", windowMs: 60 * 60_000, maxRequests: 3 },
        );
    });

    it("limits forgot-password with the auth-pwreset route options (CHAOS-1768)", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: true, retryAfter: 120 });

        const res = await proxy(makeRequest("/api/v1/auth/forgot-password"));

        expect(res.status).toBe(429);
        expect(mockCheckRateLimit).toHaveBeenCalledWith(
            expect.stringMatching(/^proxy:POST:auth-pwreset:ip:anon:/),
            { failClosed: true, namespace: "auth-pwreset", windowMs: 60 * 60_000, maxRequests: 3 },
        );
    });

    it("keys authenticated credential tests by user id", async () => {
        mockAuth.mockResolvedValue(session);
        mockCheckRateLimit.mockResolvedValue({ limited: true, retryAfter: 30 });

        const res = await proxy(makeRequest("/api/v1/admin/credentials/test-connection"));

        expect(res.status).toBe(429);
        expect(mockCheckRateLimit).toHaveBeenCalledWith(
            "proxy:POST:admin-credentials-test-connection:user:u-123",
            {
                failClosed: true,
                namespace: "admin-cred-test",
                windowMs: 60 * 60_000,
                maxRequests: 10,
            },
        );
    });

    it("does not limit GET requests without a route table match", async () => {
        const res = await proxy(makeRequest("/api/v1/auth/login", "GET"));

        expect(res.status).not.toBe(429);
        expect(mockCheckRateLimit).not.toHaveBeenCalled();
    });

    it("does not limit NextAuth /api/auth routes", async () => {
        const res = await proxy(makeRequest("/api/auth/callback/github"));

        expect(res.status).not.toBe(429);
        expect(mockCheckRateLimit).not.toHaveBeenCalled();
    });

    it("keeps Context Fabric BFF routes local instead of rewriting them to the backend", async () => {
        mockAuth.mockResolvedValue(session);

        const res = await proxy(makeRequest("/api/agent-context/context-packets"));

        expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    });

    it.each([
        "/api/ask-dev",
        "/api/ask-dev/investigations",
        "/api/ask-dev/investigations/3f0c",
        "/api/ask-dev/submissions/3f0c",
    ])(
        "keeps the Ask Dev route %s local instead of rewriting it to Ops (CHAOS-11921)",
        async (path) => {
            mockAuth.mockResolvedValue(session);

            expect(shouldProxyToOps(path)).toBe(false);
            const res = await proxy(makeRequest(path));

            expect(res.status).not.toBe(404);
            expect(res.headers.get("x-middleware-rewrite")).toBeNull();
        },
    );

    it.each(["/api/%61sk-dev/investigations", "/api/ask-dev%2Finvestigations", "/api/%41sk-dev"])(
        "reads %s as the path the router matches, so an escape does not slip past the exclusion",
        (path) => {
            // `%41sk-dev` decodes to `Ask-dev`: not the family, so it goes to Ops like any unknown path.
            expect(shouldProxyToOps(path)).toBe(path.includes("%41"));
        },
    );

    it("blocks the deleted Ask Dev API behind an escape too", async () => {
        mockAuth.mockResolvedValue(session);

        const res = await proxy(makeRequest("/api/v1/%64ev/conversations", "POST"));

        expect(res.status).toBe(404);
        expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    });

    it("rewrites a look-alike of the Ask Dev family, which is not that family", async () => {
        mockAuth.mockResolvedValue(session);

        expect(shouldProxyToOps("/api/ask-devx")).toBe(true);
        expect(shouldProxyToOps("/api/v1/reports")).toBe(true);
        expect(shouldProxyToOps("/graphql")).toBe(true);
    });

    it.each([
        ["/api/v1/dev", "GET"],
        ["/api/v1/dev/conversations", "POST"],
        ["/api/v1/admin/ask-dev", "GET"],
        ["/api/v1/admin/ask-dev/settings", "PATCH"],
        ["/api/v1/admin/platform/ask-dev/readiness", "POST"],
    ] as const)(
        "returns 404 without ever reaching the backend rewrite for the deleted %s (CHAOS-6262)",
        async (path, method) => {
            mockAuth.mockResolvedValue(session);

            const res = await proxy(makeRequest(path, method));

            expect(res.status).toBe(404);
            expect(res.headers.get("x-middleware-rewrite")).toBeNull();
        },
    );

    it("returns 404, not a 200 rewrite, for an unauthenticated origin-less mutation against the deleted Ask Dev API (CHAOS-6262 r1 repro)", async () => {
        // Re-runs the r1 codex reviewer's exact repro shape: no session, no
        // Origin header, a ~40 KiB body -- the deleted BFF's Origin check and
        // 32 KiB mutation body bound no longer exist to catch this, so the
        // request must never reach the generic backend rewrite at all.
        mockAuth.mockResolvedValue(null);
        const body = "a".repeat(40_975);
        const request = new NextRequest(
            new URL("/api/v1/dev/conversations", "http://localhost:3000"),
            { method: "POST", body },
        );

        const res = await proxy(request);

        expect(res.status).toBe(404);
        expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    });

    it("keeps device-approval BFF routes local instead of rewriting them to the backend", async () => {
        mockAuth.mockResolvedValue(session);

        const res = await proxy(makeRequest("/api/acr/device"));

        expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    });

    it("keeps the OAuth consent decision route local instead of rewriting it to the backend", async () => {
        mockAuth.mockResolvedValue(session);

        const res = await proxy(makeRequest("/api/oauth/consent"));

        expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    });

    it("bypasses proxy limiter in non-production test mode", async () => {
        vi.stubEnv("DEV_HEALTH_TEST_MODE", "true");
        vi.stubEnv("NODE_ENV", "test");

        const res = await proxy(makeRequest("/api/v1/auth/login"));

        expect(res.status).not.toBe(429);
        expect(mockCheckRateLimit).not.toHaveBeenCalled();
    });
});

// CHAOS-13035 (web PR-2 of CHAOS-10878): the two SSO browser callbacks are Next routes with their
// own finite rate-limit namespace, not part of the 20-per-15-minute auth-other pool.
describe("SSO callback paths", () => {
    const PROVIDER = "6f1d0f6e-62a1-4b3a-9f0e-1f2b3c4d5e6f";
    const CALLBACK = `/api/v1/auth/oidc/${PROVIDER}/callback`;
    const ACS = `/api/v1/auth/saml/${PROVIDER}/acs`;
    const makeRequest = (path: string, method: string) =>
        new NextRequest(new URL(path, "http://localhost:3000"), {
            method,
            headers: { "user-agent": "proxy-test", "x-forwarded-for": "198.51.100.10" },
        });
    const SSO_LIMIT = {
        failClosed: true,
        namespace: "auth-sso-callback",
        windowMs: 15 * 60_000,
        maxRequests: 60,
    };

    it("the start pages are public: no sign-in redirect for a signed-out visitor", () => {
        expect(isPublicPath(`/auth/sso/oidc/${PROVIDER}`)).toBe(true);
        expect(isPublicPath(`/auth/sso/saml/${PROVIDER}`)).toBe(true);
        expect(isPublicPath("/auth/ssox")).toBe(false);
    });

    it("the two callbacks stay with their Next routes; the other SSO paths still go to Ops", () => {
        expect(shouldProxyToOps(CALLBACK)).toBe(false);
        expect(shouldProxyToOps(ACS)).toBe(false);
        expect(shouldProxyToOps(CALLBACK.replace(PROVIDER, "not-a-uuid"))).toBe(true);
        expect(shouldProxyToOps(`${CALLBACK}/extra`)).toBe(true);
        expect(shouldProxyToOps(`/api/v1/auth/oidc/${PROVIDER}/authorize`)).toBe(true);
        expect(shouldProxyToOps(`/api/v1/auth/saml/${PROVIDER}/initiate`)).toBe(true);
        expect(shouldProxyToOps(`/api/v1/auth/saml/${PROVIDER}/metadata`)).toBe(true);
        expect(shouldProxyToOps(ACS.replace("/acs", "/callback"))).toBe(true);
    });

    it("a rewritten callback is never forwarded to the backend", async () => {
        const res = await proxy(makeRequest(CALLBACK, "GET"));
        expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    });

    it("limits the OIDC callback (GET) in its own namespace, keyed by method, route shape and client", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: true, retryAfter: 40 });
        const res = await proxy(makeRequest(CALLBACK, "GET"));
        expect(res.status).toBe(429);
        expect(res.headers.get("Retry-After")).toBe("40");
        expect(mockCheckRateLimit).toHaveBeenCalledWith(
            expect.stringMatching(/^proxy:GET:auth-sso-callback:ip:anon:/),
            SSO_LIMIT,
        );
    });

    it("limits the SAML ACS (POST) in the same namespace, not auth-other", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: true, retryAfter: 40 });
        const res = await proxy(makeRequest(ACS, "POST"));
        expect(res.status).toBe(429);
        expect(mockCheckRateLimit).toHaveBeenCalledWith(
            expect.stringMatching(/^proxy:POST:auth-sso-callback:ip:anon:/),
            SSO_LIMIT,
        );
    });

    it("the key follows the route shape: another provider id shares the counter", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: false, retryAfter: 0 });
        await proxy(makeRequest(CALLBACK, "GET"));
        await proxy(
            makeRequest(CALLBACK.replace(PROVIDER, "11111111-2222-4333-8444-555555555555"), "GET"),
        );
        const keys = new Set(mockCheckRateLimit.mock.calls.map((call) => call[0]));
        expect(keys.size).toBe(1);
    });

    it("below the limit the request passes", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: false, retryAfter: 0 });
        const res = await proxy(makeRequest(ACS, "POST"));
        expect(res.status).not.toBe(429);
    });

    it("other mutating auth paths keep the auth-other limit", async () => {
        mockCheckRateLimit.mockResolvedValue({ limited: true, retryAfter: 5 });
        await proxy(makeRequest(`/api/v1/auth/saml/${PROVIDER}/initiate`, "POST"));
        expect(mockCheckRateLimit).toHaveBeenCalledWith(
            expect.stringMatching(/^proxy:POST:auth-other:/),
            { failClosed: true, namespace: "auth-other", windowMs: 15 * 60_000, maxRequests: 20 },
        );
    });
});

// CHAOS-14917: the invite email links /accept-invite?token=... on the web origin. The page is public
// (it shows its own sign-in card) and so skips the org check; its URL carries the invite token.
describe("accept-invite path", () => {
    const mockAuth = vi.mocked(auth);
    const INVITE = "/accept-invite?token=e2e-invite-ok";
    const makeRequest = (path: string) => new NextRequest(new URL(path, "http://localhost:3000"));
    const noOrgUser: Session = {
        access_token: "test-token",
        user: { id: "u-1", name: "Test", email: "t@t.com", is_superuser: false },
        expires: "2099-01-01T00:00:00.000Z",
    };

    it("accept-invite is public: a signed-out visitor gets the page, not a sign-in redirect", async () => {
        mockAuth.mockResolvedValue(null);
        expect(isPublicPath("/accept-invite")).toBe(true);

        const res = await proxy(makeRequest(INVITE));

        expect(res.status).not.toBe(303);
        expect(res.headers.get("Location")).toBeNull();
    });

    it("accept-invite skips the org check: a signed-in user with no org is not sent to onboarding", async () => {
        mockAuth.mockResolvedValue(noOrgUser);

        const res = await proxy(makeRequest(INVITE));

        expect(res.status).not.toBe(303);
        expect(res.headers.get("Location")).toBeNull();
    });

    it("accept-invite answers carry Referrer-Policy no-referrer", async () => {
        for (const session of [null, noOrgUser]) {
            mockAuth.mockResolvedValue(session);
            const res = await proxy(makeRequest(INVITE));
            expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
        }
    });

    it("a look-alike of accept-invite is not public", async () => {
        expect(isPublicPath("/accept-invitex")).toBe(false);
        expect(isPublicPath("/accept-invite/x")).toBe(false);
        mockAuth.mockResolvedValue(null);

        const res = await proxy(makeRequest("/accept-invitex?token=e2e-invite-ok"));

        expect(res.status).toBe(303);
        expect(new URL(res.headers.get("Location")!).pathname).toBe("/auth/signin");
        expect(res.headers.get("Referrer-Policy")).toBeNull();
    });
});

// CHAOS-14917 r1: the invite is accepted only through the acceptInvite server action (Origin-checked,
// impersonation refused, sealed answer). The go-api accept route on the web host, in any spelling that
// routes to it, is refused before the generic /api/v1/auth rewrite: a cookie-authed browser must not be
// made to accept an invite another site chose.
describe("direct accept-invite API", () => {
    const mockAuth = vi.mocked(auth);
    const ORIGIN = "http://localhost:3000";
    const signedIn: Session = {
        access_token: "test-token",
        user: { id: "u-1", name: "Test", email: "t@t.com", org_id: "org-123" },
        expires: "2099-01-01T00:00:00.000Z",
    };
    const call = (rawUrl: string, method: string) =>
        proxy(
            new NextRequest(rawUrl, {
                method,
                headers: { "content-type": "application/json", "user-agent": "proxy-test" },
                body: method === "GET" ? undefined : JSON.stringify({ token: "e2e-invite-ok" }),
            }),
        );

    it.each([
        ["POST", "/api/v1/auth/accept-invite"],
        ["GET", "/api/v1/auth/accept-invite"],
        ["POST", "/API/V1/AUTH/ACCEPT-INVITE"],
        ["POST", "/api/v1/auth/Accept-Invite"],
        ["POST", "/api/v1/auth/accept-invite/"],
        ["POST", "/api/v1//auth/accept-invite"],
        ["POST", "/api/v1/auth//accept-invite"],
        ["POST", "/api/v1/auth/%61ccept-invite"],
        ["POST", "/api/v1/auth%2Faccept-invite"],
        ["POST", "/api/v1/auth/accept-invite/x"],
        ["POST", "/api/v1/auth/./accept-invite"],
    ] as const)("refuses %s %s before the rewrite", async (method, spelling) => {
        mockAuth.mockResolvedValue(signedIn);

        const res = await call(`${ORIGIN}${spelling}`, method);

        expect(res.status).toBe(404);
        expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    });

    it("still rewrites the other auth API paths and a look-alike of accept-invite", async () => {
        mockAuth.mockResolvedValue(signedIn);
        for (const spelling of ["/api/v1/auth/accept-invitex", "/api/v1/auth/login"]) {
            const res = await call(`${ORIGIN}${spelling}`, "POST");
            expect(res.status, spelling).not.toBe(404);
            expect(res.headers.get("x-middleware-rewrite"), spelling).not.toBeNull();
        }
    });
});

// CHAOS-14917 r1: a sign-in or sign-up URL that carries the invite as its callback carries the invite
// token; its answers send no Referer.
describe("auth pages that carry an invite callback", () => {
    const mockAuth = vi.mocked(auth);
    const INVITE = encodeURIComponent("/accept-invite?token=e2e-invite-ok");
    const get = (path: string) => proxy(new NextRequest(new URL(path, "http://localhost:3000")));

    it("sign-in with an invite callback answers Referrer-Policy no-referrer", async () => {
        mockAuth.mockResolvedValue(null);
        const res = await get(`/auth/signin?callbackUrl=${INVITE}`);
        expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    });

    it("sign-up with an invite callback answers Referrer-Policy no-referrer", async () => {
        mockAuth.mockResolvedValue(null);
        const res = await get(`/auth/signup?callbackUrl=${INVITE}`);
        expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    });

    it("the post-registration sign-in URL with an invite callback answers Referrer-Policy no-referrer", async () => {
        mockAuth.mockResolvedValue(null);
        const res = await get(`/auth/signin?registered=true&callbackUrl=${INVITE}`);
        expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    });

    it("sign-in with a non-invite callback keeps the default referrer policy", async () => {
        mockAuth.mockResolvedValue(null);
        for (const path of [
            "/auth/signin",
            `/auth/signin?callbackUrl=${encodeURIComponent("/dashboard")}`,
            `/auth/signup?callbackUrl=${encodeURIComponent("/accept-invitex?token=x")}`,
        ]) {
            const res = await get(path);
            expect(res.headers.get("Referrer-Policy"), path).toBeNull();
        }
    });
});
