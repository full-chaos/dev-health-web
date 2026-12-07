import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const redirectMock = vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
});
const authMock = vi.fn();
const providersMock = vi.fn();

vi.mock("next/navigation", () => ({
    redirect: (url: string) => redirectMock(url),
}));

vi.mock("@/lib/auth", () => ({
    auth: () => authMock(),
    getAvailableSocialProviders: () => providersMock(),
}));

vi.mock("@/components/auth/LoginForm", () => ({
    LoginForm: (props: { callbackUrl?: string; plan?: string; trialIntent?: boolean }) => (
        <div
            data-testid="login-form"
            data-callback-url={props.callbackUrl ?? ""}
            data-plan={props.plan ?? ""}
            data-trial-intent={props.trialIntent ? "true" : "false"}
        />
    ),
}));

vi.mock("@/components/auth/AuthCard", () => ({
    AuthCard: ({
        children,
        callbackUrl,
        signUpHref,
    }: {
        callbackUrl?: string;
        children: React.ReactNode;
        signUpHref?: string;
    }) => (
        <section
            data-testid="auth-card"
            data-callback-url={callbackUrl ?? ""}
            data-signup-href={signUpHref ?? ""}
        >
            {children}
        </section>
    ),
}));

vi.mock("@/components/auth/SocialLoginError", () => ({
    SocialLoginError: ({ error }: { error: string }) => <span>{error}</span>,
}));

import SignInPage from "./page";

// CHAOS-14224: the sign-in page has no raw provider id form, with the switch on or off.
const PROVIDER_ENTRY = /provider id/i;

async function renderPage(params: Record<string, string> = {}) {
    return SignInPage({ searchParams: Promise.resolve(params) });
}

describe("SignInPage", () => {
    beforeEach(() => {
        authMock.mockResolvedValue(null);
        providersMock.mockReturnValue(["github"]);
    });

    afterEach(() => {
        vi.clearAllMocks();
    });

    // CHAOS-12096: a sign-out whose Ops session revoke failed twice lands here with this notice.
    it("shows the partial sign-out notice when the Ops session revoke failed", async () => {
        const ui = await renderPage({ signedOut: "partial" });
        render(ui as React.ReactElement);

        expect(
            screen.getByText("Signed out on this device; other sessions may stay active."),
        ).toBeVisible();
    });

    it.each([{}, { signedOut: "yes" }] as Record<string, string>[])(
        "shows no partial sign-out notice for %o",
        async (params) => {
            const ui = await renderPage(params);
            render(ui as React.ReactElement);

            expect(screen.queryByText(/other sessions may stay active/u)).toBeNull();
        },
    );

    it("passes the callbackUrl to the login form and auth card", async () => {
        const ui = await renderPage({ callbackUrl: "/acr/device" });
        render(ui as React.ReactElement);

        expect(screen.getByTestId("auth-card")).toHaveAttribute("data-callback-url", "/acr/device");
        expect(screen.getByTestId("auth-card")).toHaveAttribute(
            "data-signup-href",
            "/auth/signup?callbackUrl=%2Facr%2Fdevice",
        );
        expect(screen.getByTestId("login-form")).toHaveAttribute(
            "data-callback-url",
            "/acr/device",
        );
    });

    it("redirects an already-authenticated user to the callbackUrl", async () => {
        authMock.mockResolvedValue({
            user: { needs_onboarding: false },
        });

        await expect(renderPage({ callbackUrl: "/acr/device" })).rejects.toThrow(
            "NEXT_REDIRECT:/acr/device",
        );
    });

    it("keeps required onboarding ahead of the callbackUrl", async () => {
        authMock.mockResolvedValue({
            user: { needs_onboarding: true },
        });

        await expect(renderPage({ callbackUrl: "/acr/device" })).rejects.toThrow(
            "NEXT_REDIRECT:/auth/onboard",
        );
    });

    // CHAOS-14917: the invitee usually has no org yet; the invite link is how they get one.
    it("sends a signed-in user who needs onboarding to the accept-invite callback", async () => {
        authMock.mockResolvedValue({
            user: { needs_onboarding: true },
        });

        await expect(
            renderPage({ callbackUrl: "/accept-invite?token=e2e-invite-ok" }),
        ).rejects.toThrow("NEXT_REDIRECT:/accept-invite?token=e2e-invite-ok");
    });

    it("ignores auth-page callback targets and falls back to the dashboard", async () => {
        const ui = await renderPage({ callbackUrl: "/auth/signin" });
        render(ui as React.ReactElement);

        expect(screen.getByTestId("login-form")).toHaveAttribute("data-callback-url", "");
        expect(screen.getByTestId("auth-card")).toHaveAttribute("data-signup-href", "/auth/signup");
    });

    it("shows no provider id field while the switch is off", async () => {
        vi.stubEnv("AUTH_SSO_ENABLED", "");
        try {
            const ui = await renderPage();
            render(ui as React.ReactElement);
            expect(screen.queryByLabelText(PROVIDER_ENTRY)).toBeNull();
            expect(screen.queryByRole("button", { name: /single sign-on/i })).toBeNull();
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it("shows no provider id field or single sign-on button while the switch is on", async () => {
        vi.stubEnv("AUTH_SSO_ENABLED", "true");
        try {
            const ui = await renderPage({ callbackUrl: "/acr/device" });
            render(ui as React.ReactElement);
            expect(screen.getByTestId("login-form")).toBeVisible();
            expect(screen.queryByLabelText(PROVIDER_ENTRY)).toBeNull();
            expect(screen.queryByLabelText(/protocol/i)).toBeNull();
            expect(screen.queryByRole("button", { name: /single sign-on/i })).toBeNull();
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
