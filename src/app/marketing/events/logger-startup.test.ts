import { expect, it, vi } from "vitest";

const initialize = vi.hoisted(() => vi.fn());
vi.mock("@/lib/logger", () => {
    initialize();
    throw new Error("logger unavailable");
});

it("loads the route without a logger and tolerates initialization failure after validation", async () => {
    const { POST } = await import("./route");
    const request = (step: string) =>
        new Request("https://example.org/marketing/events", {
            method: "POST",
            headers: { "Sec-Fetch-Site": "same-origin", "X-Marketing-Step": step },
        });

    expect((await POST(request("invalid"))).status).toBe(400);
    expect(initialize).not.toHaveBeenCalled();

    const response = await POST(request("sample_shown"));
    expect(initialize).toHaveBeenCalledOnce();
    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
});
