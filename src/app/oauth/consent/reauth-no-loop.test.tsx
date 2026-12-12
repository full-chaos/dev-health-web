import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const redirectMock = vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
});
const authMock = vi.fn();
const describeConsentMock = vi.fn();
const decideConsentMock = vi.fn();

vi.mock("next/navigation", () => ({ redirect: (url: string) => redirectMock(url) }));
vi.mock("@/lib/auth", () => ({
    auth: () => authMock(),
    getAvailableSocialProviders: () => ["github"],
}));
vi.mock("@/lib/auth/oauthConsent", () => ({
    describeConsent: (input: unknown) => describeConsentMock(input),
    decideConsent: (input: unknown) => decideConsentMock(input),
}));
vi.mock("@/lib/sessionRefused", () => ({ markSessionRefused: vi.fn(async () => undefined) }));
vi.mock("@/lib/admin/server/orgs", () => ({ getCurrentOrg: vi.fn() }));
vi.mock("@/components/oauth/OAuthConsentDecision", () => ({ OAuthConsentDecision: () => null }));
vi.mock("@/components/auth/LoginForm", () => ({
    LoginForm: (props: { callbackUrl?: string }) => (
        <div data-testid="login-form" data-callback-url={props.callbackUrl ?? ""} />
    ),
}));
vi.mock("@/components/auth/AuthCard", () => ({
    AuthCard: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
}));
vi.mock("@/components/auth/SocialLoginError", () => ({ SocialLoginError: () => null }));

import SignInPage from "@/app/(auth)/auth/signin/page";
import OAuthConsentPage from "./page";

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const SESSION = {
    access_token: "token-example",
    user: { id: "user-1", org_id: "org-1", real_org_id: "org-1", needs_onboarding: false },
};
const DESCRIBED = {
    kind: "described",
    description: {
        clientId: "example-mcp-client",
        clientName: "Example MCP Client",
        clientClass: "browser",
        firstParty: true,
        resource: "https://mcp.example.test/mcp",
        audience: "acr-mcp",
        scope: "acr:mcp",
        csrfToken: "csrf-example-1",
    },
} as const;

async function firstHop(): Promise<Record<string, string>> {
    let target = "";
    try {
        await OAuthConsentPage({ searchParams: Promise.resolve({ request_id: REQUEST_ID }) });
    } catch (error) {
        target = String((error as Error).message).replace(/^NEXT_REDIRECT:/u, "");
    }
    expect(target).toMatch(/^\/auth\/signin\?/u);
    return Object.fromEntries(new URL(target, "http://web.example.test").searchParams);
}

async function secondHop(searchParams: Record<string, string>): Promise<void> {
    redirectMock.mockClear();
    const ui = await SignInPage({ searchParams: Promise.resolve(searchParams) });
    render(ui as React.ReactElement);
}

describe("consent re-auth does not loop", () => {
    beforeEach(() => {
        authMock.mockResolvedValue(SESSION);
    });

    afterEach(() => vi.clearAllMocks());

    it.each(["session_ended", "session_not_live"] as const)(
        "shows the sign-in form after a describe %s refusal while the session still reads",
        async (reason) => {
            describeConsentMock.mockResolvedValue({ kind: "refused", reason });

            await secondHop(await firstHop());

            expect(redirectMock).not.toHaveBeenCalled();
            expect(screen.getByTestId("login-form")).toHaveAttribute(
                "data-callback-url",
                `/oauth/consent?request_id=${REQUEST_ID}`,
            );
        },
    );

    it.each(["session_ended", "session_not_live"] as const)(
        "shows the sign-in form after a first-party approve %s refusal while the session still reads",
        async (reason) => {
            describeConsentMock.mockResolvedValue(DESCRIBED);
            decideConsentMock.mockResolvedValue({ kind: "refused", reason });

            await secondHop(await firstHop());

            expect(redirectMock).not.toHaveBeenCalled();
            expect(screen.getByTestId("login-form")).toBeVisible();
        },
    );
});
