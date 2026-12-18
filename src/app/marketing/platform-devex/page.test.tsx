import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PlatformDevexPage from "./page";

describe("Platform / DevEx", () => {
    it("offers the investigation and pricing before account access", () => {
        render(<PlatformDevexPage />);
        expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
            "Did CI slow down, or did reviews take longer?",
        );
        expect(screen.getByRole("link", { name: "Trace a slow change" })).toHaveAttribute(
            "href",
            "#example",
        );
        expect(screen.getByRole("link", { name: "See pricing" })).toHaveAttribute(
            "href",
            "/marketing/pricing",
        );
        expect(screen.getByTestId("no-surveillance-contract")).toBeVisible();
    });

    it("distinguishes a measured review delay from absent CI records", () => {
        render(<PlatformDevexPage />);
        const example = screen.getByRole("region", { name: /checkout/i });
        expect(example).toHaveAttribute("id", "example");
        expect(example).toHaveTextContent("Synthetic data");
        expect(example).toHaveTextContent(/Linear.*SHOP-42.*GitHub.*#318/);
        const [review, ci] = within(example).getAllByRole("definition");
        expect(review).toHaveTextContent(/48 min.*20 min.*09:30.*10:18/);
        expect(ci).toHaveTextContent(/7 min.*7 min/);
        expect(example).toHaveTextContent(/10:24.*10:31.*10:42/);
        expect(example).toHaveTextContent(/28 minutes longer/);
        expect(example).toHaveTextContent(/10:45.*11:15/);
        expect(example).toHaveTextContent(/30 minutes are unverified.*sync before/i);
    });
});
