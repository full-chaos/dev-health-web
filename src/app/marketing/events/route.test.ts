import { afterEach, describe, expect, it, vi } from "vitest";

import { logger } from "@/lib/logger";
import { POST } from "./route";

vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn() } }));

function request(headers: Record<string, string> = {}, suffix = "", body?: string) {
    return new Request("https://example.org/marketing/events" + suffix, {
        method: "POST",
        headers: {
            "Sec-Fetch-Site": "same-origin",
            "X-Marketing-Step": "sample_shown",
            ...headers,
        },
        body,
    });
}

describe("public marketing counts", () => {
    afterEach(() => {
        vi.clearAllMocks();
        vi.unstubAllEnvs();
        vi.useRealTimers();
    });

    it("logs only an approved count, without request context or cookies", async () => {
        const response = await POST(
            request({ Referer: "https://example.org/private", "X-Request-Id": "private" }),
        );
        expect(response.status).toBe(204);
        expect(response.headers.has("set-cookie")).toBe(false);
        expect(response.headers.get("cache-control")).toBe("no-store");
        expect(vi.mocked(logger.info).mock.calls).toEqual([
            [{ step: "sample_shown", count: 1 }, "marketing_step"],
        ]);
    });

    it("drops a failed write without retrying or returning error details", async () => {
        vi.mocked(logger.info).mockImplementationOnce(() => {
            throw new Error("private diagnostic");
        });
        const response = await POST(request());
        expect(response.status).toBe(204);
        expect(await response.text()).toBe("");
        expect(vi.mocked(logger.info).mock.calls).toEqual([
            [{ step: "sample_shown", count: 1 }, "marketing_step"],
        ]);
    });

    it("accepts the empty stream used by Next", async () => {
        const req = request({ "Content-Length": "0" });
        Object.defineProperty(req, "body", {
            value: new ReadableStream({
                start(controller) {
                    controller.close();
                },
            }),
        });
        expect((await POST(req)).status).toBe(204);
        expect(logger.info).toHaveBeenCalledTimes(1);
    });

    it("drops requests outside the closed protocol without logging input", async () => {
        const missingSite = request();
        missingSite.headers.delete("Sec-Fetch-Site");
        const missingStep = request();
        missingStep.headers.delete("X-Marketing-Step");
        for (const req of [
            missingSite,
            missingStep,
            request({ "Sec-Fetch-Site": "cross-site" }),
            request({ "Sec-Fetch-Site": "same-site" }),
            request({ "X-Marketing-Step": "sample_shown, sample_shown" }),
            request({ "X-Marketing-Step": "visitor@example.org" }),
            request({ "X-Marketing-Step": "https://example.org/" }),
            request({ "X-Marketing-Step": "arbitrary note" }),
            request({ Cookie: "session=private" }),
            request({ Authorization: "Bearer private" }),
            request({ "Transfer-Encoding": "chunked" }),
            request({ "Content-Length": "1" }),
            request({}, "?ref=private"),
            request({}, "", "private"),
            request({ "Content-Length": "0" }, "", "private"),
        ]) {
            const response = await POST(req);
            expect(response.status).toBe(400);
            expect(await response.text()).toBe("");
        }
        expect(logger.info).not.toHaveBeenCalled();
    });

    it("silently discards DNT, GPC and globally disabled counts", async () => {
        for (const req of [
            request({ DNT: "1" }),
            request({ DNT: "yes" }),
            request({ "Sec-GPC": "1" }),
        ]) {
            expect((await POST(req)).status).toBe(204);
        }
        vi.stubEnv("NEXT_PUBLIC_TELEMETRY_ENABLED", "false");
        expect((await POST(request())).status).toBe(204);
        expect(logger.info).not.toHaveBeenCalled();
    });

    it("caps a hot step per minute without building a visitor identifier", async () => {
        vi.useFakeTimers();
        vi.setSystemTime(60_000);
        for (let i = 0; i < 120; ++i) {
            expect((await POST(request())).status).toBe(204);
        }
        expect((await POST(request())).status).toBe(429);
        expect(logger.info).toHaveBeenCalledTimes(120);
        expect((await POST(request({ "X-Marketing-Step": "sample_opened" }))).status).toBe(204);
        vi.setSystemTime(120_000);
        expect((await POST(request())).status).toBe(204);
        expect(logger.info).toHaveBeenCalledTimes(122);
    });
});
