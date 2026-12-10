import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OAuthConsentDecision } from "./OAuthConsentDecision";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ACP_REDIRECT = "https://client.example.test/callback?code=code-1&state=state-1";
const assign = vi.fn();

const PROPS = {
    clientName: "Example MCP Client",
    csrfToken: "csrf-example-1",
    organizationName: "Example Org",
    requestId: REQUEST_ID,
    resource: "https://mcp.example.test/mcp",
    scope: "acr:mcp",
} as const;

describe("OAuthConsentDecision", () => {
    beforeEach(() => {
        Object.defineProperty(window, "location", {
            configurable: true,
            value: { ...window.location, assign },
            writable: true,
        });
    });

    afterEach(() => {
        assign.mockReset();
        vi.unstubAllGlobals();
    });

    it("names the client, the resource, the organization and the scope", () => {
        render(<OAuthConsentDecision {...PROPS} />);

        expect(screen.getByRole("heading", { name: "Example MCP Client" })).toBeVisible();
        expect(screen.getByText(/https:\/\/mcp\.example\.test\/mcp/)).toBeVisible();
        expect(screen.getByText(/Example Org/)).toBeVisible();
        expect(screen.getByText(/acr:mcp/)).toBeVisible();
        expect(screen.getByRole("button", { name: "Deny" })).toBeEnabled();
    });

    it.each([
        ["refused", "Request refused"],
        ["invalid", "Invalid request"],
        ["unavailable", "Temporarily unavailable"],
    ] as const)("renders no buttons in the %s state", (state, title) => {
        render(<OAuthConsentDecision initialState={state} />);

        expect(screen.getByRole("heading", { name: title })).toBeInTheDocument();
        expect(screen.queryByRole("button")).toBeNull();
    });

    it("posts the decision with the csrf token and follows only the redirect the route answered", async () => {
        const fetchMock = vi.fn(
            async () =>
                new Response(JSON.stringify({ redirect_to: ACP_REDIRECT }), { status: 200 }),
        );
        vi.stubGlobal("fetch", fetchMock);
        render(<OAuthConsentDecision {...PROPS} />);

        fireEvent.click(screen.getByRole("button", { name: /approve/i }));

        await waitFor(() => expect(assign).toHaveBeenCalledWith(ACP_REDIRECT));
        const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
        expect(url).toBe("/api/oauth/consent");
        expect(JSON.parse(String(init.body))).toEqual({
            action: "approve",
            csrf_token: "csrf-example-1",
            request_id: REQUEST_ID,
        });
    });

    it("does not follow a redirect that is not http or https", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(
                async () =>
                    new Response(JSON.stringify({ redirect_to: "javascript:alert(1)" }), {
                        status: 200,
                    }),
            ),
        );
        render(<OAuthConsentDecision {...PROPS} />);

        fireEvent.click(screen.getByRole("button", { name: "Deny" }));

        await waitFor(() =>
            expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeVisible(),
        );
        expect(assign).not.toHaveBeenCalled();
    });
});
