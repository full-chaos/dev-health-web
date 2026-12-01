import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { listOrganizations, listPlatformUsers } = vi.hoisted(() => ({
    listOrganizations: vi.fn(),
    listPlatformUsers: vi.fn(),
}));
vi.mock("@/lib/admin/server", () => ({ listOrganizations, listPlatformUsers }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("./OrgTable", () => ({
    OrgTable: ({ orgs }: { orgs: { id: string }[] }) => <div data-testid="rows">{orgs.length}</div>,
}));
vi.mock("./UserTable", () => ({
    UserTable: ({ users }: { users: { id: string }[] }) => (
        <div data-testid="rows">{users.length}</div>
    ),
}));

import { OrgList } from "./OrgList";
import { UserList } from "./UserList";

const rows = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ id: `row-${from + i}` }));

beforeEach(() => {
    listOrganizations.mockReset();
    listPlatformUsers.mockReset();
});

describe("superadmin Load more", () => {
    it("orgs: appends the next page at the current offset and hides on a short page", async () => {
        listOrganizations.mockResolvedValue({ data: rows(100, 5) });
        render(<OrgList orgs={rows(0, 100) as never} />);
        await userEvent.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(screen.getByTestId("rows")).toHaveTextContent("105"));
        expect(listOrganizations).toHaveBeenCalledWith(100);
        expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    });

    it("orgs: no button on a short first page", () => {
        render(<OrgList orgs={rows(0, 3) as never} />);
        expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
    });

    it("users: next page keeps the search term", async () => {
        listPlatformUsers.mockResolvedValue({ data: rows(100, 2) });
        render(<UserList users={rows(0, 100) as never} query="alice" />);
        await userEvent.click(screen.getByRole("button", { name: "Load more" }));
        await waitFor(() => expect(screen.getByTestId("rows")).toHaveTextContent("102"));
        expect(listPlatformUsers).toHaveBeenCalledWith("alice", 100);
    });
});
