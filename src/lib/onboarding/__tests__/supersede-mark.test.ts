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

import { auth, sealSessionHandoff } from "@/lib/auth";
import { resetKeySetCacheForTests } from "@/lib/authServiceWire";
import { ISSUER, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";
import { supersedeValkey, supersededKey } from "@/test/supersedeValkey";
import { createWorkspace } from "../actions";

const OLD_SID = "ses_OOOOOOOOOOOOOOOOOOOOOQ";
let fake = supersedeValkey();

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
        expect([...fake.store.keys()]).toEqual([supersededKey(OLD_SID)]);
        expect(fake.store.get(supersededKey(OLD_SID))?.seconds).toBe(120);
    });

    it("a refused creation marks nothing", async () => {
        backend(400, { detail: "Org limit reached" });
        expect(await createWorkspace("Acme")).toMatchObject({ ok: false });
        expect(fake.store.size).toBe(0);
    });
});
