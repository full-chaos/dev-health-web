import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import MarketingHomeLayout from "@/app/(marketing)/layout";
import MarketingSubrouteLayout from "@/app/marketing/layout";

describe.each([
    { page: "home", Layout: MarketingHomeLayout },
    { page: "nested marketing", Layout: MarketingSubrouteLayout },
])("$page footer", ({ Layout }) => {
    it.each([
        ["Documentation", "https://docs.fullchaos.dev/"],
        ["Self-hosting guide", "https://docs.fullchaos.dev/operate/install/"],
        ["GitHub", "https://github.com/full-chaos/dev-health-ops"],
    ])("links %s to its own public destination", (name, href) => {
        render(<Layout>Content</Layout>);
        const footer = within(screen.getByRole("contentinfo"));
        expect(footer.getByRole("link", { name })).toHaveAttribute("href", href);
    });
});
