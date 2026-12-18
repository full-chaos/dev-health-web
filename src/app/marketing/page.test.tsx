import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import MarketingHubPage, { metadata } from "./page";

describe("Solutions", () => {
    it("opens with four questions linked to the corresponding role guides", () => {
        render(<MarketingHubPage />);
        expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
            "What do you need to decide?",
        );
        const choices = [
            ["What can we finish with the capacity we have?", "vp-engineering"],
            ["Did CI slow down, or did reviews take longer?", "platform-devex"],
            ["Which reviews need a second pair of eyes?", "engineering-manager"],
            ["Which changes deserve a closer review?", "cto-architecture"],
        ];
        const links = screen.getAllByRole("link");
        choices.forEach(([question, slug], index) => {
            expect(links[index]).toHaveAttribute("href", "/marketing/" + slug);
            expect(within(links[index]).getByRole("heading", { level: 2 })).toHaveTextContent(
                question,
            );
        });
        expect(screen.getByText(/self-reflection and coaching/i)).toBeVisible();
    });

    it.each([
        ["See the sample investigation", "/marketing/context-fabric/use-cases#investigation"],
        ["Context Fabric overview", "/marketing/context-fabric"],
        ["Open the hosted MCP setup guide", "https://github.com/full-chaos/context-fabric-agents"],
        ["See pricing", "/marketing/pricing"],
    ])("offers %s directly", (name, href) => {
        render(<MarketingHubPage />);
        expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    });

    it("describes decisions consistently in search and share previews", () => {
        expect(metadata.description).toMatch(/capacity/i);
        expect(metadata.openGraph?.description).toBe(metadata.description);
        expect(metadata.twitter?.description).toBe(metadata.description);
    });
});
