import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://backend.example.test" }));

const handedOver: { response: Response | null } = { response: null };
vi.mock("@/lib/serverDeadline", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/lib/serverDeadline")>();
    return {
        ...original,
        deadlineFetch: (...args: Parameters<typeof original.deadlineFetch>) => {
            const real = original.deadlineFetch(...args);
            return (...call: Parameters<typeof real>) =>
                handedOver.response ? Promise.resolve(handedOver.response) : real(...call);
        },
    };
});

import { decideConsent, describeConsent } from "../oauthConsent";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";

const DESCRIPTION = {
    client_id: "example-mcp-client",
    client_name: "Example MCP Client",
    client_class: "mcp",
    first_party: false,
    resource: "https://mcp.example.test/mcp",
    audience: "acr-mcp",
    scope: "acr:mcp",
    csrf_token: "csrf-example-1",
};

function answer(status: number, body: unknown) {
    const fetchMock = vi.fn(
        async () =>
            new Response(JSON.stringify(body), {
                status,
                headers: { "content-type": "application/json" },
            }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

describe("oauthConsent ACP calls", () => {
    beforeEach(() => vi.unstubAllGlobals());
    afterEach(() => vi.unstubAllGlobals());

    it("describe posts a form with request_id and action=describe under the bearer", async () => {
        const fetchMock = answer(200, DESCRIPTION);

        const result = await describeConsent({
            accessToken: "token-example",
            requestId: REQUEST_ID,
        });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe("http://backend.example.test/oauth/authorize");
        expect(init.method).toBe("POST");
        const headers = new Headers(init.headers);
        expect(headers.get("authorization")).toBe("Bearer token-example");
        expect(headers.get("content-type")).toBe("application/x-www-form-urlencoded");
        expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
            action: "describe",
            request_id: REQUEST_ID,
        });
        expect(result).toEqual({
            kind: "described",
            description: {
                clientId: "example-mcp-client",
                clientName: "Example MCP Client",
                clientClass: "mcp",
                firstParty: false,
                resource: "https://mcp.example.test/mcp",
                audience: "acr-mcp",
                scope: "acr:mcp",
                csrfToken: "csrf-example-1",
            },
        });
    });

    it("approve posts the csrf_token and answers the redirect ACP returned", async () => {
        const redirect = "https://client.example.test/callback?code=code-1&state=state-1";
        const fetchMock = answer(200, { redirect_to: redirect });

        const result = await decideConsent({
            accessToken: "token-example",
            action: "approve",
            csrfToken: "csrf-example-1",
            requestId: REQUEST_ID,
        });

        const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(Object.fromEntries(new URLSearchParams(String(init.body)))).toEqual({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        });
        expect(result).toEqual({ kind: "redirect", redirectTo: redirect });
    });

    it.each([
        [400, "invalid_request"],
        [403, "refused"],
        [401, "session_not_live"],
        [500, "unavailable"],
        [503, "unavailable"],
    ] as const)("maps an ACP %s answer to %s", async (status, reason) => {
        answer(status, { error: "x" });

        const result = await describeConsent({
            accessToken: "token-example",
            requestId: REQUEST_ID,
        });

        expect(result).toEqual({ kind: "refused", reason });
    });

    it("maps a failed call to unavailable", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => {
                throw new Error("network down");
            }),
        );

        const result = await describeConsent({
            accessToken: "token-example",
            requestId: REQUEST_ID,
        });

        expect(result).toEqual({ kind: "refused", reason: "unavailable" });
    });

    it("treats a description with a missing or mistyped field as unavailable", async () => {
        answer(200, { ...DESCRIPTION, first_party: "true" });

        const result = await describeConsent({
            accessToken: "token-example",
            requestId: REQUEST_ID,
        });

        expect(result).toEqual({ kind: "refused", reason: "unavailable" });
    });

    it.each([["not a url"], ["javascript:alert(1)"], [42], [undefined]])(
        "does not pass on a redirect_to that is %s",
        async (redirectTo) => {
            answer(200, { redirect_to: redirectTo });

            const result = await decideConsent({
                accessToken: "token-example",
                action: "deny",
                csrfToken: "csrf-example-1",
                requestId: REQUEST_ID,
            });

            expect(result).toEqual({ kind: "refused", reason: "unavailable" });
        },
    );

    it.each([["https:client.example.test/callback"], ["HTTPS:/x"], ["http:client.example.test"]])(
        "does not pass on an ambiguous redirect_to %s",
        async (redirectTo) => {
            answer(200, { redirect_to: redirectTo });

            const result = await decideConsent({
                accessToken: "token-example",
                action: "approve",
                csrfToken: "csrf-example-1",
                requestId: REQUEST_ID,
            });

            expect(result).toEqual({ kind: "refused", reason: "unavailable" });
        },
    );

    it("passes on an upper-case HTTPS scheme that is a full absolute URL", async () => {
        answer(200, { redirect_to: "HTTPS://client.example.test/cb" });

        const result = await decideConsent({
            accessToken: "token-example",
            action: "approve",
            csrfToken: "csrf-example-1",
            requestId: REQUEST_ID,
        });

        expect(result).toEqual({ kind: "redirect", redirectTo: "HTTPS://client.example.test/cb" });
    });
});

function answerRaw(status: number, text: string) {
    vi.stubGlobal(
        "fetch",
        vi.fn(async () => new Response(text, { status })),
    );
}

describe("oauthConsent 401 body", () => {
    beforeEach(() => vi.unstubAllGlobals());
    afterEach(() => {
        handedOver.response = null;
        vi.unstubAllGlobals();
    });

    const run = () => describeConsent({ accessToken: "token-example", requestId: REQUEST_ID });

    it.each([
        ["session_revoked", "session_ended"],
        ["session_expired", "session_ended"],
        ["expired", "session_not_live"],
        ["malformed", "session_not_live"],
        ["principal_not_found", "session_not_live"],
        ["principal_deactivated", "session_not_live"],
    ] as const)("reads reason_code %s as %s", async (code, reason) => {
        answer(401, { reason_code: code });
        expect(await run()).toEqual({ kind: "refused", reason });
    });

    it.each([
        ["a body that is not JSON", "not json at all"],
        [
            "a body over 4096 bytes",
            JSON.stringify({ reason_code: "session_revoked", pad: "x".repeat(5000) }),
        ],
        ["a body with no reason_code", JSON.stringify({ message: "x" })],
        ["a reason_code that is not a string", JSON.stringify({ reason_code: 7 })],
        ["an empty body", ""],
    ])("reads %s as session_not_live", async (_name, text) => {
        answerRaw(401, text);
        expect(await run()).toEqual({ kind: "refused", reason: "session_not_live" });
    });

    it("reads the reason_code of a decide 401 too", async () => {
        answer(401, { reason_code: "session_expired" });
        const result = await decideConsent({
            accessToken: "token-example",
            action: "approve",
            csrfToken: "csrf-example-1",
            requestId: REQUEST_ID,
        });
        expect(result).toEqual({ kind: "refused", reason: "session_ended" });
    });

    it.each([
        [400, "invalid_request"],
        [403, "refused"],
        [503, "unavailable"],
    ] as const)("never reads the body of a %s", async (status, reason) => {
        const response = new Response('{"reason_code":"session_revoked"}', { status });
        handedOver.response = response;

        expect(await run()).toEqual({ kind: "refused", reason });
        expect(response.bodyUsed).toBe(false);
    });

    it("reads the body of a 401 through the same hand-over", async () => {
        const response = new Response('{"reason_code":"session_revoked"}', { status: 401 });
        handedOver.response = response;

        expect(await run()).toEqual({ kind: "refused", reason: "session_ended" });
        expect(response.bodyUsed).toBe(true);
    });
});
