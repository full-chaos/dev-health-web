import { afterEach, describe, expect, it, vi } from "vitest";
import { within } from "@testing-library/react";
import { render, screen } from "@/test/utils";

import PricingPage from "./page";

const { session, subscription } = vi.hoisted(() => ({
    session: vi.fn(),
    subscription: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: session }));
vi.mock("@/lib/billing/actions", () => ({ getSubscription: subscription }));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "https://api.example.invalid" }));

const plans = ["team", "enterprise"].map((key, i) => ({
    key,
    is_active: true,
    prices: [{ interval: "monthly", is_active: true, amount: [1200, 12900][i], currency: "usd" }],
}));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
});

describe("marketing offers without verified billing units", () => {
    it("gives signed-out visitors contact pricing and preserves the Team signup link", async () => {
        const fetchPlans = vi.fn().mockResolvedValue(Response.json(plans));
        vi.stubGlobal("fetch", fetchPlans);
        render(await PricingPage());
        expect(screen.getByRole("link", { name: "Contact us for pricing" })).toBeVisible();
        expect(screen.getByText("Custom pricing")).toBeVisible();
        expect(screen.getByRole("link", { name: "Contact sales" })).toBeVisible();
        expect(screen.queryByText(/\$12|per contributor/i)).toBeNull();
        expect(screen.getByRole("link", { name: "Start free trial" })).toHaveAttribute(
            "href",
            "/auth/signup?plan=team&trial=true",
        );
        expect(screen.queryByText(/forever/i)).toBeNull();
        expect(
            within(screen.getByRole("article", { name: "Community" })).getByRole("link", {
                name: "License",
            }),
        ).toHaveAttribute(
            "href",
            "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md",
        );
        expect(fetchPlans).not.toHaveBeenCalled();
    });

    it.each([
        ["active", plans, "/auth/trial-checkout?plan=team&trial=true"],
        [
            "inactive prices",
            plans.map((p) => ({
                ...p,
                prices: p.prices.map((price) => ({ ...price, is_active: false })),
            })),
            "/auth/trial-checkout?plan=team&trial=true",
        ],
        ["missing", [], "/auth/signup?plan=team&trial=true"],
        ["failed", null, "/auth/signup?plan=team&trial=true"],
    ] as const)(
        "keeps contact pricing and the existing Community action with %s catalog data",
        async (_, data, href) => {
            session.mockResolvedValue({ user: { org_id: "test-org" } });
            subscription.mockResolvedValue({ data: null });
            vi.stubGlobal(
                "fetch",
                vi
                    .fn()
                    .mockResolvedValue(
                        data ? Response.json(data) : new Response(null, { status: 503 }),
                    ),
            );
            render(await PricingPage());
            for (const name of ["Contact us for pricing", "Contact sales"]) {
                expect(screen.getByRole("link", { name })).toHaveAttribute(
                    "href",
                    "mailto:support@fullchaos.studio",
                );
            }
            expect(screen.queryByText(/\$12|per contributor/i)).toBeNull();
            expect(screen.getByRole("link", { name: "Start free trial" })).toHaveAttribute(
                "href",
                href,
            );
        },
    );

    it("retains subscription management for a trialing organization", async () => {
        session.mockResolvedValue({ user: { org_id: "test-org" } });
        subscription.mockResolvedValue({ data: { status: "trialing", trial_end: "2035-01-01" } });
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(plans)));
        render(await PricingPage());
        expect(screen.getByRole("link", { name: "Manage subscription" })).toHaveAttribute(
            "href",
            "/settings/billing",
        );
    });
});
