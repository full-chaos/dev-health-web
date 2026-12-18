import { afterEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import PricingPage from "./page";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "https://api.example.invalid" }));
vi.mock("@/lib/billing/actions", () => ({ getSubscription: vi.fn() }));
afterEach(() => {
    vi.unstubAllGlobals();
});

function values(label: string) {
    const header = screen.getByRole("rowheader", { name: label });
    return within(header.closest("tr")!)
        .getAllByRole("cell")
        .map((cell) => cell.textContent);
}

it.each(["offline", "legacy"])("uses standard Ops limits for %s catalogs", async (mode) => {
    vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
            mode === "offline"
                ? new Response(null, { status: 503 })
                : Response.json([
                      {
                          key: "team",
                          tier: "team",
                          is_active: true,
                          metadata: { max_repos: 99 },
                      },
                  ]),
        ),
    );
    render(await PricingPage());
    expect(values("Repositories")).toEqual(["3", "10", "No default cap"]);
    expect(values("User accounts")).toEqual(["5", "20", "No default cap"]);
    expect(values("Work items")).toEqual(["1,000", "10,000", "No default cap"]);
    expect(values("History import")).toEqual(["30 days", "90 days", "No default cap"]);
    expect(screen.getByText(/14 days/i)).toBeVisible();
    expect(
        within(screen.getByRole("article", { name: "Community" })).getByText("3 repositories"),
    ).toBeVisible();
    expect(
        within(screen.getByRole("article", { name: "Team" })).getByText("20 user accounts"),
    ).toBeVisible();
});

it("uses only active public tier settings and preserves zero and uncapped values", async () => {
    const read = vi.fn().mockResolvedValue(
        Response.json([
            {
                key: "community",
                tier: "community",
                is_active: true,
                public_defaults: {
                    max_repos: 0,
                    max_users: 1,
                    backfill_days: 1,
                    priority_support: false,
                    max_work_items: 1000,
                    trial_days: null,
                },
            },
            {
                key: "tier-intent-team",
                tier: "team",
                is_active: true,
                public_defaults: {
                    max_repos: 0,
                    max_users: null,
                    max_work_items: 4567,
                    backfill_days: 90,
                    trial_days: 21,
                    priority_support: false,
                },
                limits_override: { max_users: 100 },
            },
            {
                key: "enterprise",
                tier: "enterprise",
                is_active: false,
                public_defaults: { max_repos: 1 },
            },
        ]),
    );
    vi.stubGlobal("fetch", read);
    render(await PricingPage());
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][0]).toBe(
        "https://api.example.invalid/api/v1/billing/plans?include_defaults=true",
    );
    expect(read.mock.calls[0][1]).not.toHaveProperty("headers");
    expect(values("Repositories")).toEqual(["0", "0", "No default cap"]);
    expect(values("User accounts")).toEqual(["1", "No default cap", "No default cap"]);
    expect(values("Work items")[1]).toBe("4,567");
    expect(values("History import")[0]).toBe("1 day");
    const team = within(screen.getByRole("article", { name: "Team" }));
    expect(team.getByText("User accounts · No default cap")).toBeVisible();
    expect(team.getByText(/21 days/)).toBeVisible();
    expect(screen.queryByText(/14 days/)).toBeNull();
});

it.each([0, null])("does not advertise a disabled Team trial (%s)", async (trial_days) => {
    vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
            Response.json([
                {
                    key: "team",
                    tier: "team",
                    is_active: true,
                    public_defaults: {
                        max_repos: 10,
                        max_users: 20,
                        max_work_items: 10000,
                        backfill_days: 90,
                        priority_support: false,
                        trial_days,
                    },
                },
            ]),
        ),
    );
    render(await PricingPage());
    expect(screen.queryByRole("link", { name: "Try hosted Team" })).toBeNull();
    expect(screen.getByRole("link", { name: "Contact us for pricing" })).toBeVisible();
});

it("falls back on inconsistent public defaults instead of silently treating them as uncapped", async () => {
    vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
            Response.json([
                {
                    key: "community",
                    tier: "team",
                    is_active: true,
                    public_defaults: {
                        max_repos: 7,
                        max_users: 9,
                        max_work_items: 30,
                        backfill_days: 30,
                        trial_days: null,
                        priority_support: false,
                    },
                },
                {
                    key: "team",
                    tier: "team",
                    is_active: true,
                    public_defaults: {
                        max_repos: -1,
                        max_users: 0,
                        max_work_items: 0,
                        backfill_days: 0,
                        trial_days: 90,
                        priority_support: true,
                    },
                },
            ]),
        ),
    );
    render(await PricingPage());
    expect(values("Repositories")).toEqual(["3", "10", "No default cap"]);
    expect(values("User accounts")).toEqual(["5", "20", "No default cap"]);
    expect(screen.getByText(/14 days/)).toBeVisible();
});
