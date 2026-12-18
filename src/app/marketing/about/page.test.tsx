import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import AboutPage from "./page";

describe("About Dev Health", () => {
    it("connects the team’s purpose to the shared coaching principles", () => {
        render(<AboutPage />);
        expect(screen.getByText(/Full Chaos Studios built Dev Health/)).toBeVisible();
        expect(
            screen.getByText(
                /Single-person views support reflection and coaching\. We do not rank people\./,
            ),
        ).toBeVisible();
        expect(screen.getByTestId("no-surveillance-contract")).toHaveTextContent("No leaderboards");
        expect(
            screen.getByText(/Self-hosting available\. Review the license for permitted uses\./),
        ).toBeVisible();
        expect(screen.queryByText(/open[- ]source|free forever|unrestricted/i)).toBeNull();
    });

    it.each([
        ["See a sample investigation", "/marketing/context-fabric/use-cases#investigation"],
        ["Self-hosting guide", "https://docs.fullchaos.dev/operate/install/"],
        ["License", "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md"],
        ["Source on GitHub", "https://github.com/full-chaos/dev-health-ops"],
        ["Security and data handling", "/marketing/security"],
        ["Privacy Policy", "/marketing/privacy"],
        ["Contact the team", "mailto:support@fullchaos.studio"],
    ])("links %s directly from the page body", (name, href) => {
        render(<AboutPage />);
        expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    });
});
