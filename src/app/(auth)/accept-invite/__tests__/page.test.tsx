import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const authMock = vi.fn();
const acceptInviteMock = vi.fn();

vi.mock("@/lib/auth", () => ({
    auth: () => authMock(),
}));

vi.mock("@/lib/onboarding/acceptInvite", () => ({
    acceptInvite: (token: string) => acceptInviteMock(token),
}));

vi.mock("@/components/auth/AcceptInviteForm", () => ({
    AcceptInviteForm: ({ token }: { token: string }) => (
        <div data-testid="accept-invite-form" data-token={token}>
            <button type="button">Accept invite</button>
        </div>
    ),
}));

const TOKEN = "e2e-invite-ok";
const RETURN = `%2Faccept-invite%3Ftoken%3D${TOKEN}`;

// A variable specifier: Vite refuses a literal import of a missing module when it compiles the file,
// so a test-only commit fails each test by its name instead of the whole file.
const PAGE = "@/app/(auth)/accept-invite/page";
const loadPage = () => import(/* @vite-ignore */ PAGE) as Promise<typeof import("../page")>;

async function renderPage(params: Record<string, string> = {}) {
    const { default: AcceptInvitePage } = await loadPage();
    const ui = await AcceptInvitePage({ searchParams: Promise.resolve(params) });
    return render(ui as React.ReactElement);
}

// CHAOS-14917: the invite email links /accept-invite?token=... The page never calls the backend on
// load; the accept is one click, through a server action.
describe("AcceptInvitePage", () => {
    beforeEach(() => {
        authMock.mockResolvedValue(null);
        vi.stubGlobal("fetch", vi.fn());
    });

    afterEach(() => {
        vi.clearAllMocks();
        vi.unstubAllGlobals();
    });

    it("signed out: links to sign-in and sign-up carry the invite as callbackUrl", async () => {
        await renderPage({ token: TOKEN });

        expect(
            screen.getByText("Sign in or create an account to accept this invite."),
        ).toBeVisible();
        expect(screen.getByRole("link", { name: "Sign In" })).toHaveAttribute(
            "href",
            `/auth/signin?callbackUrl=${RETURN}`,
        );
        expect(screen.getByRole("link", { name: "Create account" })).toHaveAttribute(
            "href",
            `/auth/signup?callbackUrl=${RETURN}`,
        );
        expect(screen.queryByTestId("accept-invite-form")).toBeNull();
    });

    it("signed in: shows the accept button and does not call the backend on render", async () => {
        authMock.mockResolvedValue({
            access_token: "session-access",
            user: { id: "user-1", needs_onboarding: true },
            expires: "2099-01-01T00:00:00.000Z",
        });

        await renderPage({ token: TOKEN });

        expect(screen.getByTestId("accept-invite-form")).toHaveAttribute("data-token", TOKEN);
        expect(screen.getByRole("button", { name: "Accept invite" })).toBeVisible();
        expect(fetch).not.toHaveBeenCalled();
        expect(acceptInviteMock).not.toHaveBeenCalled();
    });

    it("no token: shows the broken-link text and no accept button", async () => {
        authMock.mockResolvedValue({
            access_token: "session-access",
            user: { id: "user-1" },
            expires: "2099-01-01T00:00:00.000Z",
        });

        await renderPage({});

        expect(
            screen.getByText("This invite link does not work. Ask for a new one."),
        ).toBeVisible();
        expect(screen.queryByRole("button", { name: "Accept invite" })).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });

    it("sets referrer no-referrer in the page metadata", async () => {
        const page = await loadPage();
        expect(page.metadata).toMatchObject({ referrer: "no-referrer" });
    });
});
