import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import SecurityPage from "./page";

describe("Security and repository data", () => {
    it("explains file contents for provider sync and local analysis", () => {
        render(<SecurityPage />);
        expect(screen.getByText(/Files sync can read and store/i)).toHaveTextContent(
            /source code/i,
        );
        expect(screen.getByText(/working tree/i)).toHaveTextContent(/Blame.*store/i);
        expect(screen.getByText(/configured model provider/i)).toHaveTextContent(/prior messages/i);
        expect(screen.getByText(/authorized agents/i)).toHaveTextContent(/separate/i);
    });

    it("separates provider revocation, trial expiry, deletion and backups", () => {
        render(<SecurityPage />);
        expect(screen.getByText(/uninstall the GitHub App/i)).toHaveTextContent(/revoke/i);
        expect(screen.getByText(/revoking a credential/i)).toHaveTextContent(
            /previously imported/i,
        );
        expect(screen.getByText(/trial ends/i)).toHaveTextContent(/separate/i);
        expect(screen.getByText(/analytics cleanup/i)).toHaveTextContent(/retry/i);
        expect(screen.getByText(/backup copies/i)).toHaveTextContent(/retention/i);
    });

    it("rejects blanket promises anywhere on the page, including summaries", () => {
        const { container } = render(<SecurityPage />);
        expect(container).not.toHaveTextContent(
            /does not clone|source code is never|do not retain repository source code|metadata.only|only operational metadata|persist only|tokens are not exposed|never surfaced|removes the customer workspace|further API collection from that provider stops/i,
        );
    });

    it("links the policies and identifies the review date", () => {
        render(<SecurityPage />);
        expect(screen.getByText(/Last updated: December 18, 2026/)).toBeVisible();
        expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
            "href",
            "/marketing/privacy",
        );
        expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute(
            "href",
            "/marketing/terms",
        );
        expect(screen.getByText(/support@fullchaos.studio/)).toBeVisible();
    });
});
