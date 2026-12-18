import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { expectStaticLogo } from "@/test/staticLogo";

import AuthLayout from "./layout";

vi.mock("@/components/auth/SessionProvider", () => ({
    SessionProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("sonner", () => ({ Toaster: () => null }));

const nav = vi.hoisted(() => ({ pathname: "/auth/signin", search: "" }));
vi.mock("next/navigation", async (importOriginal) => ({
    ...(await importOriginal<typeof import("next/navigation")>()),
    usePathname: () => nav.pathname,
    useSearchParams: () => new URLSearchParams(nav.search),
}));

describe("auth layout brand", () => {
    it("offers self-hosting with distinct desktop and mobile license access", () => {
        render(<AuthLayout>content</AuthLayout>);
        expect(screen.queryByText("OSS")).toBeNull();
        expect(screen.getByText("Self-hosting available")).toBeInTheDocument();
        for (const role of ["navigation", "contentinfo"]) {
            expect(
                within(screen.getByRole(role)).getByRole("link", { name: "License" }),
            ).toHaveAttribute(
                "href",
                "https://github.com/full-chaos/dev-health-ops/blob/main/LICENSE.md",
            );
        }
    });
    it("draws the SVG logo as a static file, in its 41 x 40 box (CHAOS-8545)", () => {
        render(
            <AuthLayout>
                <p>content</p>
            </AuthLayout>,
        );

        const logo = screen.getByRole("img", { name: "Full Chaos Dev Health logo" });
        expectStaticLogo(logo, { file: "fc-logo.svg", width: 41, height: 40 });
        expect(logo).toHaveClass("h-10", "w-auto");
    });
});

// CHAOS-14917 r1: the header's Sign In and Get started are auth exits of the invite flow: they keep the
// invite (only a same-origin /accept-invite path that passed safePostLoginRedirect) as the callback.
describe("auth layout header links", () => {
    const INVITE = "/accept-invite?token=e2e-invite-ok";
    const CARRIED = encodeURIComponent(INVITE);

    function headerLinks(pathname: string, search: string) {
        nav.pathname = pathname;
        nav.search = search;
        render(
            <AuthLayout>
                <p>content</p>
            </AuthLayout>,
        );
        const header = within(screen.getByRole("navigation"));
        return {
            signIn: header.getByRole("link", { name: "Sign In" }).getAttribute("href"),
            getStarted: header.getByRole("link", { name: "Get started" }).getAttribute("href"),
        };
    }

    beforeEach(() => {
        nav.pathname = "/auth/signin";
        nav.search = "";
    });

    it("on the invite page the header Sign In and Get started links carry the invite as callbackUrl", () => {
        expect(headerLinks("/accept-invite", "token=e2e-invite-ok")).toEqual({
            signIn: `/auth/signin?callbackUrl=${CARRIED}`,
            getStarted: `/auth/signup?callbackUrl=${CARRIED}`,
        });
    });

    it("on the sign-in page with an invite callback the header links keep it", () => {
        expect(headerLinks("/auth/signin", `callbackUrl=${CARRIED}`)).toEqual({
            signIn: `/auth/signin?callbackUrl=${CARRIED}`,
            getStarted: `/auth/signup?callbackUrl=${CARRIED}`,
        });
    });

    it("header links carry no off-site, protocol-relative, backslash, look-alike or non-invite callback", () => {
        for (const value of [
            "https://evil.example/accept-invite?token=x",
            "//evil.example/accept-invite?token=x",
            "/\\evil.example/accept-invite?token=x",
            "/accept-invite-x?token=x",
            "/accept-invitex?token=x",
            "/dashboard",
        ]) {
            const links = headerLinks("/auth/signup", `callbackUrl=${encodeURIComponent(value)}`);
            expect(links, value).toEqual({ signIn: "/auth/signin", getStarted: "/auth/signup" });
            document.body.innerHTML = "";
        }
    });
});
