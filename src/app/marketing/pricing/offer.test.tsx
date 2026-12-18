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

const paidPlan = {
    key: "team",
    is_active: true,
    prices: [{ interval: "monthly", is_active: true, amount: 1200, currency: "usd" }],
};
const admin = { user: { org_id: "test-org", role: "admin" } };
const support = "mailto:support@fullchaos.studio";

async function renderPricing(response = Response.json([paidPlan])) {
    const catalog = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", catalog);
    render(await PricingPage());
    return catalog;
}

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
});

describe("public plan actions", () => {
    it("links to hosted terms before signup", async () => {
        await renderPricing();
        const terms = within(screen.getByRole("region", { name: "Hosted service terms" }));
        for (const [name, id] of [
            ["Trials and billing", "trials-and-billing"],
            ["Cancellation", "cancellation"],
            ["Export and deletion", "termination-and-data"],
        ]) {
            expect(terms.getByRole("link", { name })).toHaveAttribute(
                "href",
                "/marketing/terms#" + id,
            );
        }
    });

    it("uses only public billing data for signed-out visitors", async () => {
        const catalog = await renderPricing();
        expect(screen.getByRole("link", { name: "Try hosted Team" })).toHaveAttribute(
            "href",
            "/auth/signup?plan=team&trial=true",
        );
        expect(screen.getByText(/eligibility/i)).toBeVisible();
        expect(screen.getByRole("link", { name: "Contact us for pricing" })).toHaveAttribute(
            "href",
            support,
        );
        expect(screen.getByRole("link", { name: "Contact sales" })).toHaveAttribute(
            "href",
            support,
        );
        expect(screen.getByText("Custom pricing")).toBeVisible();
        expect(
            screen.queryByText(
                /most popular|unlimited|SLA guarantees|per contributor|up to 5 repos/i,
            ),
        ).toBeNull();
        expect(screen.queryByText(/forever/i)).toBeNull();
        expect(
            within(screen.getByRole("article", { name: "Community" })).getByRole("link", {
                name: "License",
            }),
        ).toHaveAttribute(
            "href",
            "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md",
        );
        expect(catalog).toHaveBeenCalledTimes(1);
        expect(subscription).not.toHaveBeenCalled();
    });
    it("continues onboarding without reading a subscription when the workspace is missing", async () => {
        session.mockResolvedValue({ user: { needs_onboarding: true } });
        await renderPricing();
        expect(screen.getByRole("link", { name: "Try hosted Team" })).toHaveAttribute(
            "href",
            "/auth/onboard?plan=team&trial=true",
        );
        expect(subscription).not.toHaveBeenCalled();
    });

    it("avoids checkout when no workspace is selected during impersonation", async () => {
        session.mockResolvedValue({ user: { is_impersonating: true, is_superuser: true } });
        await renderPricing();
        expect(
            screen.queryByRole("link", { name: /Try hosted Team|Manage subscription/ }),
        ).toBeNull();
        expect(subscription).not.toHaveBeenCalled();
    });

    it("offers checkout to a Community admin only with an active Team offer", async () => {
        session.mockResolvedValue(admin);
        subscription.mockResolvedValue({ data: null });
        await renderPricing();
        expect(screen.getByRole("link", { name: "Try hosted Team" })).toHaveAttribute(
            "href",
            "/auth/trial-checkout?plan=team&trial=true",
        );
        expect(screen.queryByText(/\$12|per contributor/i)).toBeNull();
    });
    it.each([
        ["missing", []],
        ["inactive", [{ ...paidPlan, is_active: false }]],
        ["inactive price", [{ ...paidPlan, prices: [{ interval: "monthly", is_active: false }] }]],
        ["malformed", [{ key: "team", is_active: true, prices: "missing" }]],
        ["read failure", null],
    ] as const)(
        "keeps a signed-in admin away from checkout on %s catalog data",
        async (_, plans) => {
            session.mockResolvedValue(admin);
            subscription.mockResolvedValue({ data: null });
            await renderPricing(plans ? Response.json(plans) : new Response(null, { status: 503 }));
            expect(screen.queryByRole("link", { name: "Try hosted Team" })).toBeNull();
            expect(screen.getByText(/cannot verify trial availability/i)).toBeVisible();
            expect(screen.getByRole("link", { name: "Contact us for pricing" })).toHaveAttribute(
                "href",
                support,
            );
        },
    );
    it.each(["active", "past_due", "incomplete", "canceled", "trialing"])(
        "routes %s subscriptions to organization billing independently of the catalog",
        async (status) => {
            session.mockResolvedValue(admin);
            subscription.mockResolvedValue({ data: { status, trial_end: "invalid" } });
            const catalog = await renderPricing(new Response(null, { status: 503 }));
            expect(screen.getByRole("link", { name: "Manage subscription" })).toHaveAttribute(
                "href",
                "/org/admin/settings",
            );
            expect(screen.queryByText(/NaN|Try hosted Team/)).toBeNull();
            expect(catalog).toHaveBeenCalledTimes(1);
        },
    );
    it("shows a usable trial end in UTC when the subscription supplies it", async () => {
        session.mockResolvedValue(admin);
        subscription.mockResolvedValue({
            data: { status: "trialing", trial_end: "2035-01-01T23:30:00-08:00" },
        });
        await renderPricing();
        expect(screen.getByText(/January 2, 2035 .*UTC/)).toBeVisible();
    });
    it("preserves Team intent if an organization still needs onboarding", async () => {
        session.mockResolvedValue({ user: { ...admin.user, needs_onboarding: true } });
        await renderPricing();
        expect(screen.getByRole("link", { name: "Try hosted Team" })).toHaveAttribute(
            "href",
            "/auth/onboard?plan=team&trial=true",
        );
        expect(subscription).not.toHaveBeenCalled();
    });
    it("does not treat a failed subscription read as Community", async () => {
        session.mockResolvedValue(admin);
        subscription.mockResolvedValue({ error: "private details" });
        await renderPricing();
        expect(screen.getByRole("link", { name: "Manage subscription" })).toHaveAttribute(
            "href",
            "/org/admin/settings",
        );
        expect(screen.queryByText(/Try hosted Team|private details/)).toBeNull();
    });
    it.each([{ role: "member" }, { role: "admin", is_impersonating: true }])(
        "does not suggest a billing action to a restricted viewer",
        async (user) => {
            session.mockResolvedValue({ user: { org_id: "example", ...user } });
            await renderPricing();
            expect(
                screen.queryByRole("link", { name: /Try hosted Team|Manage subscription/ }),
            ).toBeNull();
            expect(screen.getByText(/organization administrator/i)).toBeVisible();
            expect(subscription).not.toHaveBeenCalled();
        },
    );
});
