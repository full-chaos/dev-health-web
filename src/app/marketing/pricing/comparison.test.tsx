import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import PricingPage from "./page";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://localhost" }));
vi.mock("@/lib/billing/actions", () => ({ getSubscription: vi.fn() }));

describe("Pricing comparison", () => {
    beforeEach(async () => {
        vi.stubGlobal("fetch", async () => Response.json([]));
        render(await PricingPage());
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("links each plan to a focusable destination", () => {
        const jumps = within(screen.getByRole("navigation", { name: "Jump to a plan" }));
        for (const name of ["Community", "Team", "Enterprise"]) {
            const heading = screen.getByRole("heading", { name });
            expect(heading).toHaveAttribute("tabindex", "-1");
            expect(heading.id).toBeTruthy();
            expect(jumps.getByRole("link", { name })).toHaveAttribute("href", "#" + heading.id);
        }
    });

    it("names every feature, plan and inclusion state", () => {
        const table = within(screen.getByRole("table", { name: "All features at a glance" }));
        const columns = table.getAllByRole("columnheader");
        expect(columns.map((column) => column.textContent)).toEqual([
            "Feature",
            "Community",
            "Team",
            "Enterprise",
        ]);
        for (const column of columns) expect(column).toHaveAttribute("scope", "col");
        const headers = table.getAllByRole("rowheader");
        expect(headers).toHaveLength(13);
        for (const header of headers) expect(header).toHaveAttribute("scope", "row");
        const firstIncludedPlan = {
            "DORA Metrics": 0,
            "Flow Metrics": 0,
            "Investment View": 1,
            "Quadrant Explorer": 1,
            "Developer Health": 1,
            Heatmaps: 1,
            "SSO / SAML": 2,
            "Audit Logs": 2,
            "Custom Integrations": 2,
        };
        for (const [name, first] of Object.entries(firstIncludedPlan)) {
            const row = table.getByRole("rowheader", { name }).closest("tr")!;
            const cells = within(row).getAllByRole("cell");
            expect(cells).toHaveLength(3);
            cells.forEach((cell, index) => {
                expect(cell).toHaveAccessibleName(index >= first ? "Included" : "Not included");
                expect(cell.querySelector("svg") !== null).toBe(index >= first);
            });
        }
    });
});
