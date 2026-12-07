import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, userEvent } from "@/test/utils";

const nav = vi.hoisted(() => ({ pathname: "" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));
vi.mock("@/lib/admin/server", () => ({
    rotateCustomerPushToken: vi.fn(),
    revokeCustomerPushToken: vi.fn(),
    createCustomerPushToken: vi.fn(),
}));

import { createCustomerPushToken, rotateCustomerPushToken } from "@/lib/admin/server";
import { CustomerPushTokenList } from "./CustomerPushTokenList";
import { CreateCustomerPushTokenForm } from "./CreateCustomerPushTokenForm";
import { TokenRevealProvider } from "./TokenRevealProvider";
import CustomerPushSourceLayout from "@/app/(app)/org/admin/integrations/[provider]/customer-push/[source_id]/layout";
import type { CustomerPushToken, CustomerPushTokenCreateResponse } from "@/lib/admin/types";

/*
 * CHAOS-15098: a rotate that succeeds can lose its one-time reveal. The reveal lives only in the
 * TokenRow's local state (CustomerPushTokenList.tsx:49, set at :61, shown at :80-89). The rotate
 * action revalidates the page (customer-push.ts:119), so the server re-renders the list. When that
 * render's list read fails, the page passes an empty list (credentials page.tsx:51
 * `tokensResult.data ?? []`), and the list takes its empty branch (:189), which unmounts every
 * TokenRow. The next good render mounts the rows again with fresh state. The old row shows its
 * server state Revoked, the new row is listed, and the new token's plaintext is never shown again.
 */
const BASE = "/org/admin/integrations/github/customer-push/src-1";
const CREDENTIALS = `${BASE}/credentials`;

const OLD: CustomerPushToken = {
    id: "tok-old",
    org_id: "org-1",
    source_id: "src-1",
    name: "CI runner",
    token_prefix: "fcpush_old",
    scopes: [],
    expires_at: null,
    revoked_at: null,
    last_used_at: null,
    created_at: "2026-01-01T00:00:00Z",
};
const ROTATED: CustomerPushTokenCreateResponse = {
    id: "tok-new",
    org_id: "org-1",
    source_id: "src-1",
    name: "CI runner",
    token: "fcpush_rotatedplaintext",
    token_prefix: "fcpush_rot",
    scopes: [],
    expires_at: null,
    created_at: "2026-01-02T00:00:00Z",
};
const AFTER_ROTATE: CustomerPushToken[] = [
    { ...OLD, revoked_at: "2026-01-02T00:00:00Z" },
    {
        id: ROTATED.id,
        org_id: ROTATED.org_id,
        source_id: ROTATED.source_id,
        name: ROTATED.name,
        token_prefix: ROTATED.token_prefix,
        scopes: ROTATED.scopes,
        expires_at: ROTATED.expires_at,
        revoked_at: null,
        last_used_at: null,
        created_at: ROTATED.created_at,
    },
];

/** The source layout's provider (keyed by the source id, as the layout renders it) around page content. */
function inSource(child: React.ReactNode, sourceId = "src-1") {
    return <TokenRevealProvider key={sourceId}>{child}</TokenRevealProvider>;
}

function list(tokens: CustomerPushToken[], sourceId = "src-1") {
    return inSource(
        <CustomerPushTokenList tokens={tokens} newTokenHref="/new" examplesHref="/examples" />,
        sourceId,
    );
}

const REVEAL = "CI runner — token created";
const revealShown = () => screen.queryByText(REVEAL) !== null;

async function rotateOld() {
    vi.mocked(rotateCustomerPushToken).mockResolvedValue({ data: ROTATED } as never);
    const view = render(list([OLD]));
    await userEvent.click(screen.getByRole("button", { name: "Rotate" }));
    expect(await screen.findByText(REVEAL)).toBeInTheDocument();
    return view;
}

describe("CustomerPushTokenList one-time reveal after a rotate (CHAOS-15098)", () => {
    beforeEach(() => {
        nav.pathname = CREDENTIALS;
    });
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it("control: the reveal survives the revalidated re-render of the list", async () => {
        const view = await rotateOld();
        view.rerender(list(AFTER_ROTATE));
        expect(revealShown(), "a re-render with the rotated list keeps the reveal").toBe(true);
        expect(screen.getByText("fcpush_rotatedplaintext")).toBeInTheDocument();
    });

    it("red: the reveal survives a re-render whose list read failed, then a good one", async () => {
        const view = await rotateOld();
        // The revalidated render's list read failed: the page passes [] (page.tsx:51).
        view.rerender(list([]));
        // The next render reads the list again: old row revoked, new row listed.
        view.rerender(list(AFTER_ROTATE));
        expect(
            revealShown(),
            "CHAOS-15098: the one-time reveal is lost when a failed list read unmounts its TokenRow (the reveal is row-local state)",
        ).toBe(true);
    });

    it("branch 2: the reveal survives the page switching to the entitlement gate and back", async () => {
        const view = await rotateOld();
        // page.tsx:25-38: a failed entitlement read renders the upgrade gate instead of the list.
        view.rerender(inSource(<div>Upgrade to use customer push</div>));
        view.rerender(list(AFTER_ROTATE));
        expect(revealShown(), "CHAOS-15098: the reveal survives the gate render").toBe(true);
    });

    it("the reveal is gone after navigating off the page and back", async () => {
        const view = await rotateOld();
        nav.pathname = `${BASE}/examples`;
        view.rerender(inSource(<div>Examples</div>));
        nav.pathname = CREDENTIALS;
        view.rerender(list(AFTER_ROTATE));
        expect(revealShown(), "the one-time token is not shown again after leaving the page").toBe(
            false,
        );
    });

    it("another source does not show the reveal", async () => {
        const view = await rotateOld();
        view.rerender(list(AFTER_ROTATE, "src-2"));
        expect(revealShown(), "a different source id starts with no reveal").toBe(false);
    });

    it("dismiss clears the reveal", async () => {
        const view = await rotateOld();
        await userEvent.click(screen.getByRole("button", { name: "Done" }));
        expect(revealShown(), "Done hides the reveal").toBe(false);
        view.rerender(list(AFTER_ROTATE));
        expect(revealShown(), "a later render does not bring it back").toBe(false);
    });
});

describe("CreateCustomerPushTokenForm one-time reveal (CHAOS-15098)", () => {
    beforeEach(() => {
        nav.pathname = `${CREDENTIALS}/new`;
    });
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    function form() {
        return inSource(
            <CreateCustomerPushTokenForm
                sourceId="src-1"
                examplesHref="/examples"
                credentialsHref="/credentials"
            />,
        );
    }

    it("the create reveal survives the page content switching and back", async () => {
        vi.mocked(createCustomerPushToken).mockResolvedValue({ data: ROTATED } as never);
        const view = render(form());
        await userEvent.click(screen.getByRole("button", { name: "Create credential" }));
        expect(await screen.findByText(REVEAL)).toBeInTheDocument();
        view.rerender(inSource(<div>Upgrade to use customer push</div>));
        view.rerender(form());
        expect(revealShown(), "CHAOS-15098: the create reveal survives a remount of the form").toBe(
            true,
        );
    });
});

describe("the [source_id] layout (CHAOS-15098)", () => {
    it("renders the reveal provider keyed by the source id", async () => {
        const element = await CustomerPushSourceLayout({
            children: null,
            params: Promise.resolve({ provider: "github", source_id: "src-1" }),
        });
        expect(element.type).toBe(TokenRevealProvider);
        expect(element.key).toBe("src-1");
    });
});
