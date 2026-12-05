import { act, render, renderHook, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({
    logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
    },
}));

const nav = vi.hoisted(() => ({ pathname: "/dashboard" }));
vi.mock("next/navigation", () => ({
    usePathname: () => nav.pathname,
    useSearchParams: () => new URLSearchParams(""),
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("next-auth/react", () => ({
    useSession: () => ({
        data: { user: { id: "user-1", org_id: "org-1" }, expires: "2099-01-01" },
        status: "authenticated",
        update: vi.fn(),
    }),
    getSession: vi.fn(),
}));

import { AdminTierProvider } from "@/components/admin/AdminTierContext";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { ShellSidebar } from "@/components/shell/ShellSidebar";
import { acrBrowserClientOff, acrBrowserClientOn } from "@/test/acrBrowserClient";

import { AskDevFullPage } from "../AskDevFullPage";
import { AskDevLauncher } from "../AskDevLauncher";
import { AskDevShellProvider, useAskDevShell } from "../AskDevShellContext";
import { useAskDevAvailability } from "../useAskDevAvailability";

/**
 * CHAOS-14918: with the `ask_dev` entitlement on but no browser ACR transport configured (no
 * `ACR_OAUTH_ISSUER` in the runtime config, as in prod), no Ask Dev surface is drawn. The control
 * cells turn the transport on and expect every surface back.
 */

const ENTITLED = { ask_dev: true };

function State() {
    const { open } = useAskDevShell();
    return <output data-testid="state">{open ? "open" : "closed"}</output>;
}

const tree = (children: React.ReactNode) => (
    <AdminTierProvider tier="team" features={ENTITLED}>
        <AskDevShellProvider>
            <State />
            {children}
        </AskDevShellProvider>
    </AdminTierProvider>
);

const press = (init: KeyboardEventInit) =>
    act(() => {
        document.dispatchEvent(
            new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }),
        );
    });

beforeEach(() => {
    nav.pathname = "/dashboard";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    vi.stubGlobal("BroadcastChannel", undefined);
});

afterEach(() => {
    acrBrowserClientOff();
    vi.unstubAllGlobals();
});

describe.each([
    ["no transport", () => acrBrowserClientOff(), false],
    ["a browser transport", () => acrBrowserClientOn(), true],
] as const)("Ask Dev with ask_dev on and %s", (_name, setTransport, shown) => {
    beforeEach(setTransport);

    it("answers the availability hook", () => {
        const wrapper = ({ children }: { children: React.ReactNode }) => (
            <AdminTierProvider tier="team" features={ENTITLED}>
                {children}
            </AdminTierProvider>
        );
        const { result } = renderHook(() => useAskDevAvailability(), { wrapper });
        expect(result.current).toBe(shown ? "on" : "off");
    });

    it("lists the nav row only with a transport", () => {
        render(
            <AdminTierProvider tier="team" features={ENTITLED}>
                <ShellSidebar />
            </AdminTierProvider>,
        );
        expect(screen.queryByRole("link", { name: "Ask Dev" }) !== null).toBe(shown);
    });

    it("draws the launcher only with a transport", () => {
        render(tree(<AskDevLauncher placement="top-bar" />));
        expect(screen.queryByRole("button", { name: "Open Ask Dev" }) !== null).toBe(shown);
    });

    it("opens the panel from the shortcut only with a transport", () => {
        render(tree(null));
        press({ key: "j", ctrlKey: true });
        expect(screen.getByTestId("state").textContent).toBe(shown ? "open" : "closed");
    });

    it("offers the palette entries only with a transport", () => {
        render(tree(<CommandPalette />));
        press({ key: "k", metaKey: true });
        const palette = screen.getByTestId("command-palette");
        const panel = within(palette).queryByRole("option", { name: /Open the Ask Dev panel/ });
        const page = within(palette).queryByRole("option", { name: /Ask Dev full page/ });
        expect(panel !== null).toBe(shown);
        expect(page !== null).toBe(shown);
    });

    it("draws the /dev page conversation only with a transport", () => {
        nav.pathname = "/dev";
        render(tree(<AskDevFullPage />));
        expect(screen.queryByTestId("ask-dev-page-not-available") !== null).toBe(!shown);
        expect(screen.queryByTestId("ask-dev-minimize") !== null).toBe(shown);
    });
});
