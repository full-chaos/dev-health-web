import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CHAOS-14884: a password change revokes every older session, the caller's own one included; a change
// the backend answered marks the caller's old session as replaced (the sha256 of its id, 120 s).

const { valkey } = vi.hoisted(() => ({ valkey: { current: undefined as unknown } }));
vi.mock("@/lib/redis", () => ({ getRedis: async () => valkey.current }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), sealSessionHandoff: vi.fn() }));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://ops.example.test" }));

import { auth, sealSessionHandoff } from "@/lib/auth";
import { resetKeySetCacheForTests } from "@/lib/authServiceWire";
import { ACTOR, ISSUER, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";
import { supersedeValkey, supersededKey } from "@/test/supersedeValkey";
import { POST } from "../route";

const CHANGE = "/api/v1/auth/change-password";
const OLD_SID = "ses_OOOOOOOOOOOOOOOOOOOOOQ";
const fetchMock = vi.fn();
let fake = supersedeValkey();

const call = () =>
    POST(
        new Request("http://web.example.test/api/auth/change-password", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
                current_password: "current-secret-value-1",
                new_password: "brand-new-secret-value-2",
            }),
        }),
    );

beforeEach(() => {
    fake = supersedeValkey();
    valkey.current = fake.client;
    fetchMock.mockReset();
    resetKeySetCacheForTests();
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);
    vi.mocked(auth).mockResolvedValue({
        access_token: mint({ sid: OLD_SID, exp: inSeconds(1800) }),
        user: { id: "user-1" },
        expires: "2026-12-31T00:00:00.000Z",
    } as never);
    vi.mocked(sealSessionHandoff).mockReset();
    vi.mocked(sealSessionHandoff).mockResolvedValue("sealed-handoff");
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe("POST /api/auth/change-password marks the replaced session (CHAOS-14884)", () => {
    it("a change the backend answered marks the old session id's hash for 120 s", async () => {
        const exp = inSeconds(1800);
        fetchMock.mockImplementation(
            eddsaFetch({
                [CHANGE]: () =>
                    new Response(
                        JSON.stringify({
                            access_token: mint({ exp, act: ACTOR }),
                            refresh_token: "fresh-refresh",
                            expires_in: 1800,
                            user: { org_id: "org-a", role: "owner", is_superuser: false },
                        }),
                        { status: 200, headers: { "content-type": "application/json" } },
                    ),
            }),
        );
        const response = await call();
        expect(response.status).toBe(200);
        expect([...fake.store.keys()]).toEqual([supersededKey(OLD_SID)]);
        expect(fake.store.get(supersededKey(OLD_SID))?.seconds).toBe(120);
    });

    it("a refused change marks nothing", async () => {
        fetchMock.mockImplementation(
            eddsaFetch({
                [CHANGE]: () => new Response(JSON.stringify({ detail: "no" }), { status: 400 }),
            }),
        );
        await call();
        expect(fake.store.size).toBe(0);
    });
});
