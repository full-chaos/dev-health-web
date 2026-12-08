import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({
    auth: vi.fn(),
    sealSessionHandoff: vi.fn(),
    forgetOwnImpersonationStatus: vi.fn(),
}));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://ops.example.test" }));

import { auth, sealSessionHandoff } from "@/lib/auth";
import { resetKeySetCacheForTests } from "@/lib/authServiceWire";
import { ISSUER, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";
import { createWorkspace, skipIntegrationStep } from "../actions";

function backend(status: number, body: unknown, contentType = "application/json") {
    const keyServer = eddsaFetch({});
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).startsWith(ISSUER)
            ? keyServer(input, init)
            : new Response(typeof body === "string" ? body : JSON.stringify(body), {
                  status,
                  headers: { "content-type": contentType },
              }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

const ONBOARDED = {
    access_token: mint({ exp: inSeconds(1800) }),
    refresh_token: "onboard-refresh",
    org_id: "org-new",
    role: "owner",
    expires_in: 3600,
};

describe("onboarding server actions (CHAOS-12088)", () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);
        resetKeySetCacheForTests();
        vi.mocked(auth).mockResolvedValue({
            access_token: "session-access",
            user: { id: "user-1" },
            expires: "2026-12-31T00:00:00.000Z",
        } as never);
        vi.mocked(sealSessionHandoff).mockReset();
        vi.mocked(sealSessionHandoff).mockResolvedValue("sealed-handoff");
    });

    describe("createWorkspace", () => {
        it("refuses without a session and calls no backend", async () => {
            vi.mocked(auth).mockResolvedValue(null as never);
            const fetchMock = backend(200, ONBOARDED);
            expect(await createWorkspace("Acme")).toEqual({ ok: false, status: 401 });
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it("creates the workspace with the session token and returns the new pair sealed only", async () => {
            const fetchMock = backend(200, ONBOARDED);
            const result = await createWorkspace("Acme");

            expect(result).toEqual({
                ok: true,
                orgId: "org-new",
                sessionHandoff: "sealed-handoff",
            });
            expect(JSON.stringify(result)).not.toContain(ONBOARDED.access_token);
            const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
            expect(url).toBe("http://ops.example.test/api/v1/auth/onboard");
            expect(init.method).toBe("POST");
            expect((init.headers as Record<string, string>).Authorization).toBe(
                "Bearer session-access",
            );
            expect(JSON.parse(init.body as string)).toEqual({
                action: "create_org",
                org_name: "Acme",
            });
            expect(sealSessionHandoff).toHaveBeenCalledWith(
                "onboardComplete",
                ONBOARDED,
                "user-1",
                // CHAOS-15079: the generation the session continues with (its cells: supersede-mark.test.ts).
                expect.objectContaining({ lineage: expect.any(String) }),
            );
        });

        it("sends no org_name for a blank name", async () => {
            const fetchMock = backend(200, ONBOARDED);
            await createWorkspace("");
            const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
            expect(JSON.parse(init.body as string)).toEqual({ action: "create_org" });
        });

        it("returns the detail of a validation refusal only", async () => {
            backend(400, { detail: "Org limit reached" });
            expect(await createWorkspace("Acme")).toEqual({
                ok: false,
                status: 400,
                detail: "Org limit reached",
            });
            backend(500, { detail: "internal stack" });
            expect(await createWorkspace("Acme")).toEqual({ ok: false, status: 500 });
            backend(429, "Rate limit exceeded", "text/plain");
            expect(await createWorkspace("Acme")).toEqual({ ok: false, status: 429 });
            expect(sealSessionHandoff).not.toHaveBeenCalled();
        });

        it("reports no answer when the call fails", async () => {
            vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
            expect(await createWorkspace("Acme")).toEqual({ ok: false, status: null });
        });

        it("refuses an onboard answer whose access token does not verify and seals nothing", async () => {
            for (const access_token of [
                "not-a-jwt",
                mint({ exp: inSeconds(-5) }),
                mint({ iss: "https://other.example.test" }),
                mint({ alg: "none" }),
            ]) {
                backend(200, { ...ONBOARDED, access_token });
                expect(await createWorkspace("Acme")).toEqual({ ok: false, status: 502 });
            }
            expect(sealSessionHandoff).not.toHaveBeenCalled();
        });

        it("refuses a 2xx without a token pair and leaves the session alone", async () => {
            backend(200, { org_id: "org-new" });
            expect(await createWorkspace("Acme")).toEqual({ ok: false, status: 502 });
            expect(sealSessionHandoff).not.toHaveBeenCalled();
        });

        it("answers 502 when the seal fails, with no pair in the result", async () => {
            vi.mocked(sealSessionHandoff).mockRejectedValue(new Error("no auth secret"));
            backend(200, ONBOARDED);
            const result = await createWorkspace("Acme");
            expect(result).toEqual({ ok: false, status: 502 });
            expect(JSON.stringify(result)).not.toContain(ONBOARDED.access_token);
        });
    });

    describe("skipIntegrationStep", () => {
        it("refuses without a session and calls no backend", async () => {
            vi.mocked(auth).mockResolvedValue(null as never);
            const fetchMock = backend(200, {});
            expect(await skipIntegrationStep()).toEqual({ ok: false, status: 401 });
            expect(fetchMock).not.toHaveBeenCalled();
        });

        it("records the skip with the session token", async () => {
            const fetchMock = backend(200, {});
            expect(await skipIntegrationStep()).toEqual({ ok: true });
            const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
            expect(url).toBe("http://ops.example.test/api/v1/auth/onboarding/skip-integration");
            expect(init.method).toBe("POST");
            expect((init.headers as Record<string, string>).Authorization).toBe(
                "Bearer session-access",
            );
        });

        it("reports a refusal and a failed call", async () => {
            backend(500, "nope", "text/plain");
            expect(await skipIntegrationStep()).toEqual({ ok: false, status: 500 });
            vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
            expect(await skipIntegrationStep()).toEqual({ ok: false, status: null });
        });
    });
});
