import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { renderWithToaster, screen, userEvent, waitFor, cleanup } from "@/test/utils";

const { acceptInviteMock, applyMock, updateMock, readyMock } = vi.hoisted(() => ({
    acceptInviteMock: vi.fn(),
    applyMock: vi.fn(),
    updateMock: vi.fn(),
    readyMock: vi.fn(),
}));

vi.mock("@/lib/onboarding/acceptInvite", () => ({ acceptInvite: acceptInviteMock }));
vi.mock("@/lib/sessionHandoffApply", () => ({ applyOrgSessionHandoff: applyMock }));
vi.mock("@/lib/useReadySessionUpdate", () => ({
    useReadySessionUpdate: () => ({
        session: null,
        status: "authenticated",
        update: updateMock,
        sessionReady: readyMock,
    }),
}));

const TOKEN = "e2e-invite-ok";
const locationReplace = vi.fn();

// A variable specifier: Vite refuses a literal import of a missing module when it compiles the file,
// so a test-only commit fails each test by its name instead of the whole file.
const FORM = "@/components/auth/AcceptInviteForm";

async function clickAccept() {
    const { AcceptInviteForm } = (await import(
        /* @vite-ignore */ FORM
    )) as typeof import("@/components/auth/AcceptInviteForm");
    renderWithToaster(<AcceptInviteForm token={TOKEN} />);
    await userEvent.click(screen.getByRole("button", { name: "Accept invite" }));
}

// CHAOS-14917: one click accepts; the new org's session goes in as a sealed handoff, then the page
// opens the org home. A refusal shows one fixed text, never backend text.
describe("AcceptInviteForm", () => {
    beforeEach(() => {
        Object.defineProperty(window, "location", {
            configurable: true,
            writable: true,
            value: { ...window.location, replace: locationReplace },
        });
        applyMock.mockResolvedValue(true);
    });

    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    test("accept: calls the action with the token, applies the handoff for the new org, then goes to /dashboard", async () => {
        acceptInviteMock.mockResolvedValue({
            ok: true,
            orgId: "org-e2e-invited",
            sessionHandoff: "sealed-handoff",
        });

        await clickAccept();

        await waitFor(() => expect(locationReplace).toHaveBeenCalledWith("/dashboard"));
        expect(acceptInviteMock).toHaveBeenCalledWith(TOKEN);
        expect(applyMock).toHaveBeenCalledWith(
            updateMock,
            "sealed-handoff",
            "org-e2e-invited",
            readyMock,
        );
    });

    async function expectRefusalText(reason: string, text: string) {
        acceptInviteMock.mockResolvedValue({ ok: false, reason });

        await clickAccept();

        expect(await screen.findByText(text)).toBeVisible();
        expect(applyMock).not.toHaveBeenCalled();
        expect(locationReplace).not.toHaveBeenCalled();
    }

    test('expired: shows "This invite expired. Ask for a new one."', async () => {
        await expectRefusalText("expired", "This invite expired. Ask for a new one.");
    });

    test('already used: shows "This invite was already used."', async () => {
        await expectRefusalText("used", "This invite was already used.");
    });

    test('wrong account: shows "This invite is for a different email address. Sign in with that address."', async () => {
        await expectRefusalText(
            "wrong_account",
            "This invite is for a different email address. Sign in with that address.",
        );
    });

    test("a handoff that does not apply shows the rejoin text and does not navigate", async () => {
        acceptInviteMock.mockResolvedValue({
            ok: true,
            orgId: "org-e2e-invited",
            sessionHandoff: "sealed-handoff",
        });
        applyMock.mockResolvedValue(false);

        await clickAccept();

        expect(
            await screen.findByText("You joined the organization. Sign in again to open it."),
        ).toBeVisible();
        expect(locationReplace).not.toHaveBeenCalled();
    });
});
