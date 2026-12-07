import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, userEvent } from "@/test/utils";

vi.mock("@/lib/admin/server", () => ({
    rotateCustomerPushToken: vi.fn(),
    revokeCustomerPushToken: vi.fn(),
}));

import { rotateCustomerPushToken } from "@/lib/admin/server";
import { CustomerPushTokenList } from "./CustomerPushTokenList";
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

function list(tokens: CustomerPushToken[]) {
    return <CustomerPushTokenList tokens={tokens} newTokenHref="/new" examplesHref="/examples" />;
}

async function rotateOld() {
    vi.mocked(rotateCustomerPushToken).mockResolvedValue({ data: ROTATED } as never);
    const view = render(list([OLD]));
    await userEvent.click(screen.getByRole("button", { name: "Rotate" }));
    expect(await screen.findByText("CI runner — token created")).toBeInTheDocument();
    return view;
}

describe("CustomerPushTokenList one-time reveal after a rotate (CHAOS-15098)", () => {
    afterEach(() => {
        cleanup();
        vi.clearAllMocks();
    });

    it("control: the reveal survives the revalidated re-render of the list", async () => {
        const view = await rotateOld();
        view.rerender(list(AFTER_ROTATE));
        expect(
            screen.queryByText("CI runner — token created") !== null,
            "a re-render with the rotated list keeps the reveal",
        ).toBe(true);
        expect(screen.getByText("fcpush_rotatedplaintext")).toBeInTheDocument();
    });

    it("red: the reveal survives a re-render whose list read failed, then a good one", async () => {
        const view = await rotateOld();
        // The revalidated render's list read failed: the page passes [] (page.tsx:51).
        view.rerender(list([]));
        // The next render reads the list again: old row revoked, new row listed.
        view.rerender(list(AFTER_ROTATE));
        expect(
            screen.queryByText("CI runner — token created") !== null,
            "CHAOS-15098: the one-time reveal is lost when a failed list read unmounts its TokenRow (the reveal is row-local state)",
        ).toBe(true);
    });
});
