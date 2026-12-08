/**
 * Session lifecycle against the live stack: token mint, refresh rotation and sign-out (go-api in front, auth-service
 * issuing the sessions). Run with playwright.live.config.ts in the auth journeys tier (LIVE_AUTH_JOURNEYS=1).
 *
 * Wire (ops): go-api forwards login, refresh and logout to auth-service (internal/apiservice/authproxy.go:316-322). The
 * refresh credential travels in the JSON body, never a cookie: login answers it as `refresh_token`
 * (internal/api/session/tokens.go:187), refresh and logout take `{ refresh_token }` and refresh answers the rotated one in
 * the same field (internal/auth/authapi/compat.go:297-310, 484).
 *
 * Budget: auth-service allows 20 logins per client address per 15 minutes, so this file logs in four times (one API login
 * per API test, one UI login) with one shared user; the forced-refresh replay cell (its own user, one UI login) runs only
 * in the --forced-refresh pass. No token, credential or password is logged or put in an assertion
 * message: compare with booleans, never with expect(token).toBe(...), whose failure output prints the values.
 */
import {
    expect,
    test,
    type APIRequestContext,
    type APIResponse,
    type Page,
} from "@playwright/test";
import { createHash } from "node:crypto";
import Redis from "ioredis";
import { decode } from "next-auth/jwt";
import { envFault, liveBackendUrl, registerUser, testEmail, verifyUserViaStack } from "./helpers";
import { REFRESH_IDLE_TTL_SECONDS } from "../../src/lib/sessionTiming";
import { markTtlCheckAtMs, REPLAY_CELL_TIMEOUT_MS, replayPlan } from "./replayTiming";

// Fixed budget of four logins; a retry must not spend more.
test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(120_000);

const password = "TestPass123!TestPass123!";

type Tokens = { readonly access: string; readonly refresh: string };

let userEmail: string | undefined;
// The UI sign-out cell keeps the cookies it held before sign-out; the update cell after it replays them.
let oldCookies = "";

async function sessionUserEmail(request: APIRequestContext): Promise<string> {
    if (userEmail) return userEmail;
    const email = testEmail("session-live");
    await registerUser(request, email, password);
    if (!verifyUserViaStack(email)) {
        envFault("verifyUserViaStack() returned non-OK — cannot verify the session test user");
    }
    userEmail = email;
    return email;
}

async function loginRaw(request: APIRequestContext, email: string): Promise<APIResponse> {
    return request.post(`${liveBackendUrl}/api/v1/auth/login`, { data: { email, password } });
}

async function login(request: APIRequestContext): Promise<Tokens> {
    const email = await sessionUserEmail(request);
    const res = await loginRaw(request, email);
    if (res.status() === 429) {
        envFault("Login rate-limited (429)");
    }
    expect(res.status(), "login status").toBe(200);
    const body = (await res.json()) as { access_token?: unknown; refresh_token?: unknown };
    expect(typeof body.access_token === "string" && body.access_token.length > 0).toBe(true);
    expect(typeof body.refresh_token === "string" && body.refresh_token.length > 0).toBe(true);
    return { access: body.access_token as string, refresh: body.refresh_token as string };
}

async function refresh(request: APIRequestContext, refreshToken: string): Promise<APIResponse> {
    return request.post(`${liveBackendUrl}/api/v1/auth/refresh`, {
        data: { refresh_token: refreshToken },
    });
}

async function rotated(res: APIResponse): Promise<Tokens> {
    expect(res.status(), "refresh status").toBe(200);
    const body = (await res.json()) as { access_token?: unknown; refresh_token?: unknown };
    expect(typeof body.access_token === "string" && body.access_token.length > 0).toBe(true);
    expect(typeof body.refresh_token === "string" && body.refresh_token.length > 0).toBe(true);
    return { access: body.access_token as string, refresh: body.refresh_token as string };
}

/** go-api's refusal wire: {"detail": {"message": text}} (compat.go refuseCompat, texts at compat.go:185-186). */
async function refusalMessage(res: APIResponse): Promise<string | undefined> {
    const body = (await res.json()) as { detail?: { message?: string } };
    return body.detail?.message;
}

/**
 * The access token in use: GET /api/v1/auth/me (ops internal/api/session/session.go:148, policy.Authenticated) with it as the
 * Bearer must answer 200 for the same user. A token go-api does not accept (key, kid, iss, aud, JWKS fault) fails here.
 */
async function expectAccepted(
    request: APIRequestContext,
    access: string,
    email: string,
    what: string,
) {
    const res = await request.get(`${liveBackendUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${access}` },
    });
    expect(res.status(), `${what}: GET /api/v1/auth/me with it as the Bearer`).toBe(200);
    const body = (await res.json()) as { email?: string };
    expect(body.email === email, `${what}: /api/v1/auth/me names the signed-in user`).toBe(true);
}

/** The issuer every access token must carry. Unset is a failure, never a skip: an unchecked iss proves nothing. */
function expectedIssuer(): string {
    const issuer = process.env.LIVE_E2E_AUTH_ISSUER ?? "";
    expect(issuer, "LIVE_E2E_AUTH_ISSUER names the auth-service issuer").not.toBe("");
    return issuer;
}

function decodeJwtPart(part: string): Record<string, unknown> {
    return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

test.describe("session lifecycle", () => {
    test("login mints an EdDSA access token from the auth-service issuer", async ({ request }) => {
        const issuer = expectedIssuer();
        const { access, refresh: refreshToken } = await login(request);

        const parts = access.split(".");
        expect(parts.length, "access token is a compact JWT").toBe(3);
        const header = decodeJwtPart(parts[0]);
        const claims = decodeJwtPart(parts[1]);

        // The auth-service issuer signs EdDSA only and names the signing key (internal/token/signer.go:107).
        expect(header.alg).toBe("EdDSA");
        expect(typeof header.kid === "string" && header.kid.length > 0).toBe(true);

        expect(typeof claims.iss === "string" && claims.iss.length > 0).toBe(true);
        expect(typeof claims.sub === "string" && claims.sub.length > 0).toBe(true);
        expect(typeof claims.jti === "string" && claims.jti.length > 0).toBe(true);
        expect(typeof claims.exp === "number" && claims.exp > Date.now() / 1000).toBe(true);
        expect(claims.iss === issuer, "the access token's iss is the auth-service issuer").toBe(
            true,
        );
        await expectAccepted(
            request,
            access,
            await sessionUserEmail(request),
            "the minted access token",
        );

        // The refresh credential is opaque (no dots, so not a JWT: compat.go isJWT) and is not the access token.
        expect(refreshToken.includes(".")).toBe(false);
        expect(refreshToken !== access).toBe(true);
    });

    test("refresh rotates the session and the used refresh credential is refused", async ({
        request,
    }) => {
        const first = await login(request);
        const email = await sessionUserEmail(request);

        // First rotation: a new access token and a new credential, and go-api accepts the new access token.
        const second = await rotated(await refresh(request, first.refresh));
        expect(second.access !== first.access).toBe(true);
        expect(second.refresh !== first.refresh).toBe(true);
        await expectAccepted(
            request,
            second.access,
            email,
            "the access token of the first rotation",
        );

        // Presenting the used credential again inside the 30 s grace window returns the same successor and is no reuse
        // while that successor is unused (internal/auth/session/store.go:46-49, 445-448, 531-541). So the successor is
        // spent first: the second rotation consumes it, and only then is the first credential a reuse.
        const third = await rotated(await refresh(request, second.refresh));
        expect(third.refresh !== second.refresh).toBe(true);
        await expectAccepted(
            request,
            third.access,
            email,
            "the access token of the second rotation",
        );

        const replay = await refresh(request, first.refresh);
        // A consumed credential outside the grace case revokes the session and family (store.go:542-543, 615-651) and
        // answers 401 "Refresh token reuse detected" (compat.go:186, 340-349).
        expect(replay.status(), "replay of a used credential").toBe(401);
        expect(await refusalMessage(replay)).toBe("Refresh token reuse detected");

        // The newest credential died with the family: the session is revoked, so the answer is the generic 401
        // (store.go:517-518 session_revoked, compat.go:348).
        const afterReuse = await refresh(request, third.refresh);
        expect(afterReuse.status(), "refresh with the newest credential after a reuse").toBe(401);
        expect(await refusalMessage(afterReuse)).toBe("Invalid or expired refresh token");
    });

    test("sign-out ends the session", async ({ request }) => {
        const { refresh: refreshToken } = await login(request);

        // Logout takes the refresh credential in the body; no bearer is needed, auth-service revokes by credential
        // (compat.go:532-559, go-api optionalUser at internal/api/session/routes.go:268-290).
        const out = await request.post(`${liveBackendUrl}/api/v1/auth/logout`, {
            data: { refresh_token: refreshToken },
        });
        expect(out.status(), "logout status").toBe(200);
        expect(((await out.json()) as { message?: string }).message).toBe("Logout successful");

        const after = await refresh(request, refreshToken);
        expect(after.status(), "refresh after sign-out").toBe(401);
        expect(await refusalMessage(after)).toBe("Invalid or expired refresh token");
    });

    test("UI sign-out revokes the session, and a protected page needs sign-in again", async ({
        page,
        request,
    }) => {
        const email = await sessionUserEmail(request);

        await page.goto("/auth/signin");
        await submitSignIn(page, email);
        await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 60_000 });
        await expect.poll(async () => (await sessionUser(page))?.email).toBe(email);

        // The session cookies as they were before sign-out, to replay after it.
        oldCookies = (await page.context().cookies())
            .map((cookie) => `${cookie.name}=${cookie.value}`)
            .join("; ");

        // The user menu (src/components/auth/UserMenu.tsx): "Account options" opens it, "Sign out" ends the session.
        // Sign-out revokes the Ops session first (src/lib/signOutEverywhere.ts step 1); a failed revoke still signs the
        // browser out but lands on /auth/signin?signedOut=partial, so the revoke answer and the final URL are both asserted.
        // A complete sign-out leaves through NextAuth's own signOut() default (step 4), not a fixed page.
        await page.getByRole("button", { name: "Account options" }).click();
        const revoke = page.waitForResponse(
            (response) =>
                new URL(response.url()).pathname === "/api/auth/revoke-session" &&
                response.request().method() === "POST",
        );
        await page.getByRole("button", { name: "Sign out" }).click();
        expect(
            (await revoke).ok(),
            "the Ops session revoke (/api/auth/revoke-session) answered ok",
        ).toBe(true);

        await expect(page).toHaveURL((url) => url.pathname !== "/dashboard", { timeout: 60_000 });
        expect(
            new URL(page.url()).searchParams.get("signedOut"),
            "sign-out was complete (no signedOut=partial)",
        ).not.toBe("partial");
        await expect.poll(async () => Boolean(await sessionUser(page))).toBe(false);

        // CHAOS-14892: the session cookie from before a complete sign-out, replayed by a client that never signed out,
        // names no user on /api/auth/session (the revoke marked the ended session; the read serves no session).
        expect(oldCookies.length > 0, "the signed-in page held session cookies").toBe(true);
        const replay = await request.get("/api/auth/session", { headers: { cookie: oldCookies } });
        expect(replay.ok(), "the replayed session read answers").toBe(true);
        const replayed = (await replay.json()) as { user?: unknown } | null;
        expect(
            Boolean(replayed?.user),
            "the session cookie from before sign-out names no user",
        ).toBe(false);

        await page.goto("/dashboard");
        await expect(page).toHaveURL(
            (url) =>
                url.pathname === "/auth/signin" &&
                url.searchParams.get("callbackUrl") === "/dashboard",
        );
    });

    // CHAOS-14892: POST /api/auth/session (update()) is on the public proxy prefix: an old cookie with its csrf token reaches
    // it. After a complete sign-out it serves no user and clears the cookie. Reuses the sign-out cell's cookies (no login).
    test("after a complete sign-out, an update (POST /api/auth/session) with the old cookie and its csrf token names no user", async ({
        request,
    }) => {
        expect(
            oldCookies.length > 0,
            "the sign-out cell kept the cookies from before sign-out",
        ).toBe(true);
        const csrf = await request.get("/api/auth/csrf", { headers: { cookie: oldCookies } });
        expect(csrf.ok(), "the csrf read answers").toBe(true);
        const { csrfToken } = (await csrf.json()) as { csrfToken?: string };
        expect(typeof csrfToken === "string" && csrfToken.length > 0, "a csrf token").toBe(true);
        const newCsrf = csrf
            .headersArray()
            .filter((h) => h.name.toLowerCase() === "set-cookie")
            .map((h) => h.value.split(";")[0])
            .find((pair) => /^(?:__Host-)?authjs\.csrf-token=/.test(pair));
        const cookie = newCsrf
            ? [
                  ...oldCookies
                      .split("; ")
                      .filter((pair) => !/^(?:__Host-)?authjs\.csrf-token=/.test(pair)),
                  newCsrf,
              ].join("; ")
            : oldCookies;
        const update = await request.post("/api/auth/session", {
            headers: { cookie, "content-type": "application/json" },
            data: { csrfToken, data: {} },
        });
        expect(update.status(), "the update answers").toBe(200);
        const body = (await update.json()) as { user?: unknown } | null;
        expect(Boolean(body?.user), "the update with the old cookie names no user").toBe(false);
        const sessionLines = update
            .headersArray()
            .filter((h) => h.name.toLowerCase() === "set-cookie")
            .map((h) => h.value)
            .filter((line) => /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?=/.test(line));
        expect(sessionLines.length > 0, "the update writes session-token lines").toBe(true);
        expect(
            sessionLines.every((line) => /^[^=]+=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line)),
            "every session-token line is a clear",
        ).toBe(true);
    });
});

async function submitSignIn(page: Page, email: string) {
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    const callbackResponse = page.waitForResponse(
        (response) =>
            new URL(response.url()).pathname === "/api/auth/callback/credentials" &&
            response.request().method() === "POST",
    );
    await page.getByRole("button", { name: /^sign in$/i }).click();
    const response = await callbackResponse;
    if (response.status() === 429) {
        envFault("Login rate-limited (429)");
        return;
    }
    const result = (await response.json()) as { url?: string };
    const code = result.url ? new URL(result.url, page.url()).searchParams.get("code") : null;
    // Auth.js wraps backend 429s in a JSON redirect URL, often with HTTP 200.
    if (code === "rate_limited" || code === "account_locked") {
        envFault("Login rate-limited or account locked (backend 429)");
        return;
    }
    expect(response.ok(), "The credentials callback must complete successfully").toBe(true);
}

async function sessionUser(page: Page) {
    const response = await page.request.get("/api/auth/session");
    expect(response.ok()).toBe(true);
    const session = (await response.json()) as { user?: { email?: string } } | null;
    return session?.user;
}

/*
 * CHAOS-14892, forced-refresh pass only: a session cookie copied before a complete sign-out and replayed after the
 * sign-out mark is gone. The mark lives the refresh token's idle life + 60 s (7 days, CHAOS-14948), so the cell stands in
 * for its expiry: right after the sign-out it asserts the TTL of the copy's ended key is past the 7-day refresh life, and
 * right before the replay it deletes exactly that key, through the web server's own Valkey (loopback only). Its next read
 * refreshes, auth-service refuses the revoked session, and web writes a dead token
 * (the user id kept, no user, both Ops tokens gone; not a clear). No later read revives it (no tokens = no refresh or
 * validation call, so the read writes nothing), and the older cookie is refused again. Venue: auth-service
 * AUTH_ACCESS_TOKEN_LIFETIME=6m. Refresh is due at the copy's expires_at - min(5 min, half the access token's life)
 * (auth.ts tokenExpired, refreshSkew.ts): 180 s after issue for a 6 min pair. The replay comes 5 s after that, before
 * expires_at (replayTiming.ts). Elsewhere it is NOT RUN by name.
 */
const FORCED_REFRESH = process.env.LIVE_FORCED_REFRESH === "1";
// The live skip gate (ci/live-e2e-skip-gate.mjs) lists a skipped case as NOT RUN only when its own title carries
// "[behind a flag]" and its skip reason starts with "NOT RUN"; any other skip fails the pass.
const NO_VENUE =
    "NOT RUN: set LIVE_FORCED_REFRESH=1 with auth-service AUTH_ACCESS_TOKEN_LIFETIME=6m: the replayed pair must be refresh-eligible";
// The Valkey the auth journeys web server uses (playwright.live.config.ts: REDIS_URL redis://127.0.0.1:6379/1).
const WEB_VALKEY_URL = "redis://127.0.0.1:6379/1";
// The web server's cookie secret in this tier: next dev with no AUTH_SECRET falls back to the development secret
// (src/lib/auth.ts authSecret); a secret in the environment wins, as on the server.
const COOKIE_SECRET =
    process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || "dev-secret-change-in-production";
const SESSION_COOKIE = "authjs.session-token";

/**
 * The copy as the server reads it: its ended-mark key (web:session-ended: + sha256 of its access token's sid claim,
 * src/lib/sessionEnded.ts), its expires_at and its access token (the fields auth.ts tokenExpired reads).
 * The schedule keys on the cookie's expires_at, not the access token's exp * 1000: at web 47914d9a, src/lib/auth.ts:498
 * (sign-in) falls back to Date.now() + expires_in when the user has no access_exp, and :561 (onboard) always sets
 * Date.now() + expires_in, so only the cookie field is what auth.ts:600 compares.
 */
async function copyOf(
    cookies: { name: string; value: string }[],
): Promise<{ key: string; expiresAtMs: number; accessToken: string }> {
    const chunks = cookies
        .filter((c) => c.name === SESSION_COOKIE || c.name.startsWith(SESSION_COOKIE + "."))
        .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
    const sealed = chunks.map((c) => c.value).join("");
    const token = await decode({ secret: COOKIE_SECRET, salt: SESSION_COOKIE, token: sealed });
    const access = typeof token?.access_token === "string" ? token.access_token : "";
    const payload = access.split(".")[1] ?? "";
    let sid: unknown;
    try {
        sid = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sid?: unknown })
            .sid;
    } catch {
        sid = undefined;
    }
    expect(
        typeof sid === "string" && sid !== "",
        "the copy's access token carries a sid claim",
    ).toBe(true);
    const expiresAtMs = token?.expires_at;
    expect(typeof expiresAtMs === "number", "the copy carries expires_at").toBe(true);
    const key =
        "web:session-ended:" +
        createHash("sha256")
            .update(sid as string)
            .digest("hex");
    return { key, expiresAtMs: expiresAtMs as number, accessToken: access };
}

/** Runs one step on the web server's Valkey, loopback only. */
async function onWebValkey(step: (valkey: Redis) => Promise<void>): Promise<void> {
    const host = new URL(WEB_VALKEY_URL).hostname;
    expect(["127.0.0.1", "::1", "[::1]"], "the Valkey of the cell is loopback").toContain(host);
    const valkey = new Redis(WEB_VALKEY_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    try {
        await valkey.connect();
        await step(valkey);
    } finally {
        valkey.disconnect();
    }
}

/** The mark of the copy outlives the refresh token's idle life (read right after the sign-out). */
async function checkMarkTtl(key: string): Promise<void> {
    await onWebValkey(async (valkey) => {
        expect(
            await valkey.ttl(key),
            "the mark outlives the refresh token's idle life",
        ).toBeGreaterThan(REFRESH_IDLE_TTL_SECONDS);
    });
}

/** Stand-in for the mark's expiry: delete exactly that key (right before the replay). */
async function deleteMark(key: string): Promise<void> {
    await onWebValkey(async (valkey) => {
        expect(await valkey.del(key), "exactly the copy's mark is deleted").toBe(1);
    });
}
const SESSION_LINE = /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?=/;

function sessionLines(res: APIResponse): string[] {
    return res
        .headersArray()
        .filter((h) => h.name.toLowerCase() === "set-cookie")
        .map((h) => h.value)
        .filter((line) => SESSION_LINE.test(line));
}

const isClear = (line: string) => /^[^=]+=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line);

/** The cookie header a browser would send after these Set-Cookie lines: the session-token chunks replaced. */
function withSessionLines(cookie: string, lines: string[]): string {
    const kept = cookie.split("; ").filter((pair) => !SESSION_LINE.test(pair));
    return [...kept, ...lines.map((line) => line.split(";")[0])].join("; ");
}

async function signInPage(page: Page, email: string): Promise<void> {
    await page.goto("/auth/signin");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    const callback = page.waitForResponse(
        (response) =>
            new URL(response.url()).pathname === "/api/auth/callback/credentials" &&
            response.request().method() === "POST",
    );
    await page.getByRole("button", { name: /^sign in$/i }).click();
    if ((await callback).status() === 429) envFault("Login rate-limited (429)");
    await expect(page).toHaveURL(/\/dashboard(?:\?|$)/, { timeout: 60_000 });
}

async function signOut(page: Page): Promise<void> {
    await page.getByRole("button", { name: "Account options" }).click();
    const revoke = page.waitForResponse(
        (response) =>
            new URL(response.url()).pathname === "/api/auth/revoke-session" &&
            response.request().method() === "POST",
    );
    await page.getByRole("button", { name: "Sign out" }).click();
    expect((await revoke).ok(), "the Ops session revoke answered ok").toBe(true);
    await expect(page).toHaveURL((url) => url.pathname !== "/dashboard", { timeout: 60_000 });
    expect(new URL(page.url()).searchParams.get("signedOut"), "sign-out was complete").not.toBe(
        "partial",
    );
}

test.describe("a cookie replayed after the sign-out mark ends as a dead token (CHAOS-14892) @forced-refresh", () => {
    test.skip(!FORCED_REFRESH, NO_VENUE);

    test("a replayed cookie after the sign-out mark ends as a dead token that no later read revives; the older cookie is refused again [behind a flag]", async ({
        page,
        request,
    }) => {
        test.setTimeout(REPLAY_CELL_TIMEOUT_MS);
        const startedAt = Date.now();
        const email = testEmail("signout-replay");
        await registerUser(request, email, password);
        expect(verifyUserViaStack(email), "verifying the test user").toBe(true);

        await signInPage(page, email);
        const signedInAt = Date.now();
        const copied = await page.context().cookies();
        const old = copied.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
        const copy = await copyOf(copied);
        expect(old.length > 0, "the signed-in page held session cookies").toBe(true);
        await signOut(page);
        const signedOutAt = Date.now();

        await page.waitForTimeout(Math.max(0, markTtlCheckAtMs(signedOutAt) - Date.now()));
        await checkMarkTtl(copy.key);
        const plan = replayPlan({
            signedInAtMs: signedInAt,
            signedOutAtMs: signedOutAt,
            expiresAtMs: copy.expiresAtMs,
            accessToken: copy.accessToken,
            budgetMs: REPLAY_CELL_TIMEOUT_MS - (signedInAt - startedAt),
        });
        expect(plan.problem, "the replay schedule").toBeUndefined();
        await page.waitForTimeout(Math.max(0, plan.replayAtMs - Date.now()));
        await deleteMark(copy.key);
        expect(
            Date.now() < copy.expiresAtMs,
            "the replay comes before the access token expires",
        ).toBe(true);

        // Read 1, the old cookie: it refreshes (refresh is due for the pair), auth-service refuses the revoked session.
        const first = await request.get("/api/auth/session", { headers: { cookie: old } });
        expect(first.ok(), "read 1 answers").toBe(true);
        const firstBody = (await first.json()) as { user?: unknown; error?: string } | null;
        expect(Boolean(firstBody?.user), "read 1 (old cookie) names no user").toBe(false);
        expect(firstBody?.error, "read 1 keeps the refusal for the sign-in redirect").toBe(
            "refresh_failed",
        );
        const deadLines = sessionLines(first);
        expect(deadLines.length > 0, "read 1 writes the session cookie").toBe(true);
        expect(deadLines.some(isClear), "read 1 writes a dead token, NOT a clear").toBe(false);

        // Read 2, the dead token: no tokens = no refresh or validation call, so nothing changes and nothing is written.
        const dead = withSessionLines(old, deadLines);
        const second = await request.get("/api/auth/session", { headers: { cookie: dead } });
        expect(second.ok(), "read 2 answers").toBe(true);
        const secondBody = (await second.json()) as { user?: unknown } | null;
        expect(Boolean(secondBody?.user), "read 2 (dead token) names no user").toBe(false);
        expect(
            sessionLines(second),
            "read 2 writes no session cookie (no backend call revived it)",
        ).toEqual([]);

        // Read 3, the older cookie again: refused again.
        const third = await request.get("/api/auth/session", { headers: { cookie: old } });
        expect(third.ok(), "read 3 answers").toBe(true);
        const thirdBody = (await third.json()) as { user?: unknown } | null;
        expect(Boolean(thirdBody?.user), "read 3 (the older cookie again) names no user").toBe(
            false,
        );
    });
});
