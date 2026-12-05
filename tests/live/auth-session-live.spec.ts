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
 * per API test, one UI login) with one shared user. No token, credential or password is logged or put in an assertion
 * message: compare with booleans, never with expect(token).toBe(...), whose failure output prints the values.
 */
import {
    expect,
    test,
    type APIRequestContext,
    type APIResponse,
    type Page,
} from "@playwright/test";
import { envFault, liveBackendUrl, registerUser, testEmail, verifyUserViaStack } from "./helpers";

// Fixed budget of four logins; a retry must not spend more.
test.describe.configure({ mode: "serial", retries: 0 });
test.setTimeout(120_000);

const password = "TestPass123!TestPass123!";

type Tokens = { readonly access: string; readonly refresh: string };

let userEmail: string | undefined;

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
        const oldCookies = (await page.context().cookies())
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
