import { describe, expect, it } from "vitest";
import { render, screen } from "@/test/utils";
import MarketingPage from "./page";

describe("public home", () => {
    it("starts with a decision and opens the signed-out example before the plan comparison", () => {
        render(<MarketingPage />);
        expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
            "Where is engineering work getting stuck?",
        );
        expect(
            screen
                .getAllByRole("link")
                .slice(0, 2)
                .map((link) => link.getAttribute("href")),
        ).toEqual(["/marketing/context-fabric/use-cases#investigation", "/marketing/pricing"]);
        expect(screen.getByText(/synthetic data/i)).toBeVisible();
        expect(screen.getByText(/6–12 May 2026/)).toBeVisible();
        expect(screen.getByText(/previous week/i)).toBeVisible();
        expect(screen.getByText(/SHOP-42/)).toBeVisible();
        expect(screen.getByRole("link", { name: /pull request #318/i })).toHaveAttribute(
            "href",
            "/marketing/context-fabric/use-cases#investigation",
        );
        expect(screen.getByText(/rollout record is missing/i)).toBeVisible();
    });

    it("states the five themes as estimated work mix and explains the first sync", () => {
        render(<MarketingPage />);
        const mix = screen.getByText(/estimated work mix/i);
        for (const term of [
            "Feature Delivery",
            "Operational/Support",
            "Maintenance/Tech Debt",
            "Quality/Reliability",
            "Risk/Security",
        ]) {
            expect(mix).toHaveTextContent(term);
        }
        expect(screen.getByText(/GitHub.*GitLab.*Jira.*Linear/)).toBeVisible();
        expect(screen.getByText(/first sync/i)).toBeVisible();
        expect(screen.getByText(/daily refresh/i)).toBeVisible();
        expect(screen.queryByText(/burnout|in minutes|fully open source|Cockpit/i)).toBeNull();
    });

    it("distinguishes Home perspectives from the public Solutions link", () => {
        render(<MarketingPage />);
        expect(screen.getByText(/Home adapts to your role/)).toBeVisible();
        expect(screen.getByRole("link", { name: "Explore solutions" })).toHaveAttribute(
            "href",
            "/marketing",
        );
        for (const role of [
            "Individual Contributor",
            "Engineering Manager",
            "Product Manager",
            "Leadership",
        ]) {
            expect(screen.getByRole("heading", { name: role }).closest("a")).toBeNull();
        }
    });
});
