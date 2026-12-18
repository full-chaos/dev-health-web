import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import EngineeringManagerPage from "./page";

describe("Engineering manager review walkthrough", () => {
    it("opens the public queue directly and links to pricing", () => {
        render(<EngineeringManagerPage />);
        expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
            "Which reviews need a second pair of eyes?",
        );
        expect(screen.getByRole("link", { name: "Walk through a team review" })).toHaveAttribute(
            "href",
            "#example",
        );
        expect(screen.getByRole("link", { name: "See pricing" })).toHaveAttribute(
            "href",
            "/marketing/pricing",
        );
        const queue = screen.getByRole("region", { name: "Checkout review queue" });
        expect(queue.id).toBe("example");
        expect(queue).toBeVisible();
        expect(queue).toHaveTextContent("Synthetic data");
        const sample = within(queue);
        expect(sample.getAllByRole("listitem")).toHaveLength(3);
        expect(sample.getAllByText("2 days")).toHaveLength(2);
        expect(sample.getByText("3 days")).toBeVisible();
        expect(queue).toHaveTextContent("Opportunities");
        expect(queue).toHaveTextContent(/review rotation/i);
        expect(queue).toHaveTextContent(/next Friday/i);
    });
    it("uses the shared coaching boundary and keeps all five app links separate", () => {
        render(<EngineeringManagerPage />);
        expect(screen.getByTestId("no-surveillance-contract")).toHaveTextContent(
            "Reflection or coaching only",
        );
        expect(screen.getAllByText("Account required")).toHaveLength(5);
        expect(screen.getByRole("link", { name: "Open Opportunities" })).toHaveAttribute(
            "href",
            "/opportunities",
        );
        expect(screen.queryByText(/burnout|strictly private|private access/i)).toBeNull();
    });
});
