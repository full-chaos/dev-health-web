/**
 * CHAOS-14903: next-auth's client update() returns without a request while its SessionProvider is
 * loading (next-auth/react: `if (loading) return;`). A password change submitted right after the page
 * loaded must wait for the provider to leave "loading" before it passes the sealed handoff on, never
 * report success over a no-op update.
 */
import { useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, userEvent, waitFor } from "@/test/utils";

const provider = vi.hoisted(() => {
    const state = {
        status: "loading" as "loading" | "authenticated",
        listeners: new Set<() => void>(),
        noOpUpdates: 0,
        handoffs: [] as unknown[],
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

vi.mock("next-auth/react", () => {
    // As the real client: each render's update() closes over that render's `loading` and is a no-op
    // while it was loading, so a caller must use the update() of a later render.
    const updateFor = (loading: boolean) => async (data?: unknown) => {
        if (loading) {
            provider.state.noOpUpdates += 1;
            return undefined;
        }
        provider.state.handoffs.push(data);
        return { user: { id: "user-1" }, expires: "e" };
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
                data: status === "loading" ? null : { user: { id: "user-1" } },
                update: status === "loading" ? updates.loading : updates.ready,
            };
        },
    };
});

import { ChangePasswordSettings } from "./ChangePasswordSettings";

describe("ChangePasswordSettings right after page load (CHAOS-14903)", () => {
    beforeEach(() => {
        provider.state.status = "loading";
        provider.state.noOpUpdates = 0;
        provider.state.handoffs = [];
        vi.stubGlobal(
            "fetch",
            vi.fn().mockResolvedValue(
                new Response(JSON.stringify({ ok: true, sessionHandoff: "sealed-handoff" }), {
                    status: 200,
                }),
            ),
        );
    });

    it("a change submitted while the session provider is still loading waits, then passes the handoff on once", async () => {
        const user = userEvent.setup();
        render(<ChangePasswordSettings />);
        await user.type(screen.getByLabelText("Current password"), "old-password-1");
        await user.type(screen.getByLabelText("New password"), "new-password-long-1");
        await user.type(screen.getByLabelText("Confirm new password"), "new-password-long-1");
        await user.click(screen.getByRole("button", { name: "Change password" }));

        await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(1));
        await new Promise((r) => setTimeout(r, 50));
        expect(
            screen.queryByText("Password changed. Your other sessions were signed out."),
            "no success while the handoff was not applied",
        ).not.toBeInTheDocument();

        provider.state.status = "authenticated";
        provider.emit();

        expect(
            await screen.findByText("Password changed. Your other sessions were signed out."),
        ).toBeInTheDocument();
        expect(provider.state.handoffs).toEqual([{ sessionHandoff: "sealed-handoff" }]);
        expect(provider.state.noOpUpdates, "no update spent while loading").toBe(0);
    });
});
