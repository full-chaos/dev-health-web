import { beforeEach, describe, expect, it, vi } from "vitest";

const { valkey, logged } = vi.hoisted(() => ({
    valkey: { current: undefined as unknown },
    logged: [] as unknown[],
}));
vi.mock("@/lib/redis", () => ({ getRedis: async () => valkey.current }));
vi.mock("@/lib/auth", () => ({
    auth: vi.fn(),
    sealSessionHandoff: vi.fn(),
    forgetOwnImpersonationStatus: vi.fn(),
}));
vi.mock("@/lib/origin", () => ({ getBackendUrl: () => "http://ops.example.test" }));
vi.mock("@/lib/logger", () => {
    const record =
        () =>
        (...args: unknown[]) =>
            logged.push(args);
    const child = () => ({
        info: record(),
        warn: record(),
        error: record(),
        debug: record(),
        child,
    });
    return { logger: { ...child(), child } };
});

import { auth, sealSessionHandoff } from "@/lib/auth";
import { resetKeySetCacheForTests } from "@/lib/authServiceWire";
import { ISSUER, SID, eddsaFetch, inSeconds, mint } from "@/test/eddsaAnswer";
import { supersedeValkey, supersededKey } from "@/test/supersedeValkey";

const TOKEN = "e2e-invite-ok";

async function accept(token = TOKEN) {
    const { acceptInvite } = await import("../acceptInvite");
    return acceptInvite(token);
}

function backend(status: number, body: unknown) {
    const keyServer = eddsaFetch({});
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        String(input).startsWith(ISSUER)
            ? keyServer(input, init)
            : new Response(JSON.stringify(body), {
                  status,
                  headers: { "content-type": "application/json" },
              }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
}

const refusal = (message: string) => ({ detail: { message } });

const ACCEPTED = {
    access_token: mint({ exp: inSeconds(1800) }),
    refresh_token: "invite-refresh",
    token_type: "bearer",
    expires_in: 3600,
    org_id: "org-e2e-invited",
    org_name: "Invited Org",
    role: "member",
};

let fake = supersedeValkey();

function signedIn(user: Record<string, unknown> = {}, sid?: string) {
    vi.mocked(auth).mockResolvedValue({
        access_token: mint({ exp: inSeconds(1800), ...(sid === undefined ? {} : { sid }) }),
        user: { id: "user-1", ...user },
        expires: "2099-01-01T00:00:00.000Z",
    } as never);
}

// CHAOS-14917: the accept-invite server action. The page sends the invite token once, on a click; the
// backend adds the membership and answers a token pair for the new org, which reaches the page sealed.
describe("acceptInvite server action", () => {
    beforeEach(() => {
        vi.unstubAllGlobals();
        vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", ISSUER);
        resetKeySetCacheForTests();
        fake = supersedeValkey();
        valkey.current = fake.client;
        logged.length = 0;
        signedIn();
        vi.mocked(sealSessionHandoff).mockReset();
        vi.mocked(sealSessionHandoff).mockResolvedValue("sealed-handoff");
    });

    it("refuses with no session before any backend call", async () => {
        vi.mocked(auth).mockResolvedValue(null as never);
        const fetchMock = backend(200, ACCEPTED);
        expect(await accept()).toEqual({ ok: false, reason: "signin" });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("refuses while impersonating before any backend call", async () => {
        signedIn({ is_impersonating: true });
        const fetchMock = backend(200, ACCEPTED);
        expect(await accept()).toEqual({ ok: false, reason: "failed" });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("posts {token} to /api/v1/auth/accept-invite with the session bearer", async () => {
        const fetchMock = backend(200, ACCEPTED);
        await accept();
        const calls = fetchMock.mock.calls.filter(([url]) => !String(url).startsWith(ISSUER));
        expect(calls).toHaveLength(1);
        const [url, init] = calls[0] as [string, RequestInit];
        expect(url).toBe("http://ops.example.test/api/v1/auth/accept-invite");
        expect(init.method).toBe("POST");
        const session = await auth();
        expect((init.headers as Record<string, string>).Authorization).toBe(
            `Bearer ${(session as { access_token: string }).access_token}`,
        );
        expect(JSON.parse(init.body as string)).toEqual({ token: TOKEN });
    });

    it("seals an activeOrg handoff for the new org and keeps is_superuser from the session", async () => {
        signedIn({ is_superuser: true });
        backend(200, ACCEPTED);
        const result = await accept();

        expect(result).toEqual({
            ok: true,
            orgId: "org-e2e-invited",
            sessionHandoff: "sealed-handoff",
        });
        expect(JSON.stringify(result)).not.toContain(ACCEPTED.access_token);
        expect(sealSessionHandoff).toHaveBeenCalledWith(
            "activeOrg",
            expect.objectContaining({
                access_token: ACCEPTED.access_token,
                refresh_token: "invite-refresh",
                expires_in: 3600,
                user: { org_id: "org-e2e-invited", role: "member", is_superuser: true },
                sid: SID,
            }),
            "user-1",
            // CHAOS-15079: the generation the session continues with (its cells: supersede-mark.test.ts).
            expect.objectContaining({ lineage: expect.any(String) }),
        );
    });

    it("marks the old session superseded before it returns the handoff", async () => {
        backend(200, ACCEPTED);
        expect(await accept()).toMatchObject({ ok: true });
        // CHAOS-15079: the generation record is written too (its cells: supersede-mark.test.ts).
        expect(
            [...fake.store.keys()].filter((key) => key.startsWith("web:session-superseded:")),
        ).toEqual([supersededKey(SID)]);
    });

    it("maps 400 Invalid or expired invite to expired", async () => {
        backend(400, refusal("Invalid or expired invite"));
        expect(await accept()).toEqual({ ok: false, reason: "expired" });
        expect(sealSessionHandoff).not.toHaveBeenCalled();
        expect(fake.store.size).toBe(0);
    });

    it("maps 400 already a member to used", async () => {
        backend(400, refusal("User is already a member of this organization"));
        expect(await accept()).toEqual({ ok: false, reason: "used" });
    });

    it("maps 403 invite_email_mismatch to wrong_account and 403 invite_email_unverified to unverified", async () => {
        backend(403, refusal("invite_email_mismatch"));
        expect(await accept()).toEqual({ ok: false, reason: "wrong_account" });
        backend(403, refusal("invite_email_unverified"));
        expect(await accept()).toEqual({ ok: false, reason: "unverified" });
    });

    it("an access token that does not verify leaves the session unchanged", async () => {
        for (const access_token of ["not-a-jwt", mint({ iss: "https://other.example.test" })]) {
            backend(200, { ...ACCEPTED, access_token });
            expect(await accept()).toEqual({ ok: false, reason: "failed" });
        }
        expect(sealSessionHandoff).not.toHaveBeenCalled();
        expect(fake.store.size).toBe(0);
    });

    // CHAOS-15077: the token answers are read through the action, and what it hands the browser is the outcome.
    it("an EdDSA pair with a service token is sealed with exactly the verified session fields, and only the old session is marked", async () => {
        const INCOMING = "ses_CCCCCCCCCCCCCCCCCCCCCC";
        signedIn({}, INCOMING);
        const exp = inSeconds(1800);
        const access = mint({ exp });
        const service = mint({ aud: "auth-service", exp });
        backend(200, { ...ACCEPTED, access_token: access, session_access_token: service });

        expect(await accept()).toEqual({
            ok: true,
            orgId: "org-e2e-invited",
            sessionHandoff: "sealed-handoff",
        });
        expect(vi.mocked(sealSessionHandoff).mock.calls).toHaveLength(1);
        expect(vi.mocked(sealSessionHandoff).mock.calls[0]).toEqual([
            "activeOrg",
            {
                access_token: access,
                refresh_token: "invite-refresh",
                expires_in: 3600,
                user: { org_id: "org-e2e-invited", role: "member", is_superuser: false },
                access_exp: exp,
                sid: SID,
                session_access_token: service,
                session_exp: exp,
            },
            "user-1",
            expect.objectContaining({ lineage: expect.any(String) }),
        ]);
        expect(
            [...fake.store.keys()].filter((key) => key.startsWith("web:session-superseded:")),
        ).toEqual([supersededKey(INCOMING)]);
    });

    it("an HS256 access token is refused: no handoff, no session change", async () => {
        // Valid claims, signed by the trusted key: only the algorithm names it HS256.
        backend(200, { ...ACCEPTED, access_token: mint({ alg: "HS256", exp: inSeconds(1800) }) });

        expect(await accept()).toEqual({ ok: false, reason: "failed" });
        expect(sealSessionHandoff).not.toHaveBeenCalled();
        expect(fake.store.size).toBe(0);
        expect(logged.some((args) => (args as [{ read?: string }])[0].read === "refused")).toBe(
            true,
        );
    });

    it("an access token that differs from a valid one only in its signature is refused", async () => {
        const [header, payload] = mint({ exp: inSeconds(1800) }).split(".");
        backend(200, {
            ...ACCEPTED,
            access_token: `${header}.${payload}.${Buffer.alloc(64).toString("base64url")}`,
        });

        expect(await accept()).toEqual({ ok: false, reason: "failed" });
        expect(sealSessionHandoff).not.toHaveBeenCalled();
        expect(fake.store.size).toBe(0);
    });

    it.each([
        ["expires 1 s before the access token", { exp: -1 }],
        ["names another session", { sid: "ses_BBBBBBBBBBBBBBBBBBBBBB" }],
    ])("a service token that %s is refused: no handoff, no session change", async (_name, over) => {
        const exp = inSeconds(1800);
        backend(200, {
            ...ACCEPTED,
            access_token: mint({ exp }),
            session_access_token: mint({
                aud: "auth-service",
                exp: exp + ("exp" in over ? over.exp : 0),
                ...("sid" in over ? { sid: over.sid } : {}),
            }),
        });

        expect(await accept()).toEqual({ ok: false, reason: "failed" });
        expect(sealSessionHandoff).not.toHaveBeenCalled();
        expect(fake.store.size).toBe(0);
        expect(logged.some((args) => (args as [{ read?: string }])[0].read === "refused")).toBe(
            true,
        );
    });

    it("never logs the token", async () => {
        backend(200, ACCEPTED);
        await accept();
        backend(400, refusal("Invalid or expired invite"));
        await accept();
        backend(500, { detail: "boom" });
        await accept();
        vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
        await accept();
        expect(logged.length).toBeGreaterThan(0);
        expect(JSON.stringify(logged)).not.toContain(TOKEN);
    });
});
