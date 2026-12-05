/**
 * CHAOS-14923: Playwright reporter that writes one line per browser request of every test try.
 *
 * The customer-push suite sometimes stalls for 10-30 s on CI: server actions, page data and the session
 * read get no answer. The job log did not say which request, when it started, or how long it took. This
 * reporter reads the network records of each try's trace (the config keeps the trace of every try when
 * E2E_CAPTURE_DIR is set) and writes
 *
 *   <start ISO> +<duration ms | PENDING age ms> <status> <method> <resourceType> <path> | <test> [retry N]
 *
 * to `$E2E_CAPTURE_DIR/request-log-<name>.txt` (uploaded by the job). The log keeps only lines that are
 * slow (1 s or more), have no response, or have a status of 0 or 500 and above, under "REQUEST-LOG".
 * Query strings are cut: only the path is written. It reads files after the try has ended, so it cannot
 * change a test. A measurement that did not happen is written as "NOT MEASURED", never skipped silently.
 * Requests of a beforeAll hook have no trace; their timing is the spec's own "warm-up" console lines.
 */
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { FullConfig, Reporter, TestCase, TestResult } from "@playwright/test/reporter";
import { readZipEntries } from "./playwright-pending-requests";

const SLOW_MS = 1000;

function field(value: unknown, key: string): unknown {
    return typeof value === "object" && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined;
}

function text(value: unknown, fallback: string): string {
    return typeof value === "string" && value !== "" ? value : fallback;
}

function pathOf(url: string): string {
    try {
        return new URL(url).pathname;
    } catch {
        return url.split("?")[0]?.slice(0, 200) ?? url;
    }
}

export type RequestLine = { line: string; notable: boolean };

/** One line per `resource-snapshot` record of the trace's network files, in start order. */
export function requestLines(
    networkFiles: Map<string, Buffer>,
    testEndMs: number,
    label: string,
): RequestLine[] {
    const rows: Array<{ startedMs: number; line: string; notable: boolean }> = [];
    for (const file of networkFiles.values()) {
        for (const raw of file.toString("utf8").split("\n")) {
            if (raw.trim() === "") continue;
            let record: unknown;
            try {
                record = JSON.parse(raw);
            } catch {
                continue;
            }
            if (field(record, "type") !== "resource-snapshot") continue;
            const snapshot = field(record, "snapshot");
            const request = field(snapshot, "request");
            const response = field(snapshot, "response");
            const status = field(response, "status");
            const startedIso = text(field(snapshot, "startedDateTime"), "");
            const startedMs = Date.parse(startedIso);
            const resourceType = text(field(snapshot, "_resourceType"), "unknown");
            if (resourceType === "websocket") continue;
            const method = text(field(request, "method"), "?");
            const where = pathOf(text(field(request, "url"), "(no URL)"));
            const duration = field(snapshot, "time");
            const failed = Boolean(field(response, "_failureText"));
            const pending = status === -1 && !failed;
            let timing: string;
            let notable: boolean;
            if (pending) {
                const age = Number.isNaN(startedMs)
                    ? Number.NaN
                    : Math.max(0, testEndMs - startedMs);
                timing = `PENDING ${Number.isNaN(age) ? "age unknown" : `${Math.round(age)} ms`}`;
                notable = true;
            } else {
                const ms =
                    typeof duration === "number" && duration >= 0
                        ? Math.round(duration)
                        : Number.NaN;
                timing = Number.isNaN(ms) ? "+? ms" : `+${ms} ms`;
                const code = typeof status === "number" ? status : 0;
                notable = Number.isNaN(ms) || ms >= SLOW_MS || code === 0 || code >= 500 || failed;
            }
            rows.push({
                startedMs: Number.isNaN(startedMs) ? 0 : startedMs,
                notable,
                line: `${startedIso || "no start"} ${timing} ${typeof status === "number" ? status : "?"}${failed ? " FAILED" : ""} ${method} ${resourceType} ${where} | ${label}`,
            });
        }
    }
    rows.sort((left, right) => left.startedMs - right.startedMs);
    return rows.map(({ line, notable }) => ({ line, notable }));
}

export default class RequestLogReporter implements Reporter {
    private readonly file: string;

    constructor(options: { name?: string } = {}) {
        const directory = process.env.E2E_CAPTURE_DIR ?? "test-results/e2e-capture";
        this.file = path.resolve(directory, `request-log-${options.name ?? "suite"}.txt`);
    }

    onBegin(_config: FullConfig): void {
        mkdirSync(path.dirname(this.file), { recursive: true });
    }

    onTestEnd(test: TestCase, result: TestResult): void {
        const title = test.titlePath().filter(Boolean).join(" › ");
        const label = `${title}${result.retry > 0 ? ` [retry ${result.retry}]` : ""} (${result.status})`;
        const trace = result.attachments.find(
            (attachment) => attachment.name === "trace" && attachment.path,
        );
        const header = `# TRY ${result.startTime.toISOString()} +${result.duration} ms ${label}`;
        let lines: RequestLine[];
        if (!trace?.path) {
            lines = [{ line: "NOT MEASURED: this try has no trace attachment.", notable: true }];
        } else {
            try {
                const networkFiles = readZipEntries(readFileSync(trace.path), (name) =>
                    name.endsWith(".network"),
                );
                lines = requestLines(
                    networkFiles,
                    result.startTime.getTime() + result.duration,
                    label,
                );
                if (lines.length === 0) {
                    lines = [
                        { line: "NOT MEASURED: the trace has no network records.", notable: true },
                    ];
                }
            } catch (error) {
                const reason = error instanceof Error ? error.message : String(error);
                lines = [
                    { line: `NOT MEASURED: could not read the trace: ${reason}`, notable: true },
                ];
            }
        }
        appendFileSync(this.file, `${[header, ...lines.map((entry) => entry.line)].join("\n")}\n`);
        const notable = lines.filter((entry) => entry.notable);
        if (notable.length > 0) {
            process.stdout.write(
                `  REQUEST-LOG ${label}: ${notable.length} of ${lines.length} request(s) slow, unanswered or failed\n${notable
                    .slice(0, 15)
                    .map((entry) => `    ${entry.line}`)
                    .join("\n")}\n`,
            );
        }
    }
}
