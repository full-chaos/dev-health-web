import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { metadata } from "@/app/(marketing)/layout";
import { expectStaticLogo } from "@/test/staticLogo";

import { MarketingShell } from "./MarketingShell";

// `next/image` is not mocked: the logo test below reads what it renders.

describe("MarketingShell brand", () => {
    it("draws the SVG logo as a static file, in its 41 x 40 box (CHAOS-8545)", () => {
        render(
            <MarketingShell>
                <p>content</p>
            </MarketingShell>,
        );

        const logo = screen.getByRole("img", { name: "Full Chaos Dev Health logo" });
        expectStaticLogo(logo, { file: "fc-logo.svg", width: 41, height: 40 });
        expect(logo).toHaveClass("h-10", "w-auto");
    });

    it("separates self-hosting from the license in the header and keeps a footer link", () => {
        render(
            <MarketingShell>
                <p>content</p>
            </MarketingShell>,
        );
        expect(screen.queryByText(/^(OSS|beta)$/i)).toBeNull();
        expect(screen.getByText("Self-hosting available")).toBeInTheDocument();
        for (const role of ["navigation", "contentinfo"]) {
            expect(
                screen.getByRole(role).querySelector('a[href$="/LICENSE.md"]'),
            ).toHaveTextContent("License");
        }
    });
});

describe("marketing home metadata", () => {
    it("has no Beta in the page, Open Graph or Twitter titles; the rest is unchanged", () => {
        expect(metadata.title).toBe(
            "Full Chaos Dev Health — What is your engineering data telling you?",
        );
        expect(metadata.openGraph?.title).toBe("Full Chaos Dev Health — Engineering Intelligence");
        expect(metadata.twitter?.title).toBe("Full Chaos Dev Health — Engineering Intelligence");
    });
});
