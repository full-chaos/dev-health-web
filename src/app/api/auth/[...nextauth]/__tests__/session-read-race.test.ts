/**
 * CHAOS-14882: a session read that the browser started before an org switch
 * update must not write the old organization back over the new session cookie. The browser applies
 * Set-Cookie in answer order: the update answers first, the slower read answers second.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

const SECRET = "chaos-14882-race-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", "https://auth.example.test");

// The backend refuses the superseded O session: refresh and validate both answer 401.
const fetchSpy = vi.fn(
    async () =>
        new Response(JSON.stringify({ detail: "session revoked" }), {
            status: 401,
            headers: { "content-type": "application/json" },
        }),
);

type Route = (req: NextRequest) => Promise<Response>;
let GET: Route;
let POST: Route;
let seal: (kind: "activeOrg", pair: unknown, userId: string) => Promise<string>;

beforeAll(async () => {
    vi.stubGlobal("fetch", fetchSpy);
    ({ GET, POST } = (await import("../route")) as unknown as { GET: Route; POST: Route });
    ({ sealSessionHandoff: seal } = (await import("@/lib/auth")) as unknown as {
        sealSessionHandoff: typeof seal;
    });
});

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

type Arm = "plain" | "refresh" | "validation";

async function cookieOrgO(arm: Arm = "plain"): Promise<string> {
    const now = Date.now();
    const value = await encode({
        secret: SECRET,
        salt: COOKIE,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: "org-O",
            role: "member",
            is_superuser: false,
            access_token: "access-O",
            refresh_token: "refresh-O",
            // refresh: inside the 5 min refresh lead; validation: last check older than 60 s.
            expires_at: arm === "refresh" ? now + 60 * 1000 : now + 60 * 60 * 1000,
            last_validated: arm === "validation" ? now - 120 * 1000 : now,
        },
    });
    return `${COOKIE}=${value}`;
}

function sessionCookieOf(res: Response): string | undefined {
    return res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith(`${COOKIE}=`));
}

async function tokenOf(cookie: string) {
    return decode({ secret: SECRET, salt: COOKIE, token: cookie.slice(COOKIE.length + 1) });
}
async function orgOf(cookie: string): Promise<unknown> {
    return (await tokenOf(cookie))?.org_id;
}

async function applyUpdate(cookie: string, sessionHandoff: string): Promise<string> {
    const csrfRes = await GET(new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie } }));
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfCookie = csrfRes.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith("authjs.csrf-token="));
    const update = await POST(
        new NextRequest(`${ORIGIN}/api/auth/session`, {
            method: "POST",
            headers: { cookie: `${cookie}; ${csrfCookie}`, "content-type": "application/json" },
            body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
        }),
    );
    expect(update.status).toBe(200);
    const jar = sessionCookieOf(update);
    expect(jar, "the update wrote a session cookie").toBeDefined();
    return jar!;
}

const PAIR_B = {
    access_token: "access-B",
    refresh_token: "refresh-B",
    expires_in: 3600,
    user: { org_id: "org-B", role: "member" },
};

const BACKEND_CALLS = {
    plain: [],
    refresh: ["/api/v1/auth/refresh"],
    validation: ["/api/v1/auth/validate"],
} as const;

/** The read leaves with the O cookie, the update writes B, the read answers last. Returns the jar and the handoff. */
async function raceOnce(arm: Arm): Promise<{ jar: string; sessionHandoff: string }> {
    fetchSpy.mockClear();
    const jarO = await cookieOrgO(arm);
    const readInFlight = GET(
        new NextRequest(`${ORIGIN}/api/auth/session`, { headers: { cookie: jarO } }),
    );
    const sessionHandoff = await seal("activeOrg", PAIR_B, "user-1");
    let jar = await applyUpdate(jarO, sessionHandoff);
    expect(await orgOf(jar), "the update wrote org B").toBe("org-B");
    const read = await readInFlight;
    jar = sessionCookieOf(read) ?? jar;
    const paths = fetchSpy.mock.calls.map(
        (call) => new URL(String((call as unknown[])[0])).pathname,
    );
    expect(paths, "the backend calls of the read in flight").toEqual(BACKEND_CALLS[arm]);
    return { jar, sessionHandoff };
}

async function pairOf(jar: string) {
    const token = await tokenOf(jar);
    return { org: token?.org_id, access: token?.access_token };
}

describe("a session read in flight during the org switch update", () => {
    it("plain read (changed nothing): writes no cookie, the session stays on org B", async () => {
        const { jar } = await raceOnce("plain");
        expect(await pairOf(jar)).toEqual({ org: "org-B", access: "access-B" });
    });

    // A read that refreshes or validates the superseded O pair is refused and still writes its
    // cleared session (the server cannot see the newer cookie). The page that switched confirms
    // the organization and applies the same handoff again (sessionHandoffApply.ts).
    it.each(["refresh", "validation"] as const)(
        "%s read: writes the cleared O session over B; the same handoff applied again restores B",
        async (arm) => {
            const { jar, sessionHandoff } = await raceOnce(arm);
            expect(await pairOf(jar), "the read in flight wrote over B").toEqual({
                org: "org-O",
                access: undefined,
            });
            const again = await applyUpdate(jar, sessionHandoff);
            expect(await pairOf(again)).toEqual({ org: "org-B", access: "access-B" });
        },
    );
});
