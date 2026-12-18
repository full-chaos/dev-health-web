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

// CHAOS-15077: callbacks the sign-in decision must not follow (off-site, protocol-relative, backslash, CRLF).
const UNSAFE_CALLBACKS = [
    "https://evil.example/accept-invite?token=e2e-invite-ok",
    "//evil.example/accept-invite?token=e2e-invite-ok",
    "/\\evil.example/accept-invite?token=e2e-invite-ok",
    "/accept-invite?token=e2e\r\ninvite",
];
const LOOK_ALIKE_CALLBACK = "/accept-invite-x?token=e2e-invite-ok";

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

    // CHAOS-15077: the unsafe callbacks are judged where the sign-in decision is made.
    describe.each(UNSAFE_CALLBACKS)("an unsafe invite callback %j", (callbackUrl) => {
        it("sends a signed-in user to the dashboard, not to the callback", async () => {
            authMock.mockResolvedValue({ user: { needs_onboarding: false } });

            await expect(renderPage({ callbackUrl })).rejects.toThrow("NEXT_REDIRECT:/dashboard");
            expect(redirectMock.mock.calls).toEqual([["/dashboard"]]);
        });

        it("keeps required onboarding ahead of it", async () => {
            authMock.mockResolvedValue({ user: { needs_onboarding: true } });

            await expect(renderPage({ callbackUrl })).rejects.toThrow(
                "NEXT_REDIRECT:/auth/onboard",
            );
            expect(redirectMock.mock.calls).toEqual([["/auth/onboard"]]);
        });

        it("hands neither the form nor the card the callback when signed out", async () => {
            const ui = await renderPage({ callbackUrl });
            render(ui as React.ReactElement);

            expect(screen.getByTestId("login-form")).toHaveAttribute("data-callback-url", "");
            expect(screen.getByTestId("auth-card")).toHaveAttribute("data-callback-url", "");
            expect(screen.getByTestId("auth-card")).toHaveAttribute(
                "data-signup-href",
                "/auth/signup",
            );
        });
    });

    it("a look-alike of the invite path does not skip required onboarding", async () => {
        authMock.mockResolvedValue({ user: { needs_onboarding: true } });

        await expect(renderPage({ callbackUrl: LOOK_ALIKE_CALLBACK })).rejects.toThrow(
            "NEXT_REDIRECT:/auth/onboard",
        );
        expect(redirectMock.mock.calls).toEqual([["/auth/onboard"]]);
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

    it("shows the form with the callbackUrl, not a redirect, when a consent re-auth meets a session that still reads", async () => {
        authMock.mockResolvedValue({ user: { needs_onboarding: false } });

        const ui = await renderPage({
            callbackUrl: "/oauth/consent?request_id=abc",
            reauth: "consent",
        });
        render(ui as React.ReactElement);

        expect(redirectMock).not.toHaveBeenCalled();
        expect(screen.getByTestId("login-form")).toHaveAttribute(
            "data-callback-url",
            "/oauth/consent?request_id=abc",
        );
    });

    it("still redirects a signed-in user for any other reauth value", async () => {
        authMock.mockResolvedValue({ user: { needs_onboarding: false } });

        await expect(renderPage({ callbackUrl: "/acr/device", reauth: "other" })).rejects.toThrow(
            "NEXT_REDIRECT:/acr/device",
        );
    });
});

it("resumes the fixed Team checkout after a protected route sign-in", async () => {
    authMock.mockResolvedValue({ user: { org_id: "workspace", needs_onboarding: false } });
    await expect(
        renderPage({ callbackUrl: "/auth/trial-checkout?plan=team&trial=true" }),
    ).rejects.toThrow("NEXT_REDIRECT:/auth/trial-checkout?plan=team&trial=true");
});
it.each<Record<string, string>>([
    { from: "reset" },
    { reauth: "consent" },
    { callbackUrl: "/accept-invite?token=invite" },
])("keeps the primary sign-in flow for %j", async (params) => {
    authMock.mockResolvedValue(null);
    render(await renderPage({ ...params, plan: "team", trial: "true" }));
    expect(screen.getByTestId("login-form")).toHaveAttribute("data-trial-intent", "false");
    expect(screen.queryByText(/hosted Team trial/i)).toBeNull();
});
