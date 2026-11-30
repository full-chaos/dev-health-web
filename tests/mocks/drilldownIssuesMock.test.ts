import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { setupServer } from "msw/node";

import { handlers } from "./handlers";

const mockServer = setupServer(...handlers);

beforeAll(() => mockServer.listen({ onUnhandledRequest: "error" }));
afterEach(() => mockServer.resetHandlers());
afterAll(() => mockServer.close());

const post = async (how: Record<string, unknown>) => {
    const res = await fetch("http://localhost/api/v1/drilldown/issues", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ filters: { how }, limit: 50 }),
    });
    return (await res.json()) as { items: unknown[] };
};

describe("drilldown/issues mock", () => {
    it("serves a row for the plain request", async () => {
        expect((await post({})).items).toHaveLength(1);
    });

    it("serves no rows for the blocked request", async () => {
        expect((await post({ blocked: true })).items).toEqual([]);
    });
});
