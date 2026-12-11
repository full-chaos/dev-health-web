import { NextRequest, NextResponse } from "next/server";
import { getClientIpFromEnv } from "@/lib/client-ip";
import { getServerEnv } from "@/lib/config";
import { getBackendUrl } from "@/lib/origin";
import { acrIssuerOriginForCsp } from "@/lib/ask-dev/acr-browser-config";
import { auth } from "@/lib/auth";
import { prerenderedScriptSources } from "@/lib/csp/prerenderedScriptHashes";
import { logger } from "@/lib/logger";
import { safeReturnTo } from "@/lib/onboarding/returnTo";
import { isInviteAcceptTarget, safePostLoginRedirect } from "@/lib/post-login-redirect";
import { isSsoCallbackPath, routedPathname, shouldProxyToOps } from "@/lib/proxyRouting";
import { checkRateLimit, type RateLimitOptions } from "@/lib/rate-limit";
import { isServerDeadlineError, withDeadline } from "@/lib/serverDeadline";
import { routePatternForPathname } from "@/lib/telemetry/routePatterns";

const log = logger.child({ module: "proxy" });

if (process.env.DEV_HEALTH_TEST_MODE === "true" && process.env.NODE_ENV === "production") {
    throw new Error("DEV_HEALTH_TEST_MODE must not be enabled in production");
}

const MUTATING_METHODS = ["POST", "PUT", "PATCH", "DELETE"];

const ROUTE_LIMITS: Array<{
    match: (method: string, pathname: string) => boolean;
    opts: RateLimitOptions;
}> = [
    {
        match: (method, pathname) => method === "POST" && pathname.startsWith("/api/v1/auth/login"),
        opts: { failClosed: true, namespace: "auth-login", windowMs: 15 * 60_000, maxRequests: 10 },
    },
    {
        match: (method, pathname) =>
            method === "POST" &&
            (pathname.startsWith("/api/v1/auth/forgot-password") ||
                pathname.startsWith("/api/v1/auth/password-reset")),
        opts: {
            failClosed: true,
            namespace: "auth-pwreset",
            windowMs: 60 * 60_000,
            maxRequests: 3,
        },
    },
    {
        match: (method, pathname) =>
            method === "POST" && pathname.startsWith("/api/v1/auth/register"),
        opts: {
            failClosed: true,
            namespace: "auth-register",
            windowMs: 60 * 60_000,
            maxRequests: 5,
        },
    },
    {
        // CHAOS-13035: the IdP lands here (OIDC redirect, SAML form POST), once per sign-in. 60 per
        // 15 minutes per client key is 4 a minute: far above one sign-in, and it holds a shared
        // corporate egress address, which the 20 of auth-other would not. Not unlimited: a guesser
        // is still cut off, and the backend flow state is single use.
        match: (method, pathname) => isSsoCallbackPath(method, pathname),
        opts: {
            failClosed: true,
            namespace: "auth-sso-callback",
            windowMs: 15 * 60_000,
            maxRequests: 60,
        },
    },
    {
        match: (method, pathname) =>
            MUTATING_METHODS.includes(method) && pathname.startsWith("/api/v1/auth/"),
        opts: { failClosed: true, namespace: "auth-other", windowMs: 15 * 60_000, maxRequests: 20 },
    },
    {
        match: (method, pathname) =>
            method === "POST" && pathname.startsWith("/api/v1/admin/credentials/test-connection"),
        opts: {
            failClosed: true,
            namespace: "admin-cred-test",
            windowMs: 60 * 60_000,
            maxRequests: 10,
        },
    },
    {
        // Token issuance abuse guard (CHAOS-2714 D2/D9). Console-push has no
        // ROUTE_LIMITS entry — the console-push proxy was cut from v1 (Screen
        // 5 is validate-only; the write path stays exclusively token-authed).
        match: (method, pathname) => method === "POST" && isCustomerPushTokenIssuancePath(pathname),
        opts: {
            failClosed: true,
            namespace: "admin-customer-push-token-issue",
            windowMs: 60 * 60_000,
            maxRequests: 20,
        },
    },
];

const EXACT_PUBLIC_PATHS = [
    "/pricing",
    "/privacy",
    "/terms",
    "/auth/signin",
    "/auth/signup",
    "/auth/verify",
    "/auth/error",
    "/auth/forgot-password",
    "/auth/reset-password",
    "/health",
    "/favicon.ico",
    "/apple-icon.png",
    "/opengraph-image.png",
    "/runtime-config.js",
    "/theme-init.js",
    "/robots.txt",
    "/sitemap.xml",
    // CHAOS-12302: ACR fetches web's OAuth client metadata document with no credential.
    "/oauth/acr-client.json",
    // CHAOS-12303, CHAOS-12474: the ACR browser client's registered redirect. No browser lands here
    // and no page serves it now, so it answers 404. A URL that reached it anyway (an old tab) may
    // hold a code and a state: no sign-in redirect may copy them into a callbackUrl.
    "/ask-dev/oauth/callback",
    // CHAOS-14917: the invite email's link. The page shows its own sign-in card, and a public path
    // skips the org check, so an invitee with no org reaches it.
    "/accept-invite",
];

// "/auth/sso/": the admin-shared SSO start links (CHAOS-13035) are opened signed out.
const PREFIX_PUBLIC_PATHS = ["/api/auth", "/api/v1/auth", "/auth/sso/", "/_next", "/marketing"];

export function isPublicPath(pathname: string): boolean {
    if (pathname === "/") return true;
    if (EXACT_PUBLIC_PATHS.includes(pathname)) return true;
    return PREFIX_PUBLIC_PATHS.some((prefix) => pathname.startsWith(prefix));
}

/**
 * CHAOS-6262: every web caller of the Ask Dev product was deleted from this
 * repo. `/api/v1/dev/*` was this repo's own BFF proxy (also deleted); the
 * other two families are ops-owned REST routes that remain live on ops until
 * its own deletion PR lands. Blocking all three here, unconditionally,
 * before any auth check or backend rewrite, means no request ever reaches
 * ops through this host regardless of which side has deleted its half yet --
 * this stays in place even after ops's routes are gone for real, as
 * harmless defense in depth.
 */
/** The ACR browser client's exact redirect URI path (CHAOS-12303); no page serves it. */
const ACR_CALLBACK_PATH = "/ask-dev/oauth/callback";

const DELETED_ASK_DEV_PATH_FAMILIES = [
    "/api/v1/dev",
    "/api/v1/admin/ask-dev",
    "/api/v1/admin/platform/ask-dev",
] as const;

export function isDeletedAskDevPath(rawPathname: string): boolean {
    const pathname = routedPathname(rawPathname);
    return DELETED_ASK_DEV_PATH_FAMILIES.some(
        (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
}

/**
 * CHAOS-14917: go-api's invite accept route. The web host serves no way to it: the invite is accepted
 * only through the acceptInvite server action (Origin-checked, impersonation refused, sealed answer).
 * Without this, a cross-site form could make a cookie-authed browser accept an invite through the
 * generic /api/v1/auth rewrite.
 */
const ACCEPT_INVITE_API = "/api/v1/auth/accept-invite";

/**
 * Every spelling that could route to the accept route: percent escapes decoded until stable, case
 * folded, repeated and trailing slashes dropped, dot segments resolved, and any sub-path.
 */
export function isDirectAcceptInvitePath(rawPathname: string): boolean {
    let path = rawPathname;
    for (let i = 0; i < 3; i += 1) {
        const decoded = routedPathname(path);
        if (decoded === path) break;
        path = decoded;
    }
    path = path.toLowerCase().replace(/\/{2,}/g, "/");
    try {
        path = new URL(path, "http://proxy.invalid").pathname;
    } catch {
        return true;
    }
    path = path.replace(/\/+$/, "");
    return path === ACCEPT_INVITE_API || path.startsWith(`${ACCEPT_INVITE_API}/`);
}

/** A sign-in or sign-up URL whose callback is the invite link: the URL carries the invite token. */
function carriesInviteCallback(request: NextRequest): boolean {
    const { pathname, searchParams } = request.nextUrl;
    if (pathname !== "/auth/signin" && pathname !== "/auth/signup") return false;
    return isInviteAcceptTarget(safePostLoginRedirect(searchParams.get("callbackUrl")));
}

/**
 * Ensure callback URLs are local-only to prevent open redirects.
 *
 * Delegates to `safeReturnTo` (the hardened check already used one hop
 * downstream by `post-login-redirect.ts` for the identical threat model)
 * instead of a weaker ad hoc `startsWith("/")` test -- that ad hoc form let a
 * backslash or control character ride through this, the ONE place that
 * builds the callbackUrl from a raw, attacker-influenceable request path +
 * query (CHAOS-6317).
 */
export function sanitizeCallbackUrl(url: string): string {
    return safeReturnTo(url) ?? "/dashboard";
}

/**
 * Generate a cryptographically random nonce for Content-Security-Policy.
 * Returns a base64url-encoded 16-byte random value.
 */
function generateNonce(): string {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
}

/**
 * Whether script-src may carry 'unsafe-eval'.
 *
 * An allow-list, so every other case fails closed: an unset NODE_ENV,
 * "production" and any other value get no eval.
 *
 * - NODE_ENV "development": the development server. React's development build
 *   calls eval() to rebuild server call stacks, and with Next.js 16.3 it makes
 *   that call on every page, so a development page without 'unsafe-eval'
 *   reports one blocked eval per server stack frame (CHAOS-8445).
 * - NODE_ENV "test" with browser test mode: the e2e suites start `next dev`
 *   with NODE_ENV=test (ci/run_tests.sh), which also serves React's
 *   development build.
 *
 * React never calls eval() in its production build.
 */
function allowsScriptEval(): boolean {
    const mode = process.env.NODE_ENV;
    if (mode === "development") return true;
    return mode === "test" && process.env.DEV_HEALTH_TEST_MODE === "true";
}

/**
 * Build the Content-Security-Policy header value for a response to this path.
 *
 * unsafe-eval is excluded in production — the Next.js App Router does not
 * require it there (see allowsScriptEval for the development exception). The
 * nonce covers the inline scripts of every page rendered per request, so
 * unsafe-inline is also removed from script-src. A page `next build`
 * prerendered is fixed HTML that cannot carry the nonce: its inline scripts are
 * allowed by their sha256, read from the served build output (CHAOS-12365).
 */
function buildCspHeader(nonce: string, pathname: string): string {
    // CHAOS-12302: the browser calls ACR directly (Ask Dev direct browser design §5), so
    // connect-src gains exactly ACR's issuer origin when ACR_OAUTH_ISSUER is set, and nothing
    // otherwise. Only a value that is exactly an https (or loopback http) origin is added.
    const acrOrigin = acrIssuerOriginForCsp(process.env.ACR_OAUTH_ISSUER);
    const hashes = prerenderedScriptSources(pathname);
    return [
        "default-src 'self'",
        `script-src 'self' 'nonce-${nonce}'${allowsScriptEval() ? " 'unsafe-eval'" : ""}${hashes.length > 0 ? ` ${hashes.join(" ")}` : ""}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "font-src 'self' data:",
        `connect-src 'self' https://*.vercel.app https://*.sentry.io https://bugs.fullchaos.dev http://localhost:8800${acrOrigin === undefined ? "" : ` ${acrOrigin}`}`,
        "frame-ancestors 'none'",
    ].join("; ");
}

/** POST .../sources/:id/tokens (create) or POST .../tokens/:id/rotate. */
function isCustomerPushTokenIssuancePath(pathname: string): boolean {
    return (
        pathname.startsWith("/api/v1/admin/customer-push/") &&
        (/\/sources\/[^/]+\/tokens$/.test(pathname) || /\/tokens\/[^/]+\/rotate$/.test(pathname))
    );
}

function pathBucket(pathname: string): string {
    if (pathname.startsWith("/api/v1/auth/login")) return "auth-login";
    if (
        pathname.startsWith("/api/v1/auth/forgot-password") ||
        pathname.startsWith("/api/v1/auth/password-reset")
    )
        return "auth-pwreset";
    if (pathname.startsWith("/api/v1/auth/register")) return "auth-register";
    if (isSsoCallbackPath("GET", pathname) || isSsoCallbackPath("POST", pathname))
        return "auth-sso-callback";
    if (pathname.startsWith("/api/v1/auth/")) return "auth-other";
    if (pathname.startsWith("/api/v1/admin/credentials/test-connection"))
        return "admin-credentials-test-connection";
    // Bucket by route shape, not the dynamic source/token id in the path —
    // otherwise rotating across ids would reset the counter per id.
    if (isCustomerPushTokenIssuancePath(pathname)) return "admin-customer-push-token-issue";
    return pathname;
}

function shouldBypassProxyRateLimit(): boolean {
    return process.env.DEV_HEALTH_TEST_MODE === "true" && process.env.NODE_ENV !== "production";
}

async function enforceProxyRateLimit(
    request: NextRequest,
    sessionUserId: string | undefined,
): Promise<NextResponse | null> {
    if (shouldBypassProxyRateLimit()) return null;

    const { method } = request;
    const { pathname } = request.nextUrl;
    const routeLimit = ROUTE_LIMITS.find(({ match }) => match(method, pathname));
    if (!routeLimit) return null;

    const env = getServerEnv();
    const clientIp = getClientIpFromEnv(request, env);
    const bucket = pathBucket(pathname);
    const isUserKeyed =
        pathname.startsWith("/api/v1/admin/credentials/test-connection") ||
        isCustomerPushTokenIssuancePath(pathname);
    const identity = isUserKeyed ? `user:${sessionUserId ?? `ip:${clientIp}`}` : `ip:${clientIp}`;
    const key = `proxy:${method}:${bucket}:${identity}`;
    const result = await checkRateLimit(key, routeLimit.opts);

    if (!result.limited) return null;

    const response = NextResponse.json(
        { detail: "Rate limit exceeded", retry_after: result.retryAfter },
        { status: 429 },
    );
    response.headers.set("Retry-After", String(result.retryAfter));
    return response;
}

export async function proxy(request: NextRequest) {
    const start = Date.now();
    const { method } = request;
    const { pathname } = request.nextUrl;

    const sessionWrite: SessionWrite = {};
    const response = await handleRequest(request, sessionWrite);
    // A refresh the proxy's session read did is persisted on every answer (CHAOS-14039).
    for (const line of sessionWrite.setCookies ?? []) response.headers.append("set-cookie", line);

    // The OAuth consent handle lives in this URL — never let it leak via a
    // Referer header on an outbound navigation (belt-and-suspenders with the
    // page's own `no-referrer` metadata).
    // CHAOS-12303: the ACR browser client's callback URL carries the authorization code and state.
    // CHAOS-14917: the invite link carries the invite token, and so does an auth page whose callback
    // is the invite link.
    if (
        pathname.startsWith("/acr/authorize") ||
        pathname === "/oauth/consent" ||
        pathname === ACR_CALLBACK_PATH ||
        pathname === "/accept-invite" ||
        carriesInviteCallback(request)
    ) {
        response.headers.set("Referrer-Policy", "no-referrer");
    }

    log.info(
        {
            method,
            route: routePatternForPathname(pathname),
            status: response.status,
            duration_ms: Date.now() - start,
        },
        "request",
    );

    return response;
}

/**
 * `auth()` runs on every request, before any render, so its wait is bounded (CHAOS-9114). On the
 * deadline the user is NOT logged out and NOT sent to sign in: the answer is a 503 with
 * `Retry-After: 2` and a short plain body, for a document, an RSC / prefetch and an action request alike.
 */
type ProxySession = Awaited<ReturnType<typeof auth>>;

/**
 * What the proxy's session read changed (CHAOS-14039): Auth.js's Set-Cookie lines for the browser,
 * and the request `cookie` header the downstream render reads (the session-token chunks replaced),
 * so it does not refresh the same token again. Empty when the read changed nothing.
 */
type SessionWrite = { setCookies?: string[]; cookieHeader?: string };

async function boundedProxyAuth(
    request: NextRequest,
    sessionWrite: SessionWrite,
): Promise<{ session: ProxySession } | null> {
    try {
        return {
            session: await withDeadline(
                auth({
                    refusal: "refresh_rate_limited",
                    request,
                    onSessionCookies: (setCookies) => {
                        sessionWrite.setCookies = setCookies;
                        sessionWrite.cookieHeader = withSessionCookies(
                            request.headers.get("cookie"),
                            setCookies,
                        );
                    },
                }),
                {
                    kind: "auth",
                    op: "proxy auth",
                },
            ),
        };
    } catch (error) {
        if (isServerDeadlineError(error)) return null;
        throw error;
    }
}

// A page navigation whose session refresh was rate limited: the session is kept (the refresh token is
// unspent), and the sign-in page says why there is no access. A navigation is what the browser marks
// Sec-Fetch-Mode: navigate; a fetch, or a client that sends no fetch metadata, keeps the plain redirect.
function rateLimitedNavigation(request: NextRequest, session: ProxySession): boolean {
    return (
        (request.method === "GET" || request.method === "HEAD") &&
        request.headers.get("sec-fetch-mode") === "navigate" &&
        session?.error === "refresh_rate_limited" &&
        !session.access_token
    );
}

function signInRedirect(request: NextRequest, csp: string, rateLimited: boolean): NextResponse {
    const signInUrl = new URL("/auth/signin", request.url);
    if (rateLimited) signInUrl.searchParams.set("error", "refresh_rate_limited");
    signInUrl.searchParams.set(
        "callbackUrl",
        sanitizeCallbackUrl(`${request.nextUrl.pathname}${request.nextUrl.search}`),
    );
    const redirect = NextResponse.redirect(signInUrl, 303);
    redirect.headers.set("Content-Security-Policy", csp);
    // Next's own page-render pipeline auto-sets no-store on a dynamic
    // page's 200 response; a middleware-issued redirect gets nothing
    // by default. Belt-and-suspenders against any intermediary that
    // caches redirects more aggressively than RFC 7231's default.
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
}

const SESSION_COOKIE = /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/;

/**
 * The request cookie header with every session-token cookie (and chunk) replaced by the ones the
 * Set-Cookie lines keep; a line that expires its cookie (Max-Age=0, or an empty value) only removes
 * it. Every other cookie is kept as it was, in its order.
 */
export function withSessionCookies(cookieHeader: string | null, setCookies: string[]): string {
    const pairs = (cookieHeader ?? "")
        .split(";")
        .map((pair) => pair.trim())
        .filter((pair) => pair !== "");
    const written: string[] = [];
    let touched = false;
    for (const line of setCookies) {
        const [pair, ...attributes] = line.split(";");
        const eq = pair.indexOf("=");
        if (eq <= 0) continue;
        const name = pair.slice(0, eq).trim();
        const value = pair.slice(eq + 1).trim();
        if (!SESSION_COOKIE.test(name)) continue;
        touched = true;
        const expired = attributes.some((a) => /^\s*max-age\s*=\s*0\s*$/i.test(a));
        if (!expired && value !== "") written.push(`${name}=${value}`);
    }
    if (!touched) return pairs.join("; ");
    return [
        ...pairs.filter((pair) => !SESSION_COOKIE.test(pair.split("=", 1)[0])),
        ...written,
    ].join("; ");
}

function authUnavailable(nonce: string, csp: string): NextResponse {
    const response = new NextResponse("Service temporarily unavailable. Try again.", {
        status: 503,
        headers: {
            "Retry-After": "2",
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "private, no-store",
        },
    });
    response.headers.set("x-nonce", nonce);
    response.headers.set("Content-Security-Policy", csp);
    return response;
}

async function handleRequest(request: NextRequest, sessionWrite: SessionWrite) {
    const { pathname } = request.nextUrl;

    // Generate a per-request nonce and attach it so the layout can read it.
    const nonce = generateNonce();
    const csp = buildCspHeader(nonce, pathname);

    if (isDeletedAskDevPath(pathname) || isDirectAcceptInvitePath(pathname)) {
        const response = new NextResponse(null, { status: 404 });
        response.headers.set("x-nonce", nonce);
        response.headers.set("Content-Security-Policy", csp);
        return response;
    }

    if (pathname === "/") {
        const bounded = await boundedProxyAuth(request, sessionWrite);
        if (!bounded) return authUnavailable(nonce, csp);
        const session = bounded.session;
        if (rateLimitedNavigation(request, session)) return signInRedirect(request, csp, true);
        if (session && session.access_token) {
            // Superadmins without an org belong in the admin panel, not the dashboard
            const target =
                !session.user?.org_id && session.user?.is_superuser ? "/superadmin" : "/dashboard";
            const redirect = NextResponse.redirect(new URL(target, request.url), 303);
            redirect.headers.set("x-nonce", nonce);
            redirect.headers.set("Content-Security-Policy", csp);
            return redirect;
        }
        const rootHeaders = new Headers(request.headers);
        rootHeaders.set("x-nonce", nonce);
        if (sessionWrite.cookieHeader !== undefined)
            rootHeaders.set("cookie", sessionWrite.cookieHeader);
        const response = NextResponse.next({ request: { headers: rootHeaders } });
        response.headers.set("x-nonce", nonce);
        response.headers.set("Content-Security-Policy", csp);
        return response;
    }

    let accessToken: string | undefined;
    let orgId: string | undefined;
    let sessionUserId: string | undefined;
    let isSuperuser = false;

    if (!isPublicPath(pathname)) {
        const bounded = await boundedProxyAuth(request, sessionWrite);
        if (!bounded) return authUnavailable(nonce, csp);
        const session = bounded.session;
        // An impersonation whose stop is not yet recorded serves no bearer: say so instead of
        // sending the user to sign in. The next request here retries the stop.
        if (session?.error === "impersonation_ending") {
            const ending = NextResponse.redirect(
                new URL("/auth/error?error=impersonation_ending", request.url),
                303,
            );
            ending.headers.set("Content-Security-Policy", csp);
            ending.headers.set("Cache-Control", "private, no-store");
            return ending;
        }
        if (!session || !session.access_token) {
            return signInRedirect(request, csp, rateLimitedNavigation(request, session));
        }
        accessToken = session.access_token;
        sessionUserId = session.user?.id;
        orgId = session.user?.org_id;
        isSuperuser = session.user?.is_superuser ?? false;
    }

    // Org-scoped route guard: routes outside /superadmin and /demo require an org.
    // Superadmins without an org are sent to the admin panel; regular users to onboarding.
    const ORG_EXEMPT_PATHS = ["/superadmin", "/demo", "/auth/onboard", "/settings"];
    const needsOrg =
        !isPublicPath(pathname) && !ORG_EXEMPT_PATHS.some((p) => pathname.startsWith(p));

    if (needsOrg && !orgId) {
        const target = isSuperuser ? "/superadmin" : "/auth/onboard";
        const redirect = NextResponse.redirect(new URL(target, request.url), 303);
        redirect.headers.set("Content-Security-Policy", csp);
        return redirect;
    }

    const rateLimitResponse = await enforceProxyRateLimit(request, sessionUserId);
    if (rateLimitResponse) {
        rateLimitResponse.headers.set("Content-Security-Policy", csp);
        return rateLimitResponse;
    }

    const shouldProxy = shouldProxyToOps(pathname);

    if (!shouldProxy) {
        const nextHeaders = new Headers({
            ...Object.fromEntries(request.headers),
            "x-nonce": nonce,
            "x-dev-health-path": pathname + request.nextUrl.search,
        });
        if (sessionWrite.cookieHeader !== undefined)
            nextHeaders.set("cookie", sessionWrite.cookieHeader);
        const response = NextResponse.next({ request: { headers: nextHeaders } });
        response.headers.set("x-nonce", nonce);
        response.headers.set("Content-Security-Policy", csp);
        return response;
    }

    const backendUrl = getBackendUrl();
    const targetUrl = new URL(pathname + request.nextUrl.search, backendUrl);

    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-nonce", nonce);
    if (sessionWrite.cookieHeader !== undefined)
        requestHeaders.set("cookie", sessionWrite.cookieHeader);
    if (accessToken) {
        requestHeaders.set("Authorization", `Bearer ${accessToken}`);
        if (orgId) {
            requestHeaders.set("X-Org-Id", orgId);
        }
    }

    const response = NextResponse.rewrite(targetUrl, {
        request: { headers: requestHeaders },
    });
    response.headers.set("x-nonce", nonce);
    response.headers.set("Content-Security-Policy", csp);
    return response;
}

export const config = {
    matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
