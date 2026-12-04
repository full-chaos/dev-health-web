import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { render } from "@/test/utils";
import { OrgSwitcher, describeOrganizationData } from "./OrgSwitcher";

const mockRefresh = vi.fn();
const mockUpdate = vi.fn();
// The organization each confirm read of /api/auth/session answers after an update (CHAOS-14882).
let sessionOrgs: string[] = [];

vi.mock("next/navigation", () => ({
    useRouter: () => ({ refresh: mockRefresh }),
}));

vi.mock("next-auth/react", () => ({
    useSession: () => ({
        data: { user: { org_id: "org-empty" } },
        update: mockUpdate,
    }),
    // The switch confirm reads through getSession (the queued channel), never a raw fetch.
    getSession: vi.fn(async () => {
        const org = sessionOrgs.length > 1 ? sessionOrgs.shift() : sessionOrgs[0];
        return { user: { org_id: org }, expires: "e" };
    }),
}));

describe("OrgSwitcher", () => {
    beforeEach(() => {
        mockRefresh.mockReset();
        mockUpdate.mockReset();
        sessionOrgs = ["org-data"];
        vi.stubGlobal(
            "fetch",
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url === "/api/auth/organizations") {
                    return Response.json({
                        active_org_id: "org-empty",
                        organizations: [
                            {
                                id: "org-empty",
                                slug: "empty",
                                name: "Empty Org",
                                tier: "community",
                                role: "member",
                                has_data: false,
                                last_metrics_at: null,
                            },
                            {
                                id: "org-data",
                                slug: "data",
                                name: "Data Org",
                                tier: "team",
                                role: "admin",
                                has_data: true,
                                last_metrics_at: "2026-05-02T00:00:00Z",
                            },
                        ],
                    });
                }
                // The switch route answers the active org and a sealed handoff (CHAOS-12088).
                return Response.json({ org_id: "org-data", sessionHandoff: "sealed-handoff" });
            }),
        );
    });

    it("reports which organization it shows, by id, before and after a switch (CHAOS-11938)", async () => {
        // Ask Dev page context pairs the session's organization id with this name only when this
        // id is the same organization.
        const onChange = vi.fn();
        render(<OrgSwitcher onActiveOrganizationChange={onChange} />);
        await waitFor(() =>
            expect(onChange).toHaveBeenLastCalledWith(
                expect.objectContaining({ id: "org-empty", name: "Empty Org" }),
            ),
        );
        fireEvent.change(await screen.findByLabelText(/organization/i), {
            target: { value: "org-data" },
        });
        await waitFor(() =>
            expect(onChange).toHaveBeenLastCalledWith(
                expect.objectContaining({ id: "org-data", name: "Data Org" }),
            ),
        );
    });

    it("shows data state and updates the session when switching organizations", async () => {
        render(<OrgSwitcher />);

        const select = await screen.findByLabelText(/organization/i);
        expect(screen.getByText("Organization workspace")).toBeInTheDocument();
        // The data line lives under the account name now, not in this card.
        expect(screen.queryByText(/no data yet/i)).toBeNull();
        // Prototype `.workspace`: an initials mark, the name in the select, one line under it.
        expect(screen.getByTestId("org-mark")).toHaveTextContent("EO");
        expect(screen.getByRole("option", { name: "Data Org" })).toBeInTheDocument();
        expect(select.className).toContain("border-0");
        expect(screen.getByText("Organization")).toHaveClass("sr-only");

        fireEvent.change(select, { target: { value: "org-data" } });

        // The page passes the sealed handoff on, unread; it sends no token (CHAOS-12088).
        await waitFor(() =>
            expect(mockUpdate).toHaveBeenCalledWith({ sessionHandoff: "sealed-handoff" }),
        );
        expect(mockRefresh).toHaveBeenCalled();
        expect(screen.getByLabelText(/organization/i)).toHaveValue("org-data");
    });

    it("a session read that wrote the old organization back: the handoff is applied again (CHAOS-14882)", async () => {
        sessionOrgs = ["org-empty", "org-data"];
        render(<OrgSwitcher />);
        fireEvent.change(await screen.findByLabelText(/organization/i), {
            target: { value: "org-data" },
        });
        await waitFor(() => expect(mockRefresh).toHaveBeenCalled());
        expect(mockUpdate.mock.calls).toEqual([
            [{ sessionHandoff: "sealed-handoff" }],
            [{ sessionHandoff: "sealed-handoff" }],
        ]);
        expect(screen.getByLabelText(/organization/i)).toHaveValue("org-data");
        expect(screen.queryByText("Could not switch organization")).toBeNull();
    });

    it("the session never shows the new organization after 3 updates: the existing error, no refresh", async () => {
        sessionOrgs = ["org-empty"];
        render(<OrgSwitcher />);
        fireEvent.change(await screen.findByLabelText(/organization/i), {
            target: { value: "org-data" },
        });
        expect(await screen.findByText("Could not switch organization")).toBeInTheDocument();
        expect(mockUpdate).toHaveBeenCalledTimes(3);
        expect(mockRefresh).not.toHaveBeenCalled();
        expect(screen.getByLabelText(/organization/i)).toHaveValue("org-empty");
    });

    it("shows the current organization even when there is nothing to switch", async () => {
        vi.stubGlobal(
            "fetch",
            vi.fn(async () =>
                Response.json({
                    active_org_id: "org-empty",
                    organizations: [
                        {
                            id: "org-empty",
                            slug: "empty",
                            name: "Empty Org",
                            tier: "community",
                            role: "admin",
                            has_data: false,
                            last_metrics_at: null,
                        },
                    ],
                }),
            ),
        );

        render(<OrgSwitcher />);

        const select = await screen.findByLabelText(/current organization/i);
        expect(select).toBeDisabled();
        expect(screen.getByText(/only one on this account/i)).toBeInTheDocument();
    });
});

describe("describeOrganizationData", () => {
    it("keeps unknown, empty and loaded apart (missing is not healthy)", () => {
        expect(describeOrganizationData(undefined)).toBeNull();
        expect(describeOrganizationData(null)).toBe("Data status unavailable");
        expect(describeOrganizationData({ name: "A", hasData: false, lastMetricsAt: null })).toBe(
            "No data yet",
        );
        expect(describeOrganizationData({ name: "A", hasData: true, lastMetricsAt: null })).toBe(
            "Has data",
        );
        expect(
            describeOrganizationData({
                name: "A",
                hasData: true,
                lastMetricsAt: "2026-05-02T12:00:00Z",
            }),
        ).toMatch(/^Data through /);
    });

    it("a timestamp that is not a date never prints 'Data through Invalid Date'", () => {
        const text = describeOrganizationData({
            name: "A",
            hasData: true,
            lastMetricsAt: "soon",
        });
        expect(text).toBe("Has data");
    });
});
