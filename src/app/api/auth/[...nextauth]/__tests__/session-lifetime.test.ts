/**
 * CHAOS-14882: which session reads write the cookie, and with what expiry.
 * A plain read (nothing changed) writes no session cookie; a read that calls refresh writes it with
 * the full Auth.js maxAge (30 d) from now, so an active user's cookie still rolls at every refresh.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { encode } from "next-auth/jwt";
import { NextRequest } from "next/server";

const SECRET = "chaos-14882-lifetime-test-secret";
const COOKIE = "authjs.session-token";
const ORIGIN = "http://localhost:3000";
const DAY = 24 * 60 * 60 * 1000;

vi.stubEnv("AUTH_SECRET", SECRET);
vi.stubEnv("AUTH_URL", `${ORIGIN}/api/auth`);
vi.stubEnv("BACKEND_URL", "http://backend.test");
vi.stubEnv("AUTH_ACCESS_TOKEN_ISSUER", "https://auth.example.test");

const fetchSpy = vi.fn(async () => new Response("unavailable", { status: 503 }));

type Route = (req: NextRequest) => Promise<Response>;
let GET: Route;

beforeAll(async () => {
    vi.stubGlobal("fetch", fetchSpy);
    ({ GET } = (await import("../route")) as unknown as { GET: Route });
});

afterAll(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

async function chunkedCookie(): Promise<string> {
    const now = Date.now();
    const value = await encode({
        secret: SECRET,
        salt: COOKIE,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            // Large enough that the sealed value is split into chunks, as real 4096-byte tokens are.
            access_token: "a".repeat(6000),
            refresh_token: "refresh-1",
            expires_at: now + 60 * 60 * 1000,
            last_validated: now,
        },
    });
    const size = 3936;
    const parts: string[] = [];
    for (let i = 0; i * size < value.length; i += 1) {
        parts.push(`${COOKIE}.${i}=${value.slice(i * size, (i + 1) * size)}`);
    }
    expect(parts.length).toBeGreaterThan(1);
    return parts.join("; ");
}

async function cookie(expiresInMs: number): Promise<string> {
    const now = Date.now();
    const value = await encode({
        secret: SECRET,
        salt: COOKIE,
        token: {
            sub: "user-1",
            id: "user-1",
            org_id: "org-1",
            role: "member",
            is_superuser: false,
            access_token: "access-1",
            refresh_token: "refresh-1",
            expires_at: now + expiresInMs,
            last_validated: now,
        },
    });
    return `${COOKIE}=${value}`;
}

function sessionSetCookie(res: Response): string | undefined {
    return res.headers.getSetCookie().find((c) => c.startsWith(`${COOKIE}`));
}

describe("session cookie writes of GET /api/auth/session", () => {
    it("a plain read (fresh token, nothing changed) writes no session cookie", async () => {
        fetchSpy.mockClear();
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: await cookie(60 * 60 * 1000) },
            }),
        );
        expect(res.status).toBe(200);
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(sessionSetCookie(res)).toBeUndefined();
    });

    it("a plain read of a chunked session writes no session-token chunk", async () => {
        fetchSpy.mockClear();
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: await chunkedCookie() },
            }),
        );
        expect(res.status).toBe(200);
        expect(((await res.json()) as { user?: { id?: string } }).user?.id).toBe("user-1");
        expect(fetchSpy).not.toHaveBeenCalled();
        expect(res.headers.getSetCookie().filter((c) => c.startsWith(`${COOKIE}`))).toEqual([]);
    });

    it("a read that calls refresh writes the session cookie with the full 30 d expiry from now", async () => {
        fetchSpy.mockClear();
        const before = Date.now();
        const res = await GET(
            new NextRequest(`${ORIGIN}/api/auth/session`, {
                headers: { cookie: await cookie(60 * 1000) },
            }),
        );
        expect(res.status).toBe(200);
        expect(
            fetchSpy.mock.calls.map((c) => new URL(String((c as unknown[])[0])).pathname),
        ).toEqual(["/api/v1/auth/refresh"]);
        const line = sessionSetCookie(res);
        expect(line, "the refresh read wrote the session cookie").toBeDefined();
        const expires = Date.parse(/Expires=([^;]+)/i.exec(line!)?.[1] ?? "");
        expect(expires).toBeGreaterThanOrEqual(before + 30 * DAY - 5_000);
    });
});
