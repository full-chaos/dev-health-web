import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { warn, error, getSession } = vi.hoisted(() => ({
    warn: vi.fn(),
    error: vi.fn(),
    getSession: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({
    logger: { warn, error },
}));
vi.mock("next-auth/react", () => ({ getSession }));

import {
    applyOrgSessionHandoff,
    SESSION_HANDOFF_TRIES,
    SESSION_READY_BOUND_MS,
} from "@/lib/sessionHandoffApply";

/** The session provider is not loading. */
const ready = async () => true;

const TARGET = "7f000000-0000-4000-8000-00000000000b";
const OLD = "7f000000-0000-4000-8000-00000000000a";
const HANDOFF = "sealed-handoff-value";

/** Each getSession call answers the next organization (the last one repeats); null = a failed read. */
function sessionReads(...orgs: (string | null)[]) {
    getSession.mockImplementation(async () => {
        const org = orgs.length > 1 ? orgs.shift() : orgs[0];
        return org === null ? null : { user: { org_id: org }, expires: "e" };
    });
    return getSession;
}

describe("applyOrgSessionHandoff (CHAOS-14882)", () => {
    beforeEach(() => {
        warn.mockReset();
        error.mockReset();
        getSession.mockReset();
    });
    afterEach(() => vi.unstubAllGlobals());

    it("one update when the session holds the target; the read goes through the queued next-auth client", async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        const reads = sessionReads(TARGET);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, ready)).toBe(true);
        expect(update).toHaveBeenCalledTimes(1);
        expect(update).toHaveBeenCalledWith({ sessionHandoff: HANDOFF });
        expect(reads.mock.calls).toEqual([[{ broadcast: false }]]);
        // The confirm reads through the queued next-auth client, never a raw fetch of the session route.
        expect(fetchMock).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it("reads the session again after every update: a fresh read per try, never a kept answer", async () => {
        const reads = sessionReads(OLD, OLD, TARGET);
        const update = vi.fn(async () => ({}));
        const order: string[] = [];
        update.mockImplementation(async () => order.push("update"));
        reads.mockImplementation(async () => {
            order.push("read");
            return { user: { org_id: order.length >= 6 ? TARGET : OLD }, expires: "e" };
        });
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, ready)).toBe(true);
        expect(order).toEqual(["update", "read", "update", "read", "update", "read"]);
    });

    it("a read that wrote the old organization back: the same handoff is applied again", async () => {
        sessionReads(OLD, TARGET);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, ready)).toBe(true);
        expect(update.mock.calls).toEqual([
            [{ sessionHandoff: HANDOFF }],
            [{ sessionHandoff: HANDOFF }],
        ]);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it("stops after 3 updates, one line per miss, with 8-char id cuts only", async () => {
        sessionReads(OLD);
        const update = vi.fn(async () => ({}));
        expect(SESSION_HANDOFF_TRIES).toBe(3);
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, ready)).toBe(false);
        expect(update).toHaveBeenCalledTimes(3);
        expect(warn).toHaveBeenCalledTimes(3);
        expect(warn.mock.calls.map(([fields]) => fields)).toEqual(
            [1, 2, 3].map((attempt) => ({
                module: "session-handoff-apply",
                attempt,
                tries: 3,
                want_org: TARGET.slice(0, 8),
                got_org: OLD.slice(0, 8),
            })),
        );
        const text = JSON.stringify(warn.mock.calls);
        expect(text).not.toContain(TARGET);
        expect(text).not.toContain(OLD);
        expect(text).not.toContain(HANDOFF);
    });

    it("a failed read (null) is a miss inside the same bound, never a confirm", async () => {
        sessionReads(null, TARGET);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, ready)).toBe(true);
        expect(update).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[0][0]).toMatchObject({ attempt: 1, got_org: "none" });
    });

    it("failed reads only: 3 updates, then false (the switcher shows its error; no sign-out)", async () => {
        sessionReads(null);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, ready)).toBe(false);
        expect(update).toHaveBeenCalledTimes(3);
        expect(warn.mock.calls.map(([fields]) => fields.got_org)).toEqual(["none", "none", "none"]);
    });

    it("a read that throws is a miss too", async () => {
        getSession.mockRejectedValueOnce(new Error("offline")).mockResolvedValue({
            user: { org_id: TARGET },
            expires: "e",
        });
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, ready)).toBe(true);
        expect(update).toHaveBeenCalledTimes(2);
    });

    it("CHAOS-14898: the provider never leaves loading: no update, one loud line, false (no hang)", async () => {
        sessionReads(TARGET);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, async () => false)).toBe(
            false,
        );
        expect(update).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledTimes(1);
        expect(error.mock.calls[0][0]).toMatchObject({
            module: "session-handoff-apply",
            reason: "session_provider_loading_bound",
            bound_ms: SESSION_READY_BOUND_MS,
        });
        expect(SESSION_READY_BOUND_MS).toBe(15_000);
    });

    it("CHAOS-14898: an update that answered nothing waits for the provider before the confirm read", async () => {
        const order: string[] = [];
        let loading = false;
        getSession.mockImplementation(async () => {
            order.push(loading ? "read-while-loading" : "read");
            return { user: { org_id: TARGET }, expires: "e" };
        });
        const update = vi.fn(async () => {
            order.push("update");
            loading = true;
            return undefined;
        });
        const waitReady = vi.fn(async () => {
            order.push("wait");
            loading = false;
            return true;
        });
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, waitReady)).toBe(true);
        expect(order).toEqual(["wait", "update", "wait", "read"]);
    });

    it("CHAOS-14898: the bound winning after a no-op update stops with one loud line", async () => {
        sessionReads(TARGET);
        const update = vi.fn(async () => undefined);
        const answers = [true, false];
        const waitReady = vi.fn(async () => answers.shift() ?? false);
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET, waitReady)).toBe(false);
        expect(update).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledTimes(1);
    });
});
