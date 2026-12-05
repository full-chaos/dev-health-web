/**
 * CHAOS-14898: next-auth's client update() returns without a request while its SessionProvider is
 * loading (next-auth/react: `if (loading) return;`). A switch made right after the page loaded must
 * wait for the provider to leave "loading" before it updates, never spend its tries on no-ops.
 */
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "@/test/utils";

const provider = vi.hoisted(() => {
    const state = {
        status: "loading" as "loading" | "authenticated",
        orgId: "org-empty",
        listeners: new Set<() => void>(),
        noOpUpdates: 0,
        realUpdates: 0,
    };
    const emit = () => state.listeners.forEach((l) => l());
    return {
        state,
        emit,
        subscribe(listener: () => void) {
            state.listeners.add(listener);
            return () => state.listeners.delete(listener);
        },
    };
});

const mockRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mockRefresh }) }));

vi.mock("next-auth/react", () => {
    // As the real client: each render's update() closes over that render's `loading` and is a no-op
    // while it was loading, so a caller must use the update() of a later render.
    const updateFor = (loading: boolean) => async () => {
        if (loading) {
            provider.state.noOpUpdates += 1;
            return undefined;
        }
        provider.state.realUpdates += 1;
        provider.state.orgId = "org-data";
        provider.emit();
        return { user: { org_id: provider.state.orgId }, expires: "e" };
    };
    const updates = { loading: updateFor(true), ready: updateFor(false) };
    return {
        useSession: () => {
            const status = useSyncExternalStore(
                provider.subscribe,
                () => provider.state.status,
                () => provider.state.status,
            );
            return {
                status,
                data: status === "loading" ? null : { user: { org_id: provider.state.orgId } },
                update: status === "loading" ? updates.loading : updates.ready,
            };
        },
        getSession: async () => ({ user: { org_id: provider.state.orgId }, expires: "e" }),
    };
});

import { OrgSwitcher } from "./OrgSwitcher";

const ORGS = {
    active_org_id: "org-empty",
    organizations: [
        { id: "org-empty", slug: "empty", name: "Empty Org", role: "member", has_data: false },
        { id: "org-data", slug: "data", name: "Data Org", role: "admin", has_data: true },
    ],
};

describe("OrgSwitcher right after page load (CHAOS-14898)", () => {
    beforeEach(() => {
        provider.state.status = "loading";
        provider.state.orgId = "org-empty";
        provider.state.noOpUpdates = 0;
        provider.state.realUpdates = 0;
        mockRefresh.mockReset();
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) =>
                String(input) === "/api/auth/organizations"
                    ? Response.json(ORGS)
                    : Response.json({ org_id: "org-data", sessionHandoff: "sealed-handoff" }),
            ),
        );
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("a switch made while the session provider is still loading waits, then switches once with no error", async () => {
        render(<OrgSwitcher />);
        fireEvent.change(await screen.findByLabelText(/organization/i), {
            target: { value: "org-data" },
        });
        // The provider finishes loading a moment later.
        setTimeout(() => {
            provider.state.status = "authenticated";
            provider.emit();
        }, 50);
        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(screen.queryByText("Could not switch organization")).toBeNull();
        expect(provider.state.noOpUpdates, "no update spent while the provider was loading").toBe(
            0,
        );
        expect(provider.state.realUpdates).toBe(1);
    });

    it("a provider that never leaves loading: after the 15 s bound the existing error, no update, no hang", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
        render(<OrgSwitcher />);
        fireEvent.change(await screen.findByLabelText(/organization/i), {
            target: { value: "org-data" },
        });
        await vi.advanceTimersByTimeAsync(15_000);
        expect(await screen.findByText("Could not switch organization")).toBeInTheDocument();
        expect(provider.state.noOpUpdates + provider.state.realUpdates).toBe(0);
        expect(mockRefresh).not.toHaveBeenCalled();
    });
});
