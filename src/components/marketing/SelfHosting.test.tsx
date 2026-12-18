import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { metadata as about } from "@/app/marketing/about/page";
import Architecture from "@/app/marketing/cto-architecture/page";
import Managers from "@/app/marketing/engineering-manager/page";
import { metadata as marketing } from "@/app/marketing/layout";
import Platform from "@/app/marketing/platform-devex/page";
import Privacy from "@/app/marketing/privacy/page";
import Terms from "@/app/marketing/terms/page";
import VP from "@/app/marketing/vp-engineering/page";

describe("public self-hosting language", () => {
    it.each([Architecture, Managers, Platform, VP])(
        "offers install help and license separately on %s",
        (Page) => {
            render(<Page />);
            expect(screen.getByRole("link", { name: "Self-hosting guide" })).toHaveAttribute(
                "href",
                "https://docs.fullchaos.dev/operate/install/",
            );
            expect(screen.getByRole("link", { name: "License" })).toHaveAttribute(
                "href",
                "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md",
            );
            expect(screen.queryByText(/fully open source/i)).toBeNull();
        },
    );
    it("distinguishes self-hosted privacy from open-source component licenses", () => {
        render(<Privacy />);
        expect(screen.getByText(/If your organization hosts Dev Health/)).toBeVisible();
        expect(screen.queryByText(/open[- ]source/i)).toBeNull();
        render(<Terms />);
        expect(screen.getByText(/Use of open-source components is subject to/)).toBeVisible();
    });
    it("avoids unconditional open-source claims in marketing descriptions", () => {
        for (const metadata of [about, marketing]) {
            expect(metadata.description).not.toMatch(/open[- ]source/i);
        }
    });
});
