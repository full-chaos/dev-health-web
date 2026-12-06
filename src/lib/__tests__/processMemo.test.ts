import { beforeEach, describe, expect, it, vi } from "vitest";

// CHAOS-8466: the proxy, the page render and the route handlers are separate bundles; each loads its own
// copy of a module. These tests load the module twice (vi.resetModules) to stand for two bundles.

vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://backend.test" }));
vi.mock("@/lib/logger", () => {
    const child = (): Record<string, unknown> => ({
        trace: vi.fn(),
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        fatal: vi.fn(),
        child,
    });
    return { logger: child() };
});

const fetchMock = vi.fn();

type Token = Record<string, unknown>;
const freshToken = (): Token => ({ id: "user-1", access_token: "access-token" });

async function loadCopy() {
    vi.resetModules();
    return await import("@/lib/authValidationMemo");
}

/** A status read answer as a snapshot (a refusal is the string "refused"). */
const snapshotOf = (status: unknown) =>
    typeof status === "object" && status !== null
        ? (status as { impersonated_user_id?: string; is_impersonating?: boolean })
        : undefined;

describe("processMemo", () => {
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal("fetch", fetchMock);
    });

    it("two copies of the module get the SAME Map for one name, and different Maps for two names", async () => {
        vi.resetModules();
        const a = (await import("@/lib/processMemo")).processMemo<number>("t-same");
        vi.resetModules();
        const b = (await import("@/lib/processMemo")).processMemo<number>("t-same");
        const other = (await import("@/lib/processMemo")).processMemo<number>("t-other");
        a.set("k", 1);
        expect(b.get("k")).toBe(1);
        expect(b).toBe(a);
        expect(other).not.toBe(a);
    });

    it("a proxy copy and a route copy of the validation memo make ONE backend call for one token", async () => {
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ valid: true }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );
        const proxy = await loadCopy();
        proxy.resetValidationMemoForTests();
        const route = await loadCopy();

        await proxy.applyBackendValidationMemo(freshToken() as never, Date.now());
        await route.applyBackendValidationMemo(freshToken() as never, Date.now());

        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("the failure count grows across copies (a transient answer seen by one copy backs off the other)", async () => {
        fetchMock.mockResolvedValue(new Response("{}", { status: 503 }));
        const proxy = await loadCopy();
        proxy.resetValidationMemoForTests();
        const route = await loadCopy();
        const now = Date.now();

        const t1 = freshToken();
        await proxy.applyBackendValidationMemo(t1 as never, now);
        const t2 = freshToken();
        await route.applyBackendValidationMemo(t2 as never, now + 1);

        // The second copy reads the first copy's transient entry: it makes no call of its own.
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(t2.validation_failures).toBe(t1.validation_failures);
    });

    it("both memos come from processMemo, not a module-level Map", async () => {
        const { readFileSync } = await import("node:fs");
        const read = (f: string) => readFileSync(`${process.cwd()}/src/lib/${f}`, "utf8");
        expect(read("authValidationMemo.ts")).toContain(
            'processMemo<ValidationMemoEntry>("authValidationMemo")',
        );
        expect(read("authValidationMemo.ts")).not.toMatch(/validationMemo = new Map/u);
        // CHAOS-9218: the impersonation status moved from auth.ts to its own module.
        expect(read("impersonationStatusMemo.ts")).toContain(
            'processMemo<Entry>("impersonationStatusShared")',
        );
        expect(read("impersonationStatusMemo.ts")).not.toMatch(/new Map/u);
        expect(read("auth.ts")).not.toMatch(/new Map/u);
    });

    it("a proxy copy and a render copy of the impersonation status make ONE backend read for one user", async () => {
        // The answer is held, so the two copies have their read in flight at the same time.
        let answer: (response: Response) => void = () => {};
        fetchMock.mockImplementation(() => new Promise<Response>((resolve) => (answer = resolve)));
        vi.resetModules();
        const proxyCopy = await import("@/lib/impersonationStatusMemo");
        vi.resetModules();
        const renderCopy = await import("@/lib/impersonationStatusMemo");
        expect(renderCopy.readImpersonationStatus).not.toBe(proxyCopy.readImpersonationStatus);
        proxyCopy.resetImpersonationStatusForTests();
        const request = { userId: "two-copies", accessToken: "access", force: false, now: 1_000 };

        const fromProxy = proxyCopy.readImpersonationStatus(request);
        const fromRender = renderCopy.readImpersonationStatus(request);
        await new Promise((resolve) => setImmediate(resolve));
        expect(fetchMock).toHaveBeenCalledTimes(1);
        answer(
            new Response(JSON.stringify({ is_impersonating: true, target_user_id: "target-1" }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );

        expect(snapshotOf(await fromProxy)?.impersonated_user_id).toBe("target-1");
        expect(snapshotOf(await fromRender)?.impersonated_user_id).toBe("target-1");
        // And the kept status of one copy is served by the other.
        expect(
            snapshotOf(await renderCopy.readImpersonationStatus({ ...request, now: 2_000 }))
                ?.is_impersonating,
        ).toBe(true);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it("key and lifetime are unchanged: two tokens never share an entry; an expired entry is not served", async () => {
        fetchMock.mockImplementation(
            async () =>
                new Response(JSON.stringify({ valid: true }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                }),
        );
        const copy = await loadCopy();
        copy.resetValidationMemoForTests();
        const now = Date.now();

        await copy.applyBackendValidationMemo({ id: "u1", access_token: "token-A" } as never, now);
        await copy.applyBackendValidationMemo({ id: "u2", access_token: "token-B" } as never, now);
        // Two different tokens: two calls.
        expect(fetchMock).toHaveBeenCalledTimes(2);

        // The same token inside the validation interval: served from the memo, no call.
        await copy.applyBackendValidationMemo(
            { id: "u1", access_token: "token-A" } as never,
            now + copy.VALIDATION_INTERVAL_MS - 1000,
        );
        expect(fetchMock).toHaveBeenCalledTimes(2);

        // The same token after the interval: the entry has expired, so the backend is asked again.
        await copy.applyBackendValidationMemo(
            { id: "u1", access_token: "token-A" } as never,
            now + copy.VALIDATION_INTERVAL_MS + 1,
        );
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("two copies asking at the same time share ONE in-flight call", async () => {
        const pending: Array<(r: Response) => void> = [];
        fetchMock.mockImplementation(
            () =>
                new Promise<Response>((resolve) => {
                    pending.push(resolve);
                }),
        );
        const proxy = await loadCopy();
        proxy.resetValidationMemoForTests();
        const route = await loadCopy();
        const now = Date.now();

        const a = proxy.applyBackendValidationMemo(freshToken() as never, now);
        const b = route.applyBackendValidationMemo(freshToken() as never, now);
        // Let both reach the memo before the backend answers.
        await new Promise((resolve) => setTimeout(resolve, 20));
        for (const release of pending) {
            release(
                new Response(JSON.stringify({ valid: true }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                }),
            );
        }
        await Promise.all([a, b]);

        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
