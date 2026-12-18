import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { TeamTrialSummary } from "@/components/auth/TeamTrialSummary";
import TermsPage from "./page";

describe("Hosted terms", () => {
    it.each([
        ["Trials and billing", "trials-and-billing", /previous trial/i],
        ["Cancellation", "cancellation", /end of the billing period/i],
        ["Export and deletion", "termination-and-data", /export or deletion/i],
    ])("takes trial visitors from %s to the relevant section", (name, id, detail) => {
        render(
            <>
                <TeamTrialSummary title="Start your hosted Team trial" />
                <TermsPage />
            </>,
        );
        const link = screen.getByRole("link", { name });
        expect(link).toHaveAttribute("href", "/marketing/terms#" + id);
        const section = document.getElementById(id);
        expect(section).toHaveTextContent(detail);
        expect(document.querySelectorAll("#" + id)).toHaveLength(1);
    });

    it("keeps the hosted provider and update date separate from the self-hosted license", () => {
        render(<TermsPage />);
        expect(screen.getByText(/provided by Full Chaos Studios/i)).toBeVisible();
        expect(screen.getByText("Last updated: December 18, 2026")).toBeVisible();
        expect(screen.queryByText(/creating an account does not start billing/i)).toBeNull();
        expect(screen.queryByText(/effective date above/i)).toBeNull();
        const section = screen
            .getByRole("heading", { name: "Self-hosted software" })
            .closest("section");
        expect(within(section!).getByRole("link", { name: "License" })).toHaveAttribute(
            "href",
            "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md",
        );
    });
});
