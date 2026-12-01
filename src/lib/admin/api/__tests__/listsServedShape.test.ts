import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../_request", () => ({
    request: vi.fn(),
}));

import { request } from "../_request";
import { orgsApi } from "../orgs";
import { usersApi } from "../users";

const mockRequest = vi.mocked(request);

const row = (n: number) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}` });
const page = (from: number, count: number) =>
    Array.from({ length: count }, (_, i) => row(from + i));

beforeEach(() => {
    mockRequest.mockReset();
});

describe("org and user lists ask for what the served route filters", () => {
    it("users: the list names its inactive rows (ops default is active_only=true)", async () => {
        mockRequest.mockResolvedValue([]);
        await usersApi.list("synthetic-token");
        const path = String(mockRequest.mock.calls[0][0]);
        expect(new URLSearchParams(path.split("?")[1] ?? "").get("active_only")).toBe("false");
    });

    it("orgs: the list names its inactive rows (ops default is active_only=true)", async () => {
        mockRequest.mockResolvedValue([]);
        await orgsApi.list("synthetic-token");
        const path = String(mockRequest.mock.calls[0][0]);
        expect(new URLSearchParams(path.split("?")[1] ?? "").get("active_only")).toBe("false");
    });

    it("control: the user search term still travels as q", async () => {
        mockRequest.mockResolvedValue([]);
        await usersApi.list("synthetic-token", undefined, "alice");
        const path = String(mockRequest.mock.calls[0][0]);
        expect(new URLSearchParams(path.split("?")[1] ?? "").get("q")).toBe("alice");
    });

    const served = (total: number) => async (path: unknown) => {
        const q = new URLSearchParams(String(path).split("?")[1] ?? "");
        const limit = Number(q.get("limit") ?? 100);
        const offset = Number(q.get("offset") ?? 0);
        return page(0, total).slice(offset, offset + limit);
    };

    it("orgs: a full served page is followed by the next page via offset", async () => {
        mockRequest.mockImplementation(served(105) as never);
        const first = await orgsApi.list("synthetic-token");
        const next = await orgsApi.list("synthetic-token", undefined, {
            limit: 100,
            offset: first.length,
        });
        expect(new Set([...first, ...next].map((r) => r.id)).size).toBe(105);
    });

    it("users: a full served page is followed by the next page via offset", async () => {
        mockRequest.mockImplementation(served(105) as never);
        const first = await usersApi.list("synthetic-token");
        const next = await usersApi.list("synthetic-token", undefined, undefined, false, {
            limit: 100,
            offset: first.length,
        });
        expect(new Set([...first, ...next].map((r) => r.id)).size).toBe(105);
    });

    it("control: a short served list is returned as is", async () => {
        mockRequest.mockResolvedValue(page(0, 3));
        const all = await usersApi.list("synthetic-token");
        expect(all).toHaveLength(3);
    });
});
