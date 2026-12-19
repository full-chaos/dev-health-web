import { canTrackProductTelemetry } from "@/lib/telemetry/config";
import { isMarketingStep } from "@/lib/telemetry/marketing";

// Bound log volume per server process. Only validated step names become keys.
// These are anonymous counts, not a per-visitor quota or a way to deduplicate actions.
const counts = new Map<string, number>();
let minute = 0;

function accept(step: string) {
    const now = Math.floor(Date.now() / 60_000);
    if (now !== minute) {
        minute = now;
        counts.clear();
    }
    const count = counts.get(step) ?? 0;
    if (count >= 120) return false;
    counts.set(step, count + 1);
    return true;
}

function empty(status: number) {
    return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
    const { headers } = request;
    if (
        !canTrackProductTelemetry() ||
        (headers.has("DNT") && headers.get("DNT") !== "0") ||
        (headers.has("Sec-GPC") && headers.get("Sec-GPC") !== "0")
    ) {
        return empty(204);
    }

    const step = headers.get("X-Marketing-Step");
    if (
        headers.get("Sec-Fetch-Site") !== "same-origin" ||
        headers.has("Cookie") ||
        headers.has("Authorization") ||
        request.url.includes("?") ||
        headers.has("Transfer-Encoding") ||
        (headers.has("Content-Length") && headers.get("Content-Length") !== "0") ||
        !step ||
        !isMarketingStep(step)
    ) {
        return empty(400);
    }

    // Next can wrap even a bodyless POST in a stream. Check for EOF without
    // buffering arbitrary input or trusting the declared length alone.
    if (request.body) {
        const reader = request.body.getReader();
        try {
            if (!(await reader.read()).done) {
                await reader.cancel();
                return empty(400);
            }
        } catch {
            return empty(400);
        } finally {
            reader.releaseLock();
        }
    }

    if (!accept(step)) return empty(429);
    try {
        const { logger } = await import("@/lib/logger");
        logger.info({ step, count: 1 }, "marketing_step");
    } catch {
        // Drop the count if logging fails. Never forward request or error details to another sink.
    }
    return empty(204);
}
