import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// CHAOS-14884: workspace creation gives the session a new pair while the old session stays live, so a
// read in flight could refresh the old pair and write it back. A creation the backend answered marks the
// old session as replaced (the sha256 of its id, 120 s); a refused one marks nothing.

const { valkey } = vi.hoisted(() => ({ valkey: { current: undefined as unknown } }));
vi.mock("@/lib/redis", () => ({ getRedis: async () => valkey.current }));
vi.mock("@/lib/auth", () => ({
    auth: vi.fn(),
    sealSessionHandoff: vi.fn(),
    forgetOwnImpersonationStatus: vi.fn(),
}));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://ops.example.test" }));

// CHAOS-15079: the real logger with its warn calls recorded (the logger is a Proxy: vi.spyOn cannot wrap it).
const { warnCalls } = vi.hoisted(() => ({ warnCalls: [] as unknown[][] }));
vi.mock("@/lib/logger", async (importOriginal) => {
    const real = await importOriginal<typeof import("@/lib/logger")>();
    const logger = new Proxy(real.logger, {
        get(target, prop, receiver) {
            const value = Reflect.get(target, prop, receiver) as unknown;
            if (prop !== "warn" || typeof value !== "function") return value;
            return (...args: unknown[]) => {
                warnCalls.push(args);
                return (value as (...a: unknown[]) => unknown).apply(target, args);
            };
        },
    });
    return { ...real, logger };
});

import { auth, sealSessionHandoff } from "@/lib/auth";
import { resetKeySetCacheForTests } from "@/lib/authServiceWire";
import { ISSUER, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";
import { supersedeValkey, supersededKey } from "@/test/supersedeValkey";
import { createWorkspace } from "../actions";

const OLD_SID = "ses_OOOOOOOOOOOOOOOOOOOOOQ";
let fake = supersedeValkey();

// CHAOS-15079: the caller's lineage (in-process session field) and the generation records.
const LINEAGE = "lineage-of-the-caller";
const generationKey = (lineage: string) =>
    `web:session-gen:${createHash("sha256").update(lineage).digest("hex")}`;
const generationWarnings = () =>
    warnCalls.filter(
        ([fields]) => (fields as { operation?: string })?.operation === "generation_set",
    );
/** The fake Valkey, with every SET of a generation key failing. */
function failGenerationWrites() {
    const set = fake.client.set;
    fake.client.set = async (key, value, ex, seconds) => {
        if (key.startsWith("web:session-gen:")) throw new Error("valkey down");
        return set(key, value, ex, seconds);
    };
}

function backend(status: number, body: unknown) {
    const keyServer = eddsaFetch({});
    vi.stubGlobal(
        "fetch",
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
            String(input).startsWith(ISSUER)
                ? keyServer(input, init)
                : new Response(JSON.stringify(body), {
                      status,
                      headers: { "content-type": "application/json" },
                  }),
        ),
    );
}

describe("createWorkspace marks the replaced session (CHAOS-14884)", () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        fake = supersedeValkey();
        valkey.current = fake.client;
        vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);
        resetKeySetCacheForTests();
        vi.mocked(auth).mockResolvedValue({
            access_token: mint({ sid: OLD_SID, exp: inSeconds(1800) }),
            user: { id: "user-1" },
            expires: "2026-12-31T00:00:00.000Z",
        } as never);
        vi.mocked(sealSessionHandoff).mockReset();
        vi.mocked(sealSessionHandoff).mockResolvedValue("sealed-handoff");
    });

    it("a workspace the backend created marks the old session id's hash for 120 s", async () => {
        backend(200, {
            access_token: mint({ exp: inSeconds(1800) }),
            refresh_token: "onboard-refresh",
            org_id: "org-new",
            role: "owner",
            expires_in: 1800,
        });
        expect(await createWorkspace("Acme")).toMatchObject({ ok: true });
        // CHAOS-15079: the generation record is written too (its own cells below).
        expect(
            [...fake.store.keys()].filter((key) => key.startsWith("web:session-superseded:")),
        ).toEqual([supersededKey(OLD_SID)]);
        expect(fake.store.get(supersededKey(OLD_SID))?.seconds).toBe(120);
    });

    it("a refused creation marks nothing", async () => {
        backend(400, { detail: "Org limit reached" });
        expect(await createWorkspace("Acme")).toMatchObject({ ok: false });
        expect(fake.store.size).toBe(0);
    });
});

describe("createWorkspace continues the session generation (CHAOS-15079)", () => {
    beforeEach(() => {
        warnCalls.length = 0;
        fake = supersedeValkey();
        valkey.current = fake.client;
        vi.mocked(sealSessionHandoff).mockReset();
        vi.mocked(sealSessionHandoff).mockResolvedValue("sealed-handoff");
        vi.mocked(auth).mockResolvedValue({
            access_token: mint({ sid: OLD_SID, exp: inSeconds(1800) }),
            session_lineage: LINEAGE,
            user: { id: "user-1" },
            expires: "2026-12-31T00:00:00.000Z",
        } as never);
    });

    it("stores a new generation for the caller's lineage for 120 s, before the sid mark, and seals it into the handoff", async () => {
        const setKeys: string[] = [];
        const set = fake.client.set;
        fake.client.set = async (key, value, ex, seconds) => {
            setKeys.push(key);
            return set(key, value, ex, seconds);
        };
        backend(200, {
            access_token: mint({ exp: inSeconds(1800) }),
            refresh_token: "onboard-refresh",
            org_id: "org-new",
            role: "owner",
            expires_in: 1800,
        });
        expect(await createWorkspace("Acme")).toMatchObject({ ok: true });
        expect(setKeys, "the generation is stored first, then the sid mark (one release)").toEqual([
            generationKey(LINEAGE),
            supersededKey(OLD_SID),
        ]);
        const record = fake.store.get(generationKey(LINEAGE));
        expect(record?.seconds).toBe(120);
        expect([...fake.store.keys()].join()).not.toContain(LINEAGE);
        const sealedWith = vi.mocked(sealSessionHandoff).mock.calls[0]?.[3];
        expect(sealedWith).toEqual({ lineage: LINEAGE, gen: record?.value });
        expect(generationWarnings()).toHaveLength(0);
    });

    it("a failed generation write: one warning, and the handoff carries no gen (nothing is held)", async () => {
        failGenerationWrites();
        backend(200, {
            access_token: mint({ exp: inSeconds(1800) }),
            refresh_token: "onboard-refresh",
            org_id: "org-new",
            role: "owner",
            expires_in: 1800,
        });
        expect(await createWorkspace("Acme")).toMatchObject({ ok: true });
        expect(generationWarnings()).toHaveLength(1);
        expect(vi.mocked(sealSessionHandoff).mock.calls[0]?.[3]).toEqual({ lineage: LINEAGE });
        expect(fake.store.has(generationKey(LINEAGE))).toBe(false);
        expect(fake.store.has(supersededKey(OLD_SID)), "the sid mark is still written").toBe(true);
    });
});
