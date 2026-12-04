/**
 * CHAOS-14882: the page may apply the same sealed activeOrg / onboardComplete handoff again while it
 * lives (120 s) when a session read wrote the old session back. These cells pin what web main already
 * does: both kinds are accepted again within their life, and a handoff past its life is refused. The
 * life is the seal's 120 s plus the 15 s clock tolerance of the Auth.js JWT decode (@auth/core jwt.js).
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { decode, encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

const SECRET = "chaos-14882-reapply-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);

const fetchSpy = vi.fn(async () => {
    throw new Error("no backend in this test");
});

type Route = (req: NextRequest) => Promise<Response>;
let GET: Route;
let POST: Route;
let seal: typeof import("@/lib/auth").sealSessionHandoff;

beforeAll(async () => {
    vi.stubGlobal("fetch", fetchSpy);
    ({ GET, POST } = (await import("../route")) as unknown as { GET: Route; POST: Route });
    ({ sealSessionHandoff: seal } = await import("@/lib/auth"));
}, 120_000);

afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

async function cookieOrgO(): Promise<string> {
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
            expires_at: now + 60 * 60 * 1000,
            last_validated: now,
        },
    });
    return `${COOKIE}=${value}`;
}

async function applyHandoff(
    cookie: string,
    sessionHandoff: string,
): Promise<Record<string, unknown>> {
    const csrfRes = await GET(new NextRequest(`${ORIGIN}/api/auth/csrf`, { headers: { cookie } }));
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const csrfCookie = csrfRes.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith("authjs.csrf-token="));
    const res = await POST(
        new NextRequest(`${ORIGIN}/api/auth/session`, {
            method: "POST",
            headers: { cookie: `${cookie}; ${csrfCookie}`, "content-type": "application/json" },
            body: JSON.stringify({ csrfToken, data: { sessionHandoff } }),
        }),
    );
    expect(res.status).toBe(200);
    const line = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .find((c) => c.startsWith(`${COOKIE}=`));
    expect(line, "the update wrote a session cookie").toBeDefined();
    return ((await decode({
        secret: SECRET,
        salt: COOKIE,
        token: line!.slice(COOKIE.length + 1),
    })) ?? {}) as Record<string, unknown>;
}

const PAIRS = {
    activeOrg: {
        access_token: "access-B",
        refresh_token: "refresh-B",
        expires_in: 3600,
        user: { org_id: "org-B", role: "member" },
    },
    onboardComplete: {
        access_token: "access-B",
        refresh_token: "refresh-B",
        org_id: "org-B",
        role: "owner",
        expires_in: 3600,
    },
} as const;

describe("re-applying a sealed handoff while it lives", () => {
    it.each(["activeOrg", "onboardComplete"] as const)(
        "%s: the same handoff is accepted again after the old session was written back",
        async (kind) => {
            const handoff = await seal(kind, PAIRS[kind], "user-1");
            const first = await applyHandoff(await cookieOrgO(), handoff);
            expect({ org: first.org_id, access: first.access_token }).toEqual({
                org: "org-B",
                access: "access-B",
            });
            // A read in flight wrote the O session back; the page applies the same handoff again.
            const again = await applyHandoff(await cookieOrgO(), handoff);
            expect({ org: again.org_id, access: again.access_token }).toEqual({
                org: "org-B",
                access: "access-B",
            });
        },
    );

    it("a handoff past its 120 s life and the 15 s decode tolerance is refused: the session keeps the O pair", async () => {
        const handoff = await seal("activeOrg", PAIRS.activeOrg, "user-1");
        vi.useFakeTimers({ now: Date.now() + 137_000, toFake: ["Date"] });
        try {
            const late = await applyHandoff(await cookieOrgO(), handoff);
            expect({ org: late.org_id, access: late.access_token }).toEqual({
                org: "org-O",
                access: "access-O",
            });
        } finally {
            vi.useRealTimers();
        }
    });
});
