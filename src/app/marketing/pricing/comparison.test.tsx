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
        const table = within(screen.getByRole("table", { name: "Standard plan features" }));
        const columns = table.getAllByRole("columnheader");
        expect(columns.map((column) => column.textContent)).toEqual([
            "Feature",
            "Community",
            "Team",
            "Enterprise",
        ]);
        for (const column of columns) expect(column).toHaveAttribute("scope", "col");
        const headers = table.getAllByRole("rowheader");
        for (const header of headers) expect(header).toHaveAttribute("scope", "row");
        const firstIncludedPlan = {
            "Git sync": 0,
            "Work item sync": 0,
            "Basic analytics": 0,
            "GitHub, GitLab, Jira and Linear integrations": 1,
            "Investment View": 1,
            "Diagnostic charts": 1,
            "Completion forecast": 1,
            "SAML single sign-on": 2,
            "Audit logs": 2,
            "Custom retention": 2,
        };
        expect(headers).toHaveLength(Object.keys(firstIncludedPlan).length + 5);
        for (const [index, name] of ["Community", "Team", "Enterprise"].entries()) {
            const card = within(screen.getByRole("article", { name }));
            expect(card.getAllByRole("listitem").map((item) => item.textContent)).toEqual(
                Object.keys(firstIncludedPlan).filter(
                    (key) => firstIncludedPlan[key as keyof typeof firstIncludedPlan] === index,
                ),
            );
        }
        for (const [name, first] of Object.entries({
            ...firstIncludedPlan,
            "Priority support": 2,
        })) {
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
