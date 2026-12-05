import { describe, expect, it } from "vitest";
import { requestLines } from "../playwright-request-log";

// CHAOS-14923: the records are built by hand in the shape ci/playwright-pending-requests.ts reads.
function record(over: {
    url: string;
    method?: string;
    status: number;
    time?: number;
    startedDateTime: string;
    resourceType?: string;
    failure?: string;
}): string {
    return JSON.stringify({
        type: "resource-snapshot",
        snapshot: {
            startedDateTime: over.startedDateTime,
            time: over.time ?? 12,
            _resourceType: over.resourceType ?? "fetch",
            request: { method: over.method ?? "GET", url: over.url },
            response: {
                status: over.status,
                ...(over.failure ? { _failureText: over.failure } : {}),
            },
        },
    });
}

const END_MS = Date.parse("2026-12-05T12:10:21.000Z");

describe("requestLines", () => {
    it("writes one line per request in start order, path only, and marks slow and unanswered ones", () => {
        const file = Buffer.from(
            [
                record({
                    url: "http://127.0.0.1:3004/api/auth/session?x=secret",
                    status: -1,
                    startedDateTime: "2026-12-05T12:10:12.000Z",
                }),
                record({
                    url: "http://127.0.0.1:3004/a",
                    status: 200,
                    time: 40,
                    startedDateTime: "2026-12-05T12:10:01.000Z",
                }),
                record({
                    url: "http://127.0.0.1:3004/b",
                    status: 200,
                    time: 17300,
                    startedDateTime: "2026-12-05T12:10:05.000Z",
                }),
            ].join("\n"),
        );
        const lines = requestLines(new Map([["0-trace.network", file]]), END_MS, "t");
        expect(lines.map((entry) => entry.notable)).toEqual([false, true, true]);
        expect(lines[0]?.line).toBe("2026-12-05T12:10:01.000Z +40 ms 200 GET fetch /a | t");
        expect(lines[1]?.line).toContain("+17300 ms 200 GET fetch /b");
        expect(lines[2]?.line).toBe(
            "2026-12-05T12:10:12.000Z PENDING 9000 ms -1 GET fetch /api/auth/session | t",
        );
        expect(lines.map((entry) => entry.line).join("\n")).not.toContain("secret");
    });

    it("marks a failed request and skips websockets and non-record lines", () => {
        const file = Buffer.from(
            [
                "not json",
                record({
                    url: "http://127.0.0.1:3004/ws",
                    status: -1,
                    startedDateTime: "2026-12-05T12:10:01.000Z",
                    resourceType: "websocket",
                }),
                record({
                    url: "http://127.0.0.1:3004/c",
                    status: 0,
                    startedDateTime: "2026-12-05T12:10:02.000Z",
                    failure: "net::ERR_ABORTED",
                }),
            ].join("\n"),
        );
        const lines = requestLines(new Map([["0-trace.network", file]]), END_MS, "t");
        expect(lines).toHaveLength(1);
        expect(lines[0]?.notable).toBe(true);
        expect(lines[0]?.line).toContain("FAILED GET fetch /c");
    });
});
