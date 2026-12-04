import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { warn } = vi.hoisted(() => ({ warn: vi.fn() }));
vi.mock("@/lib/logger", () => ({
    logger: { child: () => ({ warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() }) },
}));

import { applyOrgSessionHandoff, SESSION_HANDOFF_TRIES } from "@/lib/sessionHandoffApply";

const TARGET = "7f000000-0000-4000-8000-00000000000b";
const OLD = "7f000000-0000-4000-8000-00000000000a";
const HANDOFF = "sealed-handoff-value";

function sessionReads(...orgs: (string | null)[]) {
    const fetchMock = vi.fn(async () => {
        const org = orgs.length > 1 ? orgs.shift() : orgs[0];
        return Response.json(org === null ? {} : { user: { org_id: org } });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

describe("applyOrgSessionHandoff (CHAOS-14882)", () => {
    beforeEach(() => warn.mockReset());
    afterEach(() => vi.unstubAllGlobals());

    it("one update when the session holds the target; the read is no-store", async () => {
        const fetchMock = sessionReads(TARGET);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET)).toBe(true);
        expect(update).toHaveBeenCalledTimes(1);
        expect(update).toHaveBeenCalledWith({ sessionHandoff: HANDOFF });
        expect(fetchMock).toHaveBeenCalledWith("/api/auth/session", {
            cache: "no-store",
            credentials: "same-origin",
        });
        expect(warn).not.toHaveBeenCalled();
    });

    it("a read that wrote the old organization back: the same handoff is applied again", async () => {
        sessionReads(OLD, TARGET);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET)).toBe(true);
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
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET)).toBe(false);
        expect(update).toHaveBeenCalledTimes(3);
        expect(warn).toHaveBeenCalledTimes(3);
        expect(warn.mock.calls.map(([fields]) => fields)).toEqual(
            [1, 2, 3].map((attempt) => ({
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

    it("a read that fails or names no organization counts as a miss", async () => {
        sessionReads(null, TARGET);
        const update = vi.fn(async () => ({}));
        expect(await applyOrgSessionHandoff(update, HANDOFF, TARGET)).toBe(true);
        expect(update).toHaveBeenCalledTimes(2);
        expect(warn.mock.calls[0][0]).toMatchObject({ attempt: 1, got_org: "none" });
    });
});
