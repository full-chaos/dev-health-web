import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import PrivacyPage from "./page";

it("explains the self-hosted policy scope without making a licensing claim", () => {
    render(<PrivacyPage />);
    expect(screen.queryByText(/open[- ]source software/i)).toBeNull();
    expect(
        screen.getByText(/^If your organization self-hosts Full Chaos Dev Health/),
    ).toHaveTextContent(
        "that organization controls its own deployment and data practices, and this policy applies only to information we handle for our own website and hosted service.",
    );
});

function section(name: string) {
    const region = screen.getByRole("heading", { name, level: 2 }).closest("section");
    expect(region).toBeVisible();
    return region;
}

describe("Privacy disclosures", () => {
    it("separates telemetry exclusions and browser controls from account records", () => {
        render(<PrivacyPage />);
        expect(section("Information we collect")).toHaveTextContent("work email address");
        const events = section("Product telemetry");
        for (const phrase of [
            "pseudonymous",
            "session",
            "hashed organization",
            "Product telemetry events exclude names, email addresses, raw user and organization IDs",
            "raw URLs",
            "free-form text",
            "source code",
            "Settings",
            "Preferences",
            "Do Not Track",
            "browser",
            "first-party cookie",
            "Disabled",
        ])
            expect(events).toHaveTextContent(phrase);
        expect(events).not.toHaveTextContent(/we do not collect|appears to lean/i);
    });
    it("describes the public counters separately from in-app identifiers", () => {
        render(<PrivacyPage />);
        const counter = screen.getByText(/^When aggregate counters are enabled/);
        for (const phrase of [
            "predefined action name",
            "user, session or organization IDs",
            "URLs",
            "free text",
            "tab",
            "flags",
            "timestamp",
            "next action after 30 minutes of inactivity",
            "Do Not Track",
            "Global Privacy Control",
        ]) {
            expect(counter).toHaveTextContent(phrase);
        }
    });
    it("distinguishes browser signals from the saved settings preference", () => {
        render(<PrivacyPage />);
        const events = section("Product telemetry");
        expect(events).toHaveTextContent(
            "While signed out, you can opt out of public counters by enabling Do Not Track or Global Privacy Control in a browser that supports either signal.",
        );
        expect(events).toHaveTextContent(
            "While signed in, open Settings, choose Preferences and set Product telemetry to Disabled.",
        );
        expect(events).toHaveTextContent("Your browser saves this local opt-out.");
        expect(events).toHaveTextContent(
            "After you sign out, public counters still respect the saved preference in that browser.",
        );
    });
    it("explains optional data sources and who can receive investigation results", () => {
        render(<PrivacyPage />);
        expect(section("How we share information")).toHaveTextContent(
            "We do not sell personal information",
        );
        const sources = section("Connected tools and repository data");
        for (const phrase of ["GitHub", "GitLab", "Files", "file contents", "local Git", "blame"])
            expect(sources).toHaveTextContent(phrase);
        const chat = section("Optional AI and agents");
        for (const phrase of [
            "model provider",
            "earlier messages",
            "coverage",
            "authorized agent",
            "separate",
        ])
            expect(chat).toHaveTextContent(phrase);
        expect(section("Data retention")).toHaveTextContent("Retention periods vary");
        expect(section("Data retention")).toHaveTextContent("delete a conversation from History");
    });
    it("retains existing rights and links to security and support", () => {
        render(<PrivacyPage />);
        expect(section("Your choices and rights")).toHaveTextContent(
            "access, correct, delete, or export",
        );
        expect(screen.getByRole("link", { name: "Security and data handling" })).toHaveAttribute(
            "href",
            "/marketing/security",
        );
        expect(screen.getByRole("link", { name: "Contact the team" })).toHaveAttribute(
            "href",
            "mailto:support@fullchaos.studio",
        );
    });
});
