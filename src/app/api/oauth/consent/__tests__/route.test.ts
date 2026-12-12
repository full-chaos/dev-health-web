import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const authMock = vi.fn();
const decideConsentMock = vi.fn();
const markSessionRefusedMock = vi.fn(async (_token: unknown) => undefined);

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));
vi.mock("@/lib/auth/oauthConsent", () => ({
    decideConsent: (input: unknown) => decideConsentMock(input),
}));

vi.mock("@/lib/sessionRefused", () => ({
    markSessionRefused: (token: unknown) => markSessionRefusedMock(token),
}));

import { POST } from "../route";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ACP_REDIRECT = "https://client.example.test/callback?code=code-1&state=state-1";

function call(body: unknown, headers: Record<string, string> = {}) {
    return POST(
        new Request("http://web.example.test/api/oauth/consent", {
            method: "POST",
            headers: {
                "content-type": "application/json",
                origin: "http://web.example.test",
                ...headers,
            },
            body: JSON.stringify(body),
        }),
    );
}

describe("POST /api/oauth/consent", () => {
    beforeEach(() => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-1" },
        });
        decideConsentMock.mockResolvedValue({ kind: "redirect", redirectTo: ACP_REDIRECT });
    });

    afterEach(() => vi.clearAllMocks());

    it("answers the redirect ACP returned for an approve", async () => {
        const response = await call({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ redirect_to: ACP_REDIRECT });
        expect(decideConsentMock).toHaveBeenCalledWith(
            expect.objectContaining({
                accessToken: "token-example",
                action: "approve",
                csrfToken: "csrf-example-1",
                requestId: REQUEST_ID,
            }),
        );
    });

    it("passes a deny on to ACP", async () => {
        await call({ action: "deny", csrf_token: "csrf-example-1", request_id: REQUEST_ID });

        expect(decideConsentMock).toHaveBeenCalledWith(expect.objectContaining({ action: "deny" }));
    });

    it.each([
        ["no csrf_token", { action: "approve", request_id: REQUEST_ID }],
        ["an empty csrf_token", { action: "approve", csrf_token: "", request_id: REQUEST_ID }],
        ["no request_id", { action: "approve", csrf_token: "csrf-example-1" }],
        [
            "a request_id that is not a uuid",
            { action: "approve", csrf_token: "csrf-example-1", request_id: "nope" },
        ],
        ["an unknown action", { action: "describe", csrf_token: "c", request_id: REQUEST_ID }],
    ])("rejects a body with %s before any ACP call", async (_name, body) => {
        const response = await call(body);

        expect(response.status).toBe(400);
        expect(decideConsentMock).not.toHaveBeenCalled();
    });

    it("never answers a redirect target the client sent", async () => {
        const response = await call({
            action: "approve",
            csrf_token: "csrf-example-1",
            redirect_to: "https://evil.example.test/steal",
            redirect_url: "https://evil.example.test/steal",
            request_id: REQUEST_ID,
        });

        const answered = JSON.stringify(await response.json());
        expect(answered).toContain("client.example.test");
        expect(answered).not.toContain("evil.example.test");
        expect(decideConsentMock).toHaveBeenCalledWith(
            expect.not.objectContaining({ redirectTo: expect.anything() }),
        );
    });

    it("answers no redirect when ACP returned none", async () => {
        decideConsentMock.mockResolvedValue({ kind: "refused", reason: "invalid_request" });

        const response = await call({
            action: "approve",
            csrf_token: "csrf-example-1",
            redirect_to: "https://evil.example.test/steal",
            request_id: REQUEST_ID,
        });

        expect(response.status).toBe(400);
        expect(JSON.stringify(await response.json())).not.toContain("example.test");
    });

    it.each([
        ["refused", 403],
        ["session_not_live", 401],
        ["unavailable", 503],
    ] as const)("maps an ACP %s refusal to %s", async (reason, status) => {
        decideConsentMock.mockResolvedValue({ kind: "refused", reason });

        const response = await call({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        });

        expect(response.status).toBe(status);
    });

    it("refuses a request from another origin before any ACP call", async () => {
        const response = await call(
            { action: "approve", csrf_token: "csrf-example-1", request_id: REQUEST_ID },
            { origin: "http://other.example.test" },
        );

        expect(response.status).toBe(403);
        expect(decideConsentMock).not.toHaveBeenCalled();
    });

    it("answers 401 for a signed-out caller before any ACP call", async () => {
        authMock.mockResolvedValue(null);

        const response = await call({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        });

        expect(response.status).toBe(401);
        expect(decideConsentMock).not.toHaveBeenCalled();
    });

    it("refuses an impersonating session before any ACP call", async () => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-2", is_impersonating: true },
        });

        const response = await call({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        });

        expect(response.status).toBe(403);
        expect(decideConsentMock).not.toHaveBeenCalled();
    });

    it("refuses Origin null (fail closed) before any ACP call", async () => {
        const response = await call(
            { action: "approve", csrf_token: "csrf-example-1", request_id: REQUEST_ID },
            { origin: "null" },
        );

        expect(response.status).toBe(403);
        expect(decideConsentMock).not.toHaveBeenCalled();
    });

    it("answers 401 with the sign-in path that keeps the consent URL when ACP says the session is not live", async () => {
        decideConsentMock.mockResolvedValue({ kind: "refused", reason: "session_not_live" });

        const response = await call({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        });

        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({
            error: "session_not_live",
            sign_in: `/auth/signin?reauth=consent&callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${REQUEST_ID}`)}`,
        });
    });
});

describe("POST /api/oauth/consent 401 re-auth", () => {
    const REAUTH = `/auth/signin?reauth=consent&callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${REQUEST_ID}`)}`;

    beforeEach(() => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-1" },
        });
    });

    afterEach(() => vi.clearAllMocks());

    it.each([
        ["session_ended", 1],
        ["session_not_live", 0],
    ] as const)(
        "answers 401 with the re-auth path for %s and marks %s time(s)",
        async (reason, marks) => {
            decideConsentMock.mockResolvedValue({ kind: "refused", reason });

            const response = await call({
                action: "approve",
                csrf_token: "csrf-example-1",
                request_id: REQUEST_ID,
            });

            expect(response.status).toBe(401);
            expect(await response.json()).toEqual({ error: "session_not_live", sign_in: REAUTH });
            expect(markSessionRefusedMock).toHaveBeenCalledTimes(marks);
            if (marks > 0) expect(markSessionRefusedMock).toHaveBeenCalledWith("token-example");
        },
    );

    it("holds the 401 answer until the session mark has landed", async () => {
        let release: () => void = () => undefined;
        markSessionRefusedMock.mockImplementationOnce(
            () =>
                new Promise<undefined>((resolve) => {
                    release = () => resolve(undefined);
                }),
        );
        decideConsentMock.mockResolvedValue({ kind: "refused", reason: "session_ended" });
        const settled = vi.fn();

        const answer = call({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        }).then((response) => {
            settled();
            return response;
        });
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(markSessionRefusedMock).toHaveBeenCalledWith("token-example");
        expect(settled).not.toHaveBeenCalled();
        release();
        expect((await answer).status).toBe(401);
        expect(settled).toHaveBeenCalledTimes(1);
    });

    it.each(["invalid_request", "refused", "unavailable"] as const)(
        "never marks for a %s refusal",
        async (reason) => {
            decideConsentMock.mockResolvedValue({ kind: "refused", reason });

            await call({ action: "deny", csrf_token: "csrf-example-1", request_id: REQUEST_ID });

            expect(markSessionRefusedMock).not.toHaveBeenCalled();
        },
    );

    it("never marks for an impersonating session", async () => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-2", is_impersonating: true },
        });

        await call({ action: "approve", csrf_token: "csrf-example-1", request_id: REQUEST_ID });

        expect(markSessionRefusedMock).not.toHaveBeenCalled();
    });
});
