import { describe, expect, it } from "vitest";

import { appendCallbackUrl, safePostLoginRedirect } from "@/lib/post-login-redirect";

describe("post-login redirect helpers", () => {
    it("allows local post-login redirects", () => {
        expect(safePostLoginRedirect("/dashboard")).toBe("/dashboard");
        expect(safePostLoginRedirect("/org/123?tab=settings")).toBe("/org/123?tab=settings");
    });

    it("rejects open redirects and auth-page bounce backs", () => {
        expect(safePostLoginRedirect("https://evil.example/steal")).toBeUndefined();
        expect(safePostLoginRedirect("//evil.example/steal")).toBeUndefined();
        expect(safePostLoginRedirect("/auth/signin")).toBeUndefined();
        expect(safePostLoginRedirect("/auth/onboard?plan=team")).toBeUndefined();
        expect(safePostLoginRedirect("/login?next=/dashboard")).toBeUndefined();
    });

    // CHAOS-14917: the onboarding exception for the invite link sees only a sanitized path.
    it("isInviteAcceptTarget matches only the /accept-invite path", async () => {
        const { isInviteAcceptTarget } = await import("@/lib/post-login-redirect");
        expect(isInviteAcceptTarget("/accept-invite")).toBe(true);
        expect(isInviteAcceptTarget("/accept-invite?token=e2e-invite-ok")).toBe(true);
        expect(isInviteAcceptTarget("/accept-invite#top")).toBe(true);
        expect(isInviteAcceptTarget("/accept-invitex?token=e2e-invite-ok")).toBe(false);
        expect(isInviteAcceptTarget("/accept-invite/x")).toBe(false);
        expect(isInviteAcceptTarget("/dashboard?next=/accept-invite")).toBe(false);
        expect(isInviteAcceptTarget(undefined)).toBe(false);
    });

    it("an off-site, protocol-relative or backslash accept-invite callback is refused", () => {
        for (const value of [
            "https://evil.example/accept-invite?token=e2e-invite-ok",
            "//evil.example/accept-invite?token=e2e-invite-ok",
            "/\\evil.example/accept-invite?token=e2e-invite-ok",
            "/accept-invite?token=e2e\r\ninvite",
        ]) {
            expect(safePostLoginRedirect(value)).toBeUndefined();
        }
    });

    it("preserves callbackUrl when threading auth tabs", () => {
        expect(appendCallbackUrl("/auth/signup", "/dashboard")).toBe(
            "/auth/signup?callbackUrl=%2Fdashboard",
        );
        expect(appendCallbackUrl("/auth/signin?plan=team&trial=true", "/dashboard")).toBe(
            "/auth/signin?plan=team&trial=true&callbackUrl=%2Fdashboard",
        );
    });
});
