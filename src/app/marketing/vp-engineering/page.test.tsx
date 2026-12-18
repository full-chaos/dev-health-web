import { render, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import VPEngineeringPage from "./page";

it("separates the checkout forecast from the follow-up investigation", () => {
    render(<VPEngineeringPage />);
    const forecast = within(screen.getByRole("region", { name: "Checkout completion forecast" }));
    expect(forecast.getByText(/21 items/)).toHaveTextContent("28 days");
    expect(forecast.getByText(/10,000 simulations/)).toBeVisible();
    expect(forecast.getByText(/review wait/i)).toBeVisible();
    expect(screen.getByRole("link", { name: "See a sample forecast" })).toHaveAttribute(
        "href",
        "#example",
    );
    expect(screen.getAllByRole("link", { name: /^Open / })[0]).toHaveTextContent(
        "Open Completion Forecast",
    );
    expect(screen.getByText(/estimated shares/i)).toBeVisible();
    expect(screen.queryByText(/per-seat|reflection-only|primary surfaces/i)).toBeNull();
});
