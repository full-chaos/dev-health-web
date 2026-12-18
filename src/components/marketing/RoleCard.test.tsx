import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import VP from "@/app/marketing/vp-engineering/page";
import Platform from "@/app/marketing/platform-devex/page";
import Manager from "@/app/marketing/engineering-manager/page";
import Architecture from "@/app/marketing/cto-architecture/page";

describe("Role page examples", () => {
    it.each([
        {
            name: "VP",
            Page: VP,
            paths: [
                "/capacity-planning",
                "/operating-review",
                "/bottleneck",
                "/investment",
                "/quality",
            ],
        },
        {
            name: "Platform",
            Page: Platform,
            paths: [
                "/testops",
                "/ai/review-load",
                "/diagnose/work-graph",
                "/complexity?tab=hotspots",
                "/data-health",
            ],
        },
        {
            name: "Manager",
            Page: Manager,
            paths: ["/team-flow", "/bottleneck", "/people", "/cognitive-load", "/opportunities"],
        },
        {
            name: "Architecture",
            Page: Architecture,
            paths: [
                "/risk/compounding",
                "/complexity",
                "/code",
                "/complexity?tab=hotspots",
                "/incident-correlation",
            ],
        },
    ])(
        "shows five distinct public examples and separate app links for $name",
        async ({ Page, paths }) => {
            const user = userEvent.setup();
            render(<Page />);
            const cards = screen
                .getAllByRole("article")
                .filter((card) => card.querySelector("details"));
            expect(cards).toHaveLength(paths.length);
            const examples = new Set<string>();
            for (const [index, card] of cards.entries()) {
                const view = within(card);
                const summary = view.getByText("See example");
                expect(summary.closest("a")).toBeNull();
                const details = summary.closest("details")!;
                expect(details.open).toBe(false);
                await user.click(summary);
                expect(details.open).toBe(true);
                const example = view.getByText("Synthetic data").parentElement!;
                expect(example).toBeVisible();
                examples.add(example.textContent!);
                const app = view.getByRole("link", { name: /^Open / });
                expect(app).toHaveAttribute("href", paths[index]);
                expect(app).toHaveAccessibleDescription("Account required");
                expect(view.getByText("Account required")).toBeVisible();
            }
            expect(examples.size).toBe(5);
        },
    );
});
