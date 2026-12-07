import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, userEvent } from "@/test/utils";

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

/*
 * CHAOS-15098 r1 (Codex O1, O2): the provider must keep one reveal per owner (a second rotate must not
 * replace an undismissed first one), and an action answer that arrives after the user left the page and
 * came back must not show a reveal (the answer belongs to the earlier visit).
 */
const TOKEN_A: CustomerPushToken = {
    ...OLD,
    id: "tok-a",
    name: "runner A",
    token_prefix: "fcpush_a",
};
const TOKEN_B: CustomerPushToken = {
    ...OLD,
    id: "tok-b",
    name: "runner B",
    token_prefix: "fcpush_b",
};
const ROTATED_A: CustomerPushTokenCreateResponse = {
    ...ROTATED,
    id: "tok-a2",
    name: "runner A",
    token: "fcpush_plaintext_of_a",
};
const ROTATED_B: CustomerPushTokenCreateResponse = {
    ...ROTATED,
    id: "tok-b2",
    name: "runner B",
    token: "fcpush_plaintext_of_b",
};
const shown = (text: string) => screen.queryByText(text) !== null;

/** A rotate / create answer the test resolves when it chooses. */
function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((r) => {
        resolve = r;
    });
    return { promise, resolve };
}

describe("CHAOS-15098 r1: one reveal per owner (O1)", () => {
    beforeEach(() => {
        nav.pathname = CREDENTIALS;
    });
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    async function rotateBoth() {
        vi.mocked(rotateCustomerPushToken).mockImplementation(async (id: string) =>
            id === TOKEN_A.id ? ({ data: ROTATED_A } as never) : ({ data: ROTATED_B } as never),
        );
        render(list([TOKEN_A, TOKEN_B]));
        await userEvent.click(screen.getAllByRole("button", { name: "Rotate" })[0]);
        expect(await screen.findByText("fcpush_plaintext_of_a")).toBeInTheDocument();
        // A's row is now its reveal; B's row is the only one with a Rotate button.
        await userEvent.click(screen.getByRole("button", { name: "Rotate" }));
        expect(await screen.findByText("fcpush_plaintext_of_b")).toBeInTheDocument();
    }

    it("a second rotate on the page keeps the first, undismissed reveal", async () => {
        await rotateBoth();
        expect(
            shown("fcpush_plaintext_of_a"),
            "CHAOS-15098: rotating token B replaces token A's undismissed one-time reveal (the provider keeps a single reveal slot)",
        ).toBe(true);
    });

    it("Done on B's reveal removes only B's", async () => {
        await rotateBoth();
        const dones = screen.getAllByRole("button", { name: "Done" });
        await userEvent.click(dones[dones.length - 1]);
        expect(shown("fcpush_plaintext_of_b"), "B's reveal is dismissed").toBe(false);
        expect(
            shown("fcpush_plaintext_of_a"),
            "CHAOS-15098: after Done on B, token A's undismissed reveal must still be shown (the provider keeps a single reveal slot)",
        ).toBe(true);
    });
});

describe("CHAOS-15098 r1: a late answer after leaving the page shows nothing (O2)", () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it("rotate: the answer resolves after a visit to another page and back", async () => {
        nav.pathname = CREDENTIALS;
        const answer = deferred<unknown>();
        vi.mocked(rotateCustomerPushToken).mockReturnValue(answer.promise as never);
        const view = render(list([OLD]));
        await userEvent.click(screen.getByRole("button", { name: "Rotate" }));
        nav.pathname = `${CREDENTIALS}/new`;
        view.rerender(inSource(<div>Create credential form</div>));
        nav.pathname = CREDENTIALS;
        view.rerender(list(AFTER_ROTATE));
        await act(async () => {
            answer.resolve({ data: ROTATED });
            await answer.promise;
        });
        expect(
            shown("fcpush_rotatedplaintext"),
            "CHAOS-15098: a rotate answer that arrives after the user left the page and came back shows the plaintext (the earlier visit's handler writes into the still-mounted provider)",
        ).toBe(false);
    });

    it("create: the answer resolves after a visit to another page and back", async () => {
        nav.pathname = `${CREDENTIALS}/new`;
        const answer = deferred<unknown>();
        vi.mocked(createCustomerPushToken).mockReturnValue(answer.promise as never);
        const form = () =>
            inSource(
                <CreateCustomerPushTokenForm
                    sourceId="src-1"
                    examplesHref="/examples"
                    credentialsHref="/credentials"
                />,
            );
        const view = render(form());
        await userEvent.click(screen.getByRole("button", { name: "Create credential" }));
        nav.pathname = CREDENTIALS;
        view.rerender(list([OLD]));
        nav.pathname = `${CREDENTIALS}/new`;
        view.rerender(form());
        await act(async () => {
            answer.resolve({ data: ROTATED });
            await answer.promise;
        });
        expect(
            shown("fcpush_rotatedplaintext"),
            "CHAOS-15098: a create answer that arrives after the user left the page and came back shows the plaintext (the earlier visit's handler writes into the still-mounted provider)",
        ).toBe(false);
    });

    it("control: a same-path revalidation while the answer is pending still shows the reveal", async () => {
        nav.pathname = CREDENTIALS;
        const answer = deferred<unknown>();
        vi.mocked(rotateCustomerPushToken).mockReturnValue(answer.promise as never);
        const view = render(list([OLD]));
        await userEvent.click(screen.getByRole("button", { name: "Rotate" }));
        view.rerender(list(AFTER_ROTATE));
        await act(async () => {
            answer.resolve({ data: ROTATED });
            await answer.promise;
        });
        expect(shown("fcpush_rotatedplaintext"), "the same visit's answer shows its reveal").toBe(
            true,
        );
    });
});
