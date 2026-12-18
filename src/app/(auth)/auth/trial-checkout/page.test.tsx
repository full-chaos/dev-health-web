import { continueToCheckout } from "./checkout";
import { beforeEach, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import TrialCheckoutPage from "./page";

const { session, subscription, checkout } = vi.hoisted(() => ({
    session: vi.fn(),
    subscription: vi.fn(),
    checkout: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: session }));
vi.mock("@/lib/billing/actions", () => ({
    getSubscription: subscription,
    startTrialCheckout: checkout,
}));
vi.mock("next/navigation", () => ({
    redirect: (url: string) => {
        throw new Error("redirect " + url);
    },
}));

const page = () =>
    TrialCheckoutPage({ searchParams: Promise.resolve({ plan: "team", trial: "true" }) });
beforeEach(() => {
    vi.resetAllMocks();
    session.mockResolvedValue({ user: { role: "owner", org_id: "workspace" } });
    subscription.mockResolvedValue({ data: null });
    checkout.mockResolvedValue({ data: { url: "https://checkout.example.test/session" } });
});

it("requires an explicit review step before checkout", async () => {
    render(await page());
    expect(screen.getByRole("button", { name: "Continue" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Cancel" })).toHaveAttribute("href", "/dashboard");
    expect(checkout).not.toHaveBeenCalled();
});

it.each(["active", "trialing", "past_due", "incomplete"])(
    "routes %s subscribers to settings",
    async (status) => {
        subscription.mockResolvedValue({ data: { status } });
        await expect(page()).rejects.toThrow("redirect /org/admin/settings");
        expect(checkout).not.toHaveBeenCalled();
    },
);
it("keeps trial intent when sign-in is needed", async () => {
    session.mockResolvedValue(null);
    await expect(page()).rejects.toThrow("redirect /auth/signin?plan=team&trial=true");
    expect(checkout).not.toHaveBeenCalled();
});
it("does not offer a checkout session on a failed subscription read", async () => {
    subscription.mockResolvedValue({ error: "unavailable" });
    await expect(page()).rejects.toThrow("redirect /dashboard?trial=checkout_failed");
    expect(checkout).not.toHaveBeenCalled();
});
it("does not offer checkout for a non-admin member", async () => {
    session.mockResolvedValue({ user: { role: "member", org_id: "workspace" } });
    await expect(page()).rejects.toThrow("redirect /dashboard");
    expect(subscription).not.toHaveBeenCalled();
    expect(checkout).not.toHaveBeenCalled();
});

it("sends canceled subscribers to billing instead of creating a duplicate checkout", async () => {
    subscription.mockResolvedValue({ data: { status: "canceled" } });
    await expect(page()).rejects.toThrow("redirect /org/admin/settings");
    expect(checkout).not.toHaveBeenCalled();
});
it("requires the same authorized workspace on submission", async () => {
    await expect(continueToCheckout("different")).rejects.toThrow("redirect /dashboard");
    session.mockResolvedValue({
        user: { role: "owner", org_id: "workspace", is_impersonating: true },
    });
    await expect(continueToCheckout("workspace")).rejects.toThrow("redirect /dashboard");
    expect(checkout).not.toHaveBeenCalled();
});
it("rechecks subscription state when continuing", async () => {
    await page();
    subscription.mockResolvedValue({ data: { status: "active" } });
    await expect(continueToCheckout("workspace")).rejects.toThrow("redirect /org/admin/settings");
    expect(checkout).not.toHaveBeenCalled();
});
it("continues only on submit and handles an unavailable checkout", async () => {
    await expect(continueToCheckout("workspace")).rejects.toThrow(
        "redirect https://checkout.example.test/session",
    );
    checkout.mockResolvedValue({ error: "unavailable" });
    await expect(continueToCheckout("workspace")).rejects.toThrow(
        "redirect /dashboard?trial=checkout_failed",
    );
});

it.each(["", "  ", undefined])(
    "refuses a missing workspace binding on submit (%s)",
    async (value) => {
        await expect(continueToCheckout(value as string)).rejects.toThrow("redirect /dashboard");
        expect(subscription).not.toHaveBeenCalled();
        expect(checkout).not.toHaveBeenCalled();
    },
);
it("stops impersonation before onboarding", async () => {
    session.mockResolvedValue({
        user: { role: "admin", is_impersonating: true, needs_onboarding: true },
    });
    await expect(page()).rejects.toThrow("redirect /dashboard");
    expect(checkout).not.toHaveBeenCalled();
});
it("allows a superuser in an organization to review checkout", async () => {
    session.mockResolvedValue({
        user: { org_id: "workspace", role: "member", is_superuser: true },
    });
    render(await page());
    expect(screen.getByRole("button", { name: "Continue" })).toBeVisible();
    expect(checkout).not.toHaveBeenCalled();
});
