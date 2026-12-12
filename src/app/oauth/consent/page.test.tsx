import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const redirectMock = vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
});
const authMock = vi.fn();
const describeConsentMock = vi.fn();
const decideConsentMock = vi.fn();
const getCurrentOrgMock = vi.fn();
const markSessionRefusedMock = vi.fn(async (_token: unknown) => undefined);

vi.mock("next/navigation", () => ({ redirect: (url: string) => redirectMock(url) }));
vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));
vi.mock("@/lib/auth/oauthConsent", () => ({
    describeConsent: (input: unknown) => describeConsentMock(input),
    decideConsent: (input: unknown) => decideConsentMock(input),
}));
vi.mock("@/lib/sessionRefused", () => ({
    markSessionRefused: (token: unknown) => markSessionRefusedMock(token),
}));
vi.mock("@/lib/admin/server/orgs", () => ({ getCurrentOrg: () => getCurrentOrgMock() }));
vi.mock("@/components/oauth/OAuthConsentDecision", () => ({
    OAuthConsentDecision: (props: {
        readonly clientName?: string;
        readonly csrfToken?: string;
        readonly initialState?: string;
        readonly organizationName?: string;
        readonly requestId?: string;
        readonly resource?: string;
    }) => (
        <div
            data-client={props.clientName}
            data-csrf={props.csrfToken}
            data-initial-state={props.initialState}
            data-organization={props.organizationName}
            data-request-id={props.requestId}
            data-resource={props.resource}
            data-testid="oauth-consent-decision"
        />
    ),
}));

import OAuthConsentPage from "./page";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const REDIRECT = "https://app.example.test/callback?code=code-1&state=state-1";

const DESCRIBED = {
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
} as const;

function params(value: Record<string, string>): Promise<Record<string, string>> {
    return Promise.resolve(value);
}

describe("OAuthConsentPage", () => {
    beforeEach(() => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-1", real_org_id: "org-1" },
        });
        describeConsentMock.mockResolvedValue(DESCRIBED);
        decideConsentMock.mockResolvedValue({ kind: "redirect", redirectTo: REDIRECT });
        getCurrentOrgMock.mockResolvedValue({ data: { id: "org-1", name: "Example Org" } });
    });

    afterEach(() => vi.clearAllMocks());

    it("renders the invalid state and skips auth when request_id is missing or malformed", async () => {
        render(await OAuthConsentPage({ searchParams: params({ request_id: "nope" }) }));

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-initial-state",
            "invalid",
        );
        expect(authMock).not.toHaveBeenCalled();
        expect(describeConsentMock).not.toHaveBeenCalled();
    });

    it("sends a signed-out visitor to sign-in with the request id kept in the return path", async () => {
        authMock.mockResolvedValue(null);

        await expect(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
        ).rejects.toThrow(
            `NEXT_REDIRECT:/auth/signin?callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${REQUEST_ID}`)}`,
        );
        expect(describeConsentMock).not.toHaveBeenCalled();
    });

    it("describes the request under the session token", async () => {
        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(describeConsentMock).toHaveBeenCalledWith(
            expect.objectContaining({ accessToken: "token-example", requestId: REQUEST_ID }),
        );
    });

    it("renders consent for an MCP client and makes no approve call without a click", async () => {
        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        const form = screen.getByTestId("oauth-consent-decision");
        expect(form).toHaveAttribute("data-client", "Example MCP Client");
        expect(form).toHaveAttribute("data-resource", "https://mcp.example.test/mcp");
        expect(form).toHaveAttribute("data-organization", "Example Org");
        expect(form).toHaveAttribute("data-csrf", "csrf-example-1");
        expect(form).toHaveAttribute("data-request-id", REQUEST_ID);
        expect(decideConsentMock).not.toHaveBeenCalled();
        expect(redirectMock).not.toHaveBeenCalled();
    });

    it("approves a first-party client on the server and redirects with no click", async () => {
        describeConsentMock.mockResolvedValue({
            kind: "described",
            description: { ...DESCRIBED.description, clientClass: "browser", firstParty: true },
        });

        await expect(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
        ).rejects.toThrow(`NEXT_REDIRECT:${REDIRECT}`);

        expect(decideConsentMock).toHaveBeenCalledWith(
            expect.objectContaining({
                accessToken: "token-example",
                action: "approve",
                csrfToken: "csrf-example-1",
                requestId: REQUEST_ID,
            }),
        );
        expect(screen.queryByTestId("oauth-consent-decision")).toBeNull();
    });

    it("ignores first_party in the query string when describe says it is not first party", async () => {
        render(
            await OAuthConsentPage({
                searchParams: params({ request_id: REQUEST_ID, first_party: "true" }),
            }),
        );

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-client",
            "Example MCP Client",
        );
        expect(decideConsentMock).not.toHaveBeenCalled();
        expect(redirectMock).not.toHaveBeenCalled();
    });

    it("refuses while impersonating, with no describe and no approve call", async () => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-2", real_org_id: "org-1", is_impersonating: true },
        });

        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-initial-state",
            "refused",
        );
        expect(describeConsentMock).not.toHaveBeenCalled();
        expect(decideConsentMock).not.toHaveBeenCalled();
    });

    it("renders the refused state, with no approve call, when ACP refuses the describe with 403", async () => {
        describeConsentMock.mockResolvedValue({ kind: "refused", reason: "refused" });

        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-initial-state",
            "refused",
        );
        expect(decideConsentMock).not.toHaveBeenCalled();
    });

    it("renders the invalid state when ACP does not know the request", async () => {
        describeConsentMock.mockResolvedValue({ kind: "refused", reason: "invalid_request" });

        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-initial-state",
            "invalid",
        );
    });

    it("sends the visitor to sign-in when ACP says the session is not live", async () => {
        describeConsentMock.mockResolvedValue({ kind: "refused", reason: "session_not_live" });

        await expect(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
        ).rejects.toThrow("NEXT_REDIRECT:/auth/signin?reauth=consent&callbackUrl=");
    });

    it("renders unavailable, not a redirect, when the first-party approve fails", async () => {
        describeConsentMock.mockResolvedValue({
            kind: "described",
            description: { ...DESCRIBED.description, firstParty: true },
        });
        decideConsentMock.mockResolvedValue({ kind: "refused", reason: "unavailable" });

        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-initial-state",
            "unavailable",
        );
        expect(redirectMock).not.toHaveBeenCalled();
    });

    it.each([
        ["invalid_request", "invalid"],
        ["refused", "refused"],
        ["unavailable", "unavailable"],
    ] as const)("maps a first-party approve refusal %s to the %s state", async (reason, state) => {
        describeConsentMock.mockResolvedValue({
            kind: "described",
            description: { ...DESCRIBED.description, firstParty: true },
        });
        decideConsentMock.mockResolvedValue({ kind: "refused", reason });

        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-initial-state",
            state,
        );
    });

    it("sends the visitor to sign-in when a first-party approve answers session_not_live", async () => {
        describeConsentMock.mockResolvedValue({
            kind: "described",
            description: { ...DESCRIBED.description, firstParty: true },
        });
        decideConsentMock.mockResolvedValue({ kind: "refused", reason: "session_not_live" });

        await expect(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
        ).rejects.toThrow(
            `NEXT_REDIRECT:/auth/signin?reauth=consent&callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${REQUEST_ID}`)}`,
        );
    });
});

describe("OAuthConsentPage session refusal marks", () => {
    const REAUTH = `/auth/signin?reauth=consent&callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${REQUEST_ID}`)}`;
    const FIRST_PARTY = {
        kind: "described",
        description: { ...DESCRIBED.description, firstParty: true },
    } as const;

    beforeEach(() => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-1", real_org_id: "org-1" },
        });
        describeConsentMock.mockResolvedValue(DESCRIBED);
        getCurrentOrgMock.mockResolvedValue({ data: { id: "org-1", name: "Example Org" } });
    });

    afterEach(() => vi.clearAllMocks());

    function holdMark(): () => void {
        let release: () => void = () => undefined;
        markSessionRefusedMock.mockImplementationOnce(
            () =>
                new Promise<undefined>((resolve) => {
                    release = () => resolve(undefined);
                }),
        );
        return () => release();
    }

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    async function expectRedirectOnlyAfterMark(run: Promise<unknown>, release: () => void) {
        run.catch(() => undefined);
        await flush();
        expect(markSessionRefusedMock).toHaveBeenCalledWith("token-example");
        expect(redirectMock).not.toHaveBeenCalled();
        release();
        await expect(run).rejects.toThrow(`NEXT_REDIRECT:${REAUTH}`);
        expect(redirectMock).toHaveBeenCalledTimes(1);
    }

    it("marks the session with its access token, before the redirect, when describe says the session ended", async () => {
        const release = holdMark();
        describeConsentMock.mockResolvedValue({ kind: "refused", reason: "session_ended" });

        await expectRedirectOnlyAfterMark(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
            release,
        );

        expect(markSessionRefusedMock).toHaveBeenCalledTimes(1);
    });

    it("marks the session, before the redirect, when a first-party approve says the session ended", async () => {
        const release = holdMark();
        describeConsentMock.mockResolvedValue(FIRST_PARTY);
        decideConsentMock.mockResolvedValue({ kind: "refused", reason: "session_ended" });

        await expectRedirectOnlyAfterMark(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
            release,
        );
    });

    it("sends a 401 that does not end the session to re-auth with no mark (describe)", async () => {
        describeConsentMock.mockResolvedValue({ kind: "refused", reason: "session_not_live" });

        await expect(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
        ).rejects.toThrow(`NEXT_REDIRECT:${REAUTH}`);

        expect(markSessionRefusedMock).not.toHaveBeenCalled();
    });

    it("sends a 401 that does not end the session to re-auth with no mark (first-party approve)", async () => {
        describeConsentMock.mockResolvedValue(FIRST_PARTY);
        decideConsentMock.mockResolvedValue({ kind: "refused", reason: "session_not_live" });

        await expect(
            OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }),
        ).rejects.toThrow(`NEXT_REDIRECT:${REAUTH}`);

        expect(markSessionRefusedMock).not.toHaveBeenCalled();
    });

    it.each([
        ["invalid_request", "invalid"],
        ["refused", "refused"],
        ["unavailable", "unavailable"],
    ] as const)("keeps the %s state with no flag and no mark", async (reason, state) => {
        describeConsentMock.mockResolvedValue({ kind: "refused", reason });

        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(screen.getByTestId("oauth-consent-decision")).toHaveAttribute(
            "data-initial-state",
            state,
        );
        expect(redirectMock).not.toHaveBeenCalled();
        expect(markSessionRefusedMock).not.toHaveBeenCalled();
    });

    it("makes no ACP call and no mark for an impersonating session", async () => {
        authMock.mockResolvedValue({
            access_token: "token-example",
            user: { id: "user-1", org_id: "org-2", real_org_id: "org-1", is_impersonating: true },
        });

        render(await OAuthConsentPage({ searchParams: params({ request_id: REQUEST_ID }) }));

        expect(describeConsentMock).not.toHaveBeenCalled();
        expect(decideConsentMock).not.toHaveBeenCalled();
        expect(markSessionRefusedMock).not.toHaveBeenCalled();
    });
});
