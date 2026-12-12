import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/lib/sessionRefused", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/sessionRefused")>()),
    markSessionRefused: vi.fn(async () => undefined),
}));

import {
    applyBackendValidationMemo,
    resetValidationMemoForTests,
    setValidationMemoLimitForTests,
} from "@/lib/authValidationMemo";
import { processMemo } from "@/lib/processMemo";
import { VALIDATION_INTERVAL_MS } from "@/lib/sessionTiming";

const T0 = Date.UTC(2026, 10, 1, 12, 0, 0);

type Token = Record<string, unknown>;

function tokenOf(name: string): Token {
    return {
        id: "user-1",
        access_token: `synthetic-access-${name}`,
        refresh_token: "synthetic-refresh",
    };
}

function answer(valid: boolean): Response {
    return new Response(JSON.stringify({ valid }), { status: 200 });
}

function stubFetch(valid = true): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async () => answer(valid));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

async function validate(name: string, now: number): Promise<Token> {
    const token = tokenOf(name);
    await applyBackendValidationMemo(token as never, now);
    return token;
}

async function callsFor(
    name: string,
    now: number,
    fetchMock: ReturnType<typeof vi.fn>,
): Promise<number> {
    const before = fetchMock.mock.calls.length;
    await validate(name, now);
    return fetchMock.mock.calls.length - before;
}

beforeEach(() => {
    resetValidationMemoForTests();
});

afterEach(() => {
    resetValidationMemoForTests();
    vi.unstubAllGlobals();
});

function routedFetch(
    failing: ReadonlySet<string>,
    gates: ReadonlyMap<string, Promise<Response>> = new Map(),
): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn(async (_url: unknown, init?: { body?: string }) => {
        const name = /synthetic-access-([a-z0-9]+)/.exec(String(init?.body))?.[1] ?? "";
        const gate = gates.get(name);
        if (gate) return gate;
        return failing.has(name) ? new Response("down", { status: 503 }) : answer(true);
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

describe("validation memo bound", () => {
    it("evicts the oldest entry when a new access token arrives at the cap", async () => {
        const fetchMock = stubFetch();
        setValidationMemoLimitForTests(3);
        for (const name of ["a", "b", "c", "d"]) await validate(name, T0);
        expect(fetchMock).toHaveBeenCalledTimes(4);

        expect(await callsFor("b", T0, fetchMock)).toBe(0);
        expect(await callsFor("c", T0, fetchMock)).toBe(0);
        expect(await callsFor("a", T0, fetchMock)).toBe(1);
    });

    it("drops a dead entry before a live one at the cap", async () => {
        const fetchMock = stubFetch();
        setValidationMemoLimitForTests(3);
        const later = T0 + 2 * VALIDATION_INTERVAL_MS;
        await validate("a", later);
        await validate("b", T0);
        await validate("c", later);
        await validate("d", later);

        const memo = processMemo<unknown>("authValidationMemo");
        expect(memo.size).toBe(3);
        expect(await callsFor("a", later, fetchMock)).toBe(0);
        expect(await callsFor("c", later, fetchMock)).toBe(0);
    });

    it("never evicts an in-flight entry and parallel reads still share one call", async () => {
        let release: (res: Response) => void = () => undefined;
        const gate = new Promise<Response>((resolve) => {
            release = resolve;
        });
        const fetchMock = vi.fn(async (..._args: unknown[]) => gate);
        vi.stubGlobal("fetch", fetchMock);
        setValidationMemoLimitForTests(2);

        const reads = [validate("x", T0), validate("x", T0), validate("x", T0)];
        const other = validate("y", T0);
        const third = validate("z", T0);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
        expect(processMemo<unknown>("authValidationMemo").size).toBe(3);
        const late = validate("x", T0);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchMock).toHaveBeenCalledTimes(3);
        release(answer(true));
        await Promise.all([...reads, other, third, late]);

        const xCalls = fetchMock.mock.calls.filter(([, init]) =>
            String((init as { body?: string } | undefined)?.body).includes("synthetic-access-x"),
        );
        expect(xCalls).toHaveLength(1);
    });

    it("keeps a live transient entry and evicts the oldest valid entry at the cap", async () => {
        const fetchMock = routedFetch(new Set(["t"]));
        setValidationMemoLimitForTests(3);
        const first = await validate("t", T0);
        expect(first.validation_failures).toBe(1);
        await validate("v1", T0);
        await validate("v2", T0);
        await validate("w", T0);
        expect(fetchMock).toHaveBeenCalledTimes(4);

        expect(await callsFor("t", T0, fetchMock)).toBe(0);
        expect(await callsFor("v2", T0, fetchMock)).toBe(0);
        expect(await callsFor("w", T0, fetchMock)).toBe(0);

        const after = T0 + 2 * VALIDATION_INTERVAL_MS;
        const again = await validate("t", after);
        expect(again.validation_failures).toBe(2);
        expect(fetchMock).toHaveBeenCalledTimes(5);
        expect(await callsFor("v1", after, fetchMock)).toBe(1);
    });

    it("evicts the oldest transient entry when only transient and in-flight entries are left", async () => {
        let release: (res: Response) => void = () => undefined;
        const gate = new Promise<Response>((resolve) => {
            release = resolve;
        });
        const fetchMock = routedFetch(new Set(["t1", "t2"]), new Map([["i", gate]]));
        setValidationMemoLimitForTests(3);
        await validate("t1", T0);
        await validate("t2", T0);
        const pending = validate("i", T0);
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));

        await validate("n", T0);
        const memo = processMemo<unknown>("authValidationMemo");
        expect(memo.size).toBe(3);
        expect(await callsFor("t2", T0, fetchMock)).toBe(0);
        const late = validate("i", T0);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(fetchMock).toHaveBeenCalledTimes(4);

        release(answer(true));
        await Promise.all([pending, late]);
        expect(fetchMock).toHaveBeenCalledTimes(4);
        expect(await callsFor("t1", T0, fetchMock)).toBe(1);
    });

    it("writes anyway when every entry is in flight at the cap", async () => {
        let release: (res: Response) => void = () => undefined;
        const gate = new Promise<Response>((resolve) => {
            release = resolve;
        });
        const fetchMock = routedFetch(
            new Set(),
            new Map([
                ["a", gate],
                ["b", gate],
                ["c", gate],
            ]),
        );
        setValidationMemoLimitForTests(2);
        const memo = processMemo<unknown>("authValidationMemo");

        const reads = [validate("a", T0), validate("b", T0), validate("c", T0)];
        await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
        expect(memo.size).toBe(3);

        release(answer(true));
        await Promise.all(reads);
        expect(memo.size).toBe(3);

        await validate("d", T0);
        expect(memo.size).toBe(2);
    });

    it("deletes a dead entry that a read finds", async () => {
        const fetchMock = stubFetch();
        setValidationMemoLimitForTests(3);
        const later = T0 + 2 * VALIDATION_INTERVAL_MS;
        await validate("a", T0);
        await validate("b", later);
        await validate("c", later);

        expect(await callsFor("a", later, fetchMock)).toBe(1);
        await validate("d", later);

        expect(await callsFor("a", later, fetchMock)).toBe(0);
        expect(await callsFor("c", later, fetchMock)).toBe(0);
        expect(await callsFor("b", later, fetchMock)).toBe(1);
    });

    it("answers invalid again and gives no bearer when an invalid entry was evicted", async () => {
        const fetchMock = stubFetch(false);
        setValidationMemoLimitForTests(2);
        const first = await validate("a", T0);
        expect(first.access_token).toBeUndefined();
        await validate("b", T0);
        await validate("c", T0);

        const again = await validate("a", T0);
        expect(fetchMock.mock.calls.length).toBe(4);
        expect(again.access_token).toBeUndefined();
        expect(again.refresh_token).toBeUndefined();
        expect(again.error).toBe("user_invalid");
    });
});
