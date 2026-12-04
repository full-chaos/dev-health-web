import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// CHAOS-14882: the browser reads /api/auth/session through the next-auth client only (useSession,
// getSession, update), which queues those calls in one tab (patches/next-auth@5.0.0-beta.32.patch),
// so no read can answer after an update that started later. A code line of src that names the route
// itself (a raw fetch, or the route handed to a dependency that fetches it) is a raw channel: it is
// listed here with its reason, and a new one fails. A listed line that is gone fails too.

const ROOT = path.resolve(__dirname, "../../..");
const ROUTE = /["'`]\/api\/auth\/session["'`?]/;
const isComment = (line: string) => /^\s*(\/\/|\/\*|\*)/.test(line);

const walk = (rel: string): string[] => {
    const out: string[] = [];
    for (const name of readdirSync(path.join(ROOT, rel))) {
        const child = `${rel}/${name}`;
        if (name === "__tests__" || name === "node_modules") continue;
        if (statSync(path.join(ROOT, child)).isDirectory()) out.push(...walk(child));
        else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(child);
    }
    return out;
};

/** file -> the trimmed code lines that name the route, each with the reason it stays raw. */
const RAW_CHANNELS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
    "src/components/auth/UserMenu.tsx": {
        'const res = await fetch("/api/auth/session", { credentials: "same-origin", signal });':
            "raw probe kept: getSession cannot tell signed-out from fetch-failed; the queue function is private in the next-auth patch; closes with CHAOS-14884",
    },
    "src/lib/ask-dev/acr-auth.ts": {
        'routes: { authorize: ACR_AUTHORIZE_ROUTE, session: "/api/auth/session" },':
            "the route handed to the ask-dev client, whose sessionHasEnded() reads it raw for the same reason as UserMenu (ask-dev src/acr-client/auth.ts at the pinned commit); closes with CHAOS-14884",
    },
};

describe("raw /api/auth/session channels (CHAOS-14882)", () => {
    it("every code line of src that names the session route is a listed raw channel", () => {
        const found: Record<string, string[]> = {};
        for (const file of walk("src")) {
            const lines = readFileSync(path.join(ROOT, file), "utf8")
                .split("\n")
                .filter((line) => !isComment(line) && ROUTE.test(line))
                .map((line) => line.trim());
            if (lines.length > 0) found[file] = lines;
        }
        const listed = Object.fromEntries(
            Object.entries(RAW_CHANNELS).map(([file, rows]) => [file, Object.keys(rows)]),
        );
        expect(found).toEqual(listed);
    });

    it("walks a plausible number of files (fail closed on an empty walk)", () => {
        expect(walk("src").length).toBeGreaterThan(200);
    });
});
