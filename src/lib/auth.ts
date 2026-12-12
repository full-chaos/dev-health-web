import "server-only";
import NextAuth, { CredentialsSignin } from "next-auth";
import { decode, encode, getToken, type JWT } from "next-auth/jwt";
import CredentialsProvider from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import GitLab from "next-auth/providers/gitlab";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { schedulePlatformShadow } from "@/lib/auth/platform/shadow";
import { getBackendUrl } from "@/lib/origin";
import { noteCallbackRefusal } from "@/lib/authCallbackRefusal";
import { logger } from "@/lib/logger";
import { getClientIpFromEnv } from "@/lib/client-ip";
import { getServerEnv } from "@/lib/config";
import { configuredSocialProviders, type ConfiguredSocialProvider } from "@/lib/socialProviders";
import { resolveActiveOrgId } from "@/lib/impersonation";
import {
    forgetRefreshBackoff,
    heldRefreshBackoff,
    keepRefreshBackoff,
    type RefreshBackoff,
} from "@/lib/authRefreshBackoffMemo";
import {
    applyBackendValidationMemo,
    refuseSession,
    VALIDATION_INTERVAL_MS,
} from "@/lib/authValidationMemo";
import {
    forgetImpersonationStatus,
    IMPERSONATION_STATUS_FORBIDDEN,
    IMPERSONATION_STATUS_REFUSED,
    readImpersonationStatus,
} from "@/lib/impersonationStatusMemo";
import {
    admitPairWrite,
    clearHandoffUnconfirmed,
    confirmStartHandoff,
    clearImpersonationToken,
    delegatedBearerServable,
    delegatedExpired,
    delegatedToken,
    endDelegationNotServable,
    endDelegationWithoutAdmin,
    endImpersonationByHandoff,
    endImpersonationForRefusedSession,
    endImpersonationForSignOut,
    endImpersonationForStatusForbidden,
    isImpersonatingToken,
    resolveImpersonationStep,
    setImpersonationToken,
    TERMINAL_SESSION_ERRORS,
    type ImpersonationPair,
} from "@/lib/impersonationToken";
import { deadlineFetch } from "@/lib/serverDeadline";
import { isSessionEnded } from "@/lib/sessionEnded";
import { isSessionRefused, markSessionRefused } from "@/lib/sessionRefused";
import {
    isHandoffSuperseded,
    isSessionReplaced,
    newSessionStamp,
    sessionIdOf,
    type HandoffGeneration,
} from "@/lib/sessionSupersede";
import {
    heldCopies,
    holdSessionWrite,
    keepHeldCopies,
    markSessionChanged,
    recheckBeforeWrite,
    runSessionRead,
    sessionChangedInThisRead,
} from "@/lib/sessionWriteScope";
import type { HeldCopies } from "@/lib/sessionWriteScope";
import { logSessionBranch, thrownErrorName } from "@/lib/authSessionLog";
import {
    passwordLogin,
    readExchangeAnswer,
    refreshSession,
    type RefreshResult,
    wireConfigFromEnv,
    wireConfigUsable,
} from "@/lib/authServiceWire";
import { ssoEnabled, type SsoSession } from "@/lib/authSso";
import { refreshSkewMs } from "@/lib/refreshSkew";
import {
    classifySocialRefusal,
    refusedSocialSignInPath,
    sameOriginCallbackPath,
    SOCIAL_LOGIN_FAILED,
    type SocialRefusalCode,
} from "@/lib/authSocialRefusal";

const authLogger = logger.child({ module: "auth" });

// The target's e-mail, from the status answer of the JWT callback run that returned the token, for
// the session of that same read only: it is not kept in the session cookie (CHAOS-13105 byte
// budget). No status answer in a run: the banner shows no address.
const targetEmailOfRun = new WeakMap<object, string>();

type AcceptedSocialExchange = {
    // The backend's exchange answer (go-api SocialLoginResponse) as res.json() parsed it.
    exchange: Awaited<ReturnType<Response["json"]>>;
    read: Awaited<ReturnType<typeof readExchangeAnswer>>;
};

// The accepted social exchange of one Auth.js callback request, from signIn to jwt. With no adapter
// both callbacks get the same account object (@auth/core lib/actions/callback/handle-login.js), so
// each sign-in reads only its own answer, and an entry jwt never reads is collected with its account.
const acceptedSocialExchange = new WeakMap<object, AcceptedSocialExchange>();

// The sign-in page path of a refused social sign-in, with the sign-in's own callbackUrl when it is a
// local path of this host. Outside a request scope (or with no such cookie) the callbackUrl is left out.
async function refusedSocialSignIn(code: SocialRefusalCode): Promise<string> {
    let callbackPath: string | undefined;
    try {
        const [requestHeaders, requestCookies] = await Promise.all([headers(), cookies()]);
        const raw =
            requestCookies.get("__Secure-authjs.callback-url")?.value ??
            requestCookies.get("authjs.callback-url")?.value;
        const host = (requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "")
            .split(",")[0]
            .trim();
        callbackPath = sameOriginCallbackPath(raw, host);
    } catch {
        callbackPath = undefined;
    }
    return refusedSocialSignInPath(code, callbackPath);
}

// The social exchange of a sign-in: true with the answer handed to jwt, or the sign-in page path of
// the refusal. The backend's detail.reason maps through a closed list; its text never reaches the URL.
async function exchangeSocialSignIn(account: {
    provider: string;
    access_token?: string;
}): Promise<true | string> {
    const socialWire = wireConfigFromEnv();
    // A missing issuer is a configuration fault: no exchange is started.
    if (!wireConfigUsable(socialWire, "social_login"))
        return refusedSocialSignIn(SOCIAL_LOGIN_FAILED);
    const res = await deadlineFetch("auth")(`${getBackendUrl()}/api/v1/auth/social-login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            provider: account.provider,
            provider_access_token: account.access_token,
        }),
    });
    if (!res.ok) {
        const body: unknown = await res.json().catch((error: unknown) => {
            authLogger.warn({ err: error }, "failed to parse social login error response");
            return null;
        });
        const code = classifySocialRefusal(res.status, body);
        authLogger.warn({ status: res.status, code }, "social login refused");
        return refusedSocialSignIn(code);
    }
    const exchange = await res.json();
    const read = await readExchangeAnswer(
        {
            accessToken: typeof exchange.access_token === "string" ? exchange.access_token : "",
            sessionAccessToken: exchange.session_access_token,
        },
        socialWire,
        "social_login",
    );
    // An answer that cannot be read is no sign-in.
    if (read.kind === "refused" || read.kind === "unavailable") {
        return refusedSocialSignIn(SOCIAL_LOGIN_FAILED);
    }
    acceptedSocialExchange.set(account, { exchange, read });
    return true;
}

// No request reaches the jwt callback: read the incoming headers; outside a request scope send none.
async function refreshClientIp(): Promise<string | undefined> {
    try {
        return getClientIpFromEnv({ headers: await headers() });
    } catch {
        return undefined;
    }
}

/**
 * Custom error thrown when login fails because the user's email
 * has not been verified yet.  NextAuth surfaces the `code` property
 * in the `SignInResponse` returned by `signIn({ redirect: false })`.
 */
class EmailVerificationRequired extends CredentialsSignin {
    code = "email_verification_required";
}

class AccountLocked extends CredentialsSignin {
    code = "account_locked";
}

class RateLimited extends CredentialsSignin {
    code = "rate_limited";
}

class AuthUnavailable extends CredentialsSignin {
    code = "auth_unavailable";
}

// A social provider that can complete (client id and client secret both set), as its Auth.js provider.
function socialProvider({ key, clientId, clientSecret }: ConfiguredSocialProvider) {
    const config = { clientId, clientSecret, checks: ["pkce", "state"] as ("pkce" | "state")[] };
    switch (key) {
        case "github":
            return GitHub(config);
        case "google":
            return Google(config);
        case "gitlab":
            return GitLab(config);
    }
}

// Lazy secret: outside development and test, pass undefined so Auth.js validates
// per-request instead of the old IIFE that threw at module-load and killed all exports.
const authEnv = getServerEnv();
const authSecret =
    authEnv.AUTH_SECRET ||
    authEnv.NEXTAUTH_SECRET ||
    (authEnv.NODE_ENV === "development" || authEnv.NODE_ENV === "test"
        ? "dev-secret-change-in-production"
        : undefined);

// The service session token, its expiry and the verified actor belong to the access token they
// were read with: every place that sets, replaces or drops the access token sets or drops them.
function setServiceToken(
    token: JWT,
    value: { token?: string; exp?: number; actor?: string },
): void {
    token.session_access_token = value.token;
    token.session_expires_at = value.exp === undefined ? undefined : value.exp * 1000;
    token.act_sub = value.actor;
}

// next-auth debug metadata has no fixed shape (provider config, tokens, profile, urls). Only key names and
// number or boolean values are logged: no string and no nested value.
function debugMetadataShape(metadata: unknown): Record<string, unknown> | undefined {
    if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
        return undefined;
    }
    const shape: Record<string, unknown> = { keys: Object.keys(metadata) };
    for (const [key, value] of Object.entries(metadata)) {
        if (typeof value === "number" || typeof value === "boolean") shape[key] = value;
    }
    return shape;
}

type JwtStepArgs = { token: JWT };

/**
 * CHAOS-14884: a session read that would write (a refresh call, an ended session) and carries a session
 * id marked as replaced a moment ago (switch-org, change-password, onboard) writes no cookie: the read
 * returns the session as it came and the write is held, so a read in flight with the old cookie cannot
 * clear or roll back the new one. Only the session id the read carries is checked: the successor and
 * other sessions are never held.
 */
function holdReplacedSessionWrite<A extends JwtStepArgs, R extends JWT | null>(
    step: (args: A) => Promise<R>,
): (args: A) => Promise<R | JWT> {
    return async (args) => {
        const carried = structuredClone(args.token);
        const next = await step(args);
        // Only a session read that would write: outside a read scope (sign-in, update, auth()) this is false.
        if (!sessionChangedInThisRead()) return next;
        // CHAOS-15079: by the session generation (it survives a dropped access token), and asked again at
        // the write (runSessionRead) for a handoff that lands after this check.
        const replaced = await isSessionReplaced(carried);
        if (!replaced) {
            // Unknown (Valkey down: one warning, fail-open) is not asked again.
            if (replaced === false) {
                recheckBeforeWrite(async () => (await isSessionReplaced(carried)) === true);
            }
            return next;
        }
        holdSessionWrite();
        // A held read of a delegation keeps both copies; the session callback picks one at its serve moment (pickHeldCopy).
        if (next && isImpersonatingToken(carried)) {
            keepHeldCopies<JWT>({ carried, next });
            return next;
        }
        return carried;
    };
}

/**
 * The copy a held read of a delegation answers with, at the serve moment: its own token unless both copies pass the serve
 * gate. Never the clone's delegated bearer when its own token ended or refuses it, never a refused clone after a good refresh.
 */
function pickHeldCopy(copies: HeldCopies<JWT>, now: number): JWT {
    const servable = (t: JWT) => isImpersonatingToken(t) && delegatedBearerServable(t, now);
    return servable(copies.next) && servable(copies.carried) ? copies.carried : copies.next;
}

/**
 * CHAOS-14892: a session read (the HTTP route, the proxy read, and a server read: auth() with no request, CHAOS-14947) or
 * an update (POST /api/auth/session) of a session that was signed out a moment ago (the revoke route marked it) serves no
 * session and clears the cookie: a copy of the cookie replayed after a complete sign-out names no user. A sign-in is not
 * checked (it writes a new session); the 14884 hold (holdReplacedSessionWrite) runs inside. A server read cannot write the
 * clearing cookie; the next proxied or HTTP read does. A session the backend
 * refused is NOT cleared here: it keeps its dead token (no user, no Ops tokens, see the session callback), so
 * the org switch's confirm can still apply its handoff over it (CHAOS-14882).
 * CHAOS-14956: the same reads ask the refusal record (sessionRefused.ts) in parallel with the sign-out record. A session
 * whose sid the backend refused (a validation refusal, a status read 401 of an impersonating session) is refused here as
 * that read refused it: no tokens, user_invalid, its delegation dropped (the start handoff floor moves); then the step runs
 * on the dead token, so every dead-token rule applies and the cookie is rewritten as the dead token, never cleared. A
 * sign-out mark wins.
 */
function endSignedOutSession<A extends JwtStepArgs & { trigger?: string }, R extends JWT | null>(
    step: (args: A) => Promise<R>,
): (args: A) => Promise<R | null> {
    return async (args) => {
        const checked = args.trigger !== "signIn" && args.trigger !== "signUp";
        // No sid, no record to ask: the step runs with no added await.
        const sid = checked ? sessionIdOf(args.token) : undefined;
        if (!sid) return step(args);
        const [ended, refused] = await Promise.all([isSessionEnded(sid), isSessionRefused(sid)]);
        if (ended) {
            // The clearing Set-Cookie must reach the browser and the proxy.
            markSessionChanged();
            return null;
        }
        if (refused) {
            refuseSession(args.token);
            // The dead token keeps the refused credential's sid: the 14884 hold and its write-time recheck ask that
            // session, never an older sid the cookie kept (the access token is gone).
            args.token.sid = sid;
            endImpersonationForRefusedSession(args.token);
            // The dead token must reach the cookie (a server read only names no user).
            markSessionChanged();
        }
        return step(args);
    };
}

/** The read guards of the jwt callback: a signed-out or refused session ends first, then the 14884 hold. */
function sessionReadGuards<A extends JwtStepArgs & { trigger?: string }, R extends JWT | null>(
    step: (args: A) => Promise<R>,
): (args: A) => Promise<R | JWT | null> {
    return endSignedOutSession(holdReplacedSessionWrite(step));
}

const nextAuth = NextAuth({
    trustHost: true,
    logger: {
        error: (error: Error) => {
            noteCallbackRefusal(error);
            authLogger.error({ err: error }, "next-auth error");
        },
        warn: (code: string) => {
            authLogger.warn({ code }, "next-auth warning");
        },
        debug: (message: string, metadata?: unknown) => {
            authLogger.debug({ metadata: debugMetadataShape(metadata) }, message);
        },
    },
    providers: [
        CredentialsProvider({
            name: "Credentials",
            credentials: {
                email: { label: "Email", type: "email" },
                password: { label: "Password", type: "password" },
                org_id: { label: "Organization ID", type: "text" },
            },
            async authorize(credentials, request) {
                if (!credentials?.email || !credentials?.password) {
                    return null;
                }

                const env = getServerEnv();
                const login = await passwordLogin(
                    {
                        email: String(credentials.email),
                        password: String(credentials.password),
                        org_id:
                            typeof credentials.org_id === "string" ? credentials.org_id : undefined,
                    },
                    {
                        issuer: env.AUTH_ACCESS_TOKEN_ISSUER,
                        backendUrl: getBackendUrl(),
                        clientIp: request ? getClientIpFromEnv(request) : undefined,
                    },
                );
                switch (login.kind) {
                    case "email_verification_required":
                        throw new EmailVerificationRequired();
                    case "account_locked":
                        throw new AccountLocked();
                    case "rate_limited":
                        throw new RateLimited();
                    case "unavailable":
                        throw new AuthUnavailable();
                    case "invalid_credentials":
                        return null;
                    case "ok":
                        return {
                            id: login.user.id,
                            email: login.user.email,
                            org_id: login.user.orgId,
                            role: login.user.role,
                            is_superuser: login.user.isSuperuser,
                            needs_onboarding: login.needsOnboarding,
                            access_token: login.accessToken,
                            refresh_token: login.refreshToken,
                            expires_in: login.expiresIn,
                            access_exp: login.accessExp,
                            sid: login.sid,
                            session_access_token: login.sessionAccessToken,
                            session_exp: login.sessionExp,
                            act_sub: login.actorSub,
                        };
                }
            },
        }),
        CredentialsProvider({
            id: "sso",
            name: "SSO",
            credentials: { ticket: { label: "Ticket", type: "text" } },
            // Only a ticket this server sealed after a completed SSO call signs in: never raw tokens.
            async authorize(credentials) {
                if (!ssoEnabled()) return null;
                const session = await openSsoTicket(credentials?.ticket);
                if (!session) return null;
                return {
                    id: session.userId,
                    email: session.email,
                    org_id: session.orgId,
                    role: session.role,
                    is_superuser: false,
                    needs_onboarding: false,
                    access_token: session.accessToken,
                    refresh_token: session.refreshToken,
                    expires_in: session.expiresIn,
                    access_exp: session.accessExp,
                    sid: session.sid,
                    session_access_token: session.sessionAccessToken,
                    session_exp: session.sessionExp,
                    act_sub: session.actorSub,
                };
            },
        }),
        ...configuredSocialProviders(authEnv).map(socialProvider),
    ],
    callbacks: {
        // A social sign-in exchanges the provider token here, before any session is written: a refusal
        // goes to the sign-in page with its code and no session cookie (CHAOS-13756). Nothing it throws
        // reaches Auth.js, which would answer AccessDenied on the error page.
        async signIn({ account }) {
            if (!account || account.provider === "credentials" || !account.access_token)
                return true;
            try {
                return await exchangeSocialSignIn(account);
            } catch (error) {
                authLogger.error({ err: error }, "social login backend call failed");
                return refusedSocialSignIn(SOCIAL_LOGIN_FAILED);
            }
        },
        jwt: sessionReadGuards(async ({ token, user, account, trigger, session }) => {
            const now = Date.now();
            if (endDelegationWithoutAdmin(token, now)) markSessionChanged();
            clearHandoffUnconfirmed(token);
            const refreshState: {
                presented?: string;
                held?: { readonly kept: RefreshBackoff; readonly answer: RefreshResult };
            } = {};
            const refreshAdmin = async (): Promise<RefreshResult> => {
                // Any refresh outcome changes the session state the cookie must carry.
                markSessionChanged();
                const refreshToken = token.refresh_token as string;
                // The arms key the back-off on this credential: a pair handoff may replace token.refresh_token after
                // the step's refresh.
                refreshState.presented = refreshToken;
                // A back-off this process kept for the refresh token (a read with no response sink could
                // not write it to the cookie) is applied below with no Ops call. The step sees a transient answer.
                const kept = heldRefreshBackoff(refreshToken, now);
                if (kept) {
                    refreshState.held = { kept, answer: { kind: "transient" } };
                    return refreshState.held.answer;
                }
                const env = getServerEnv();
                const answer = await refreshSession(refreshToken, {
                    issuer: env.AUTH_ACCESS_TOKEN_ISSUER,
                    backendUrl: getBackendUrl(),
                    clientIp: await refreshClientIp(),
                });
                // The credential is spent or refused: its kept back-off goes.
                if (answer.kind === "rotated" || answer.kind === "terminal") {
                    forgetRefreshBackoff(refreshToken);
                }
                return answer;
            };
            const applyRotated = (refreshed: Extract<RefreshResult, { kind: "rotated" }>) => {
                // Single-use rotation: only the credential this answer carries is kept.
                token.access_token = refreshed.accessToken;
                token.refresh_token = refreshed.refreshToken;
                token.expires_at = refreshed.accessExp * 1000;
                token.sid = refreshed.sid;
                setServiceToken(token, {
                    token: refreshed.sessionAccessToken,
                    exp: refreshed.sessionExp,
                    actor: refreshed.actorSub,
                });
                token.last_validated = now;
                token.refresh_failures = 0;
                // A new access token starts with a clean validation count:
                // the count belongs to the token it replaces, and a stale
                // one keeps the next validation backoff at its cap.
                token.validation_failures = 0;
                token.error = undefined;
                if (refreshed.user) {
                    token.id = refreshed.user.id;
                    token.email = refreshed.user.email;
                    token.org_id = refreshed.user.orgId;
                    token.role = refreshed.user.role;
                    token.is_superuser = refreshed.user.isSuperuser;
                }
            };
            // The impersonation state step runs first and resolves before any branch below can
            // return: an expired delegated token is stopped with a live administrator bearer
            // (refreshed here when needed); a refresh outcome it got is reused, not fetched again.
            // CHAOS-14956: a sealed pair whose destination sid is refused ends the session before the step's refresh or stop
            // calls Ops: a later refresh outcome would otherwise replace the refusal. This open serves only that check; the pair
            // write below opens the handoff again after the step, as before.
            const sealed =
                trigger === "update"
                    ? await openSessionHandoff(
                          (session as { sessionHandoff?: unknown } | undefined)?.sessionHandoff,
                          token.id as string | undefined,
                      )
                    : null;
            const sealedSid =
                sealed?.kind === "onboardComplete" || sealed?.kind === "activeOrg"
                    ? sessionIdOf(sealed.pair as { access_token?: unknown })
                    : undefined;
            if (sealedSid && (await isSessionRefused(sealedSid))) {
                refuseSession(token);
                token.sid = sealedSid;
                endImpersonationForRefusedSession(token);
                markSessionChanged();
                return token;
            }
            const step = await resolveImpersonationStep(token, now, {
                refresh: refreshAdmin,
                applyRotated,
            });
            if (step.kind === "ended" || step.kind === "stopped") markSessionChanged();
            if (step.kind === "ended") return token;
            if (step.kind === "stopped") forgetImpersonationStatus(token.id);

            // A new Ops token pair (workspace creation, org switch, password change) enters the
            // session only as a sealed handoff the server made (CHAOS-12088): the browser passes
            // it to update() and cannot read it. A plain `activeOrg` / `onboardComplete` payload is
            // refused by the HTTP route and ignored here. Before any pair is written, the
            // impersonation guard admits it.
            const handoff = admitPairWrite(
                token,
                trigger === "update"
                    ? await confirmStartHandoff(
                          token,
                          await openSessionHandoff(
                              (session as { sessionHandoff?: unknown } | undefined)?.sessionHandoff,
                              token.id as string | undefined,
                          ),
                      )
                    : null,
                Boolean(user || account),
            );
            if (user) {
                token.id = user.id;
                token.org_id = user.org_id;
                token.role = user.role;
                token.is_superuser = user.is_superuser;
                token.needs_onboarding = user.needs_onboarding;
                token.access_token = user.access_token;
                token.refresh_token = user.refresh_token;
                token.expires_at = user.access_exp
                    ? user.access_exp * 1000
                    : Date.now() + (user.expires_in || 3600) * 1000;
                token.sid = user.sid;
                setServiceToken(token, {
                    token: user.session_access_token,
                    exp: user.session_exp,
                    actor: user.act_sub,
                });
                token.last_validated = Date.now();
                token.error = undefined;
                // CHAOS-15079: a session starts in this browser: a new lineage and generation.
                token.lineage = newSessionStamp();
                token.gen = newSessionStamp();
            }

            // Social login: signIn ran the exchange and hands the accepted answer over (CHAOS-13756). A refused
            // social sign-in never reaches this callback: signIn sent it to the sign-in page with no session.
            if (account && account.provider !== "credentials" && account.access_token) {
                const accepted = acceptedSocialExchange.get(account);
                acceptedSocialExchange.delete(account);
                // signIn accepts a social sign-in only with a read answer: anything else writes no session.
                if (!accepted) return null;
                const { exchange: data, read } = accepted;
                token.id = data.user.id;
                token.org_id = data.user.org_id || undefined;
                token.role = data.user.role || undefined;
                token.is_superuser = data.user.is_superuser || false;
                token.needs_onboarding = data.needs_onboarding ?? false;
                // Only the exchange response can say the account is new; a client update() never can.
                token.is_new_user = data.is_new_user === true;
                token.access_token = data.access_token;
                token.refresh_token = data.refresh_token;
                // The exchange sets a new access token: the old service token is not its pair.
                setServiceToken(
                    token,
                    read?.kind === "read" && read.session.kind === "ok"
                        ? {
                              token: read.session.token,
                              exp: read.session.exp,
                              actor: typeof read.actor === "string" ? read.actor : undefined,
                          }
                        : {
                              actor:
                                  read?.kind === "read" && typeof read.actor === "string"
                                      ? read.actor
                                      : undefined,
                          },
                );
                if (read?.kind === "read" && read.sid !== undefined) token.sid = read.sid;
                token.expires_at =
                    read?.kind === "read" && read.accessExp
                        ? read.accessExp * 1000
                        : Date.now() + (data.expires_in || 3600) * 1000;
                token.last_validated = Date.now();
                // CHAOS-15079: a session starts in this browser: a new lineage and generation.
                token.lineage = newSessionStamp();
                token.gen = newSessionStamp();
            }

            // CHAOS-15079: a pair handoff continues the lineage with the generation it was sealed with (none when
            // its store failed: then nothing is held).
            if (handoff?.kind === "onboardComplete" || handoff?.kind === "activeOrg") {
                const sealed = handoff as { lineage?: unknown; gen?: unknown };
                if (typeof sealed.lineage === "string" && sealed.lineage) {
                    token.lineage = sealed.lineage;
                    token.gen =
                        typeof sealed.gen === "string" && sealed.gen ? sealed.gen : undefined;
                }
            }

            if (handoff?.kind === "onboardComplete") {
                const pair = handoff.pair as OnboardPair;
                token.access_token = pair.access_token;
                token.refresh_token = pair.refresh_token;
                // A pair of this kind holds no service token: the old one is not its pair.
                setServiceToken(token, {});
                token.org_id = pair.org_id;
                token.role = pair.role;
                token.needs_onboarding = false;
                token.expires_at = Date.now() + (pair.expires_in || 3600) * 1000;
                // As an activeOrg pair: an admitted pair ends the previous pair's error (the check below refuses a marked one).
                token.error = undefined;
            }

            if (handoff?.kind === "activeOrg") {
                const pair = handoff.pair as ActiveOrgPair;
                token.access_token = pair.access_token;
                token.refresh_token = pair.refresh_token;
                // The service token of the old pair is not this pair's: it is replaced by the
                // pair's own, or cleared when the pair has none (legacy pair).
                setServiceToken(token, {
                    token: pair.session_access_token,
                    exp: pair.session_exp,
                    actor: pair.act_sub,
                });
                if (pair.sid !== undefined) token.sid = pair.sid;
                token.org_id = pair.user.org_id;
                token.role = pair.user.role;
                token.is_superuser = pair.user.is_superuser ?? false;
                token.needs_onboarding = false;
                token.expires_at = pair.access_exp
                    ? pair.access_exp * 1000
                    : Date.now() + (pair.expires_in || 3600) * 1000;
                token.last_validated = Date.now();
                token.error = undefined;
            }

            // CHAOS-14956: the read guard asked only the sid the cookie carried. An installed pair's sid is asked before any
            // Ops call or session answer uses it: a pair of a refused session is refused as the guard refuses one.
            if (handoff?.kind === "onboardComplete" || handoff?.kind === "activeOrg") {
                const pairSid = sessionIdOf(token);
                if (pairSid && (await isSessionRefused(pairSid))) {
                    refuseSession(token);
                    token.sid = pairSid;
                    markSessionChanged();
                }
            }

            if (handoff?.kind === "impersonation") {
                setImpersonationToken(token, handoff.pair as ImpersonationPair, Date.now());
            }
            // A stop the server recorded ends the impersonation it names, whatever the status read
            // then answers.
            if (handoff?.kind === "impersonationEnd") {
                endImpersonationByHandoff(
                    token,
                    (handoff.pair as { access_token: string }).access_token,
                );
            }

            const expiresAt = token.expires_at as number | undefined;
            const tokenExpired = expiresAt && now > expiresAt - refreshSkewMs(token.access_token);

            // Step 1: Refresh expired tokens first (before validation).
            // On a failed refresh attempt (429/5xx/network), use the same
            // full-jitter exponential backoff shape as validation so repeated
            // failures across tabs/instances don't hammer the backend limiter.
            const REFRESH_BACKOFF_BASE = 60 * 1000; // 60 s
            const REFRESH_BACKOFF_CAP = 15 * 60 * 1000; // 15 min
            const REFRESH_BACKOFF_FLOOR = 5 * 1000; // 5 s minimum so next attempt isn't immediate
            const refreshed =
                step.kind !== "none" && step.refreshed
                    ? step.refreshed
                    : tokenExpired && token.refresh_token
                      ? await refreshAdmin()
                      : undefined;
            const held = refreshState.held;
            if (refreshed && held && refreshed === held.answer) {
                // The outcome the arm below wrote, as it was: the deadline and the failure count do not move.
                token.access_token = undefined;
                setServiceToken(token, {});
                token.refresh_failures = held.kept.failures;
                token.expires_at = held.kept.until;
                token.error = held.kept.error;
                return token;
            }
            if (refreshed) {
                if (refreshed.kind === "rotated") {
                    applyRotated(refreshed);
                } else if (refreshed.kind === "terminal") {
                    // The authority refused the credential, or answered with something web
                    // refuses: both tokens go. The wire module logged the refused answers.
                    if (refreshed.reason === "status") {
                        logSessionBranch({
                            operation: "refresh",
                            branch: "refresh_failed",
                            status: refreshed.status,
                        });
                    }
                    // A delegated token still held is stopped with the old bearer while it lives.
                    await endImpersonationForSignOut(token, now);
                    token.access_token = undefined;
                    token.refresh_token = undefined;
                    setServiceToken(token, {});
                    token.error = "refresh_failed";
                    return token;
                } else if (refreshed.kind === "rate_limited") {
                    // The limiter refused before the exchange: the refresh token is unspent. The
                    // next try waits for the answer's Retry-After, else the jittered backoff below.
                    token.access_token = undefined;
                    setServiceToken(token, {});
                    const failures = ((token.refresh_failures as number | undefined) ?? 0) + 1;
                    token.refresh_failures = failures;
                    logSessionBranch({
                        operation: "refresh",
                        branch: "refresh_rate_limited",
                        status: 429,
                        failures,
                    });
                    const delay =
                        refreshed.retryAfterSeconds === undefined
                            ? REFRESH_BACKOFF_FLOOR +
                              Math.random() *
                                  (Math.min(
                                      REFRESH_BACKOFF_CAP,
                                      REFRESH_BACKOFF_BASE * Math.pow(2, failures - 1),
                                  ) -
                                      REFRESH_BACKOFF_FLOOR)
                            : Math.min(
                                  REFRESH_BACKOFF_CAP,
                                  Math.max(
                                      REFRESH_BACKOFF_FLOOR,
                                      refreshed.retryAfterSeconds * 1000,
                                  ),
                              );
                    // From the answer's headers, not the request start or the body: a slow 429 must
                    // neither shorten nor lengthen the wait.
                    const until = (refreshed.receivedAt ?? Date.now()) + 5 * 60 * 1000 + delay;
                    token.expires_at = until;
                    token.error = "refresh_rate_limited";
                    keepRefreshBackoff(
                        [refreshState.presented as string],
                        { until, error: "refresh_rate_limited", failures },
                        now,
                    );
                    return token;
                } else {
                    // 5xx/network, or a refresh that could not be judged now: drop the access
                    // token (never expose an expired bearer), keep the refresh token so a later JWT
                    // callback retries after full jittered exponential backoff (self-healing). A
                    // credential the answer already rotated replaces the spent one.
                    token.access_token = undefined;
                    setServiceToken(token, {});
                    const presented = refreshState.presented as string;
                    if (refreshed.refreshToken) token.refresh_token = refreshed.refreshToken;
                    const failures = ((token.refresh_failures as number | undefined) ?? 0) + 1;
                    token.refresh_failures = failures;
                    if (refreshed.status !== undefined) {
                        logSessionBranch({
                            operation: "refresh",
                            branch: "refresh_unavailable",
                            status: refreshed.status,
                            failures,
                        });
                    } else if (refreshed.errorName !== undefined) {
                        logSessionBranch({
                            operation: "refresh",
                            branch: "refresh_call_failed",
                            errorName: refreshed.errorName,
                            failures,
                        });
                    }
                    const cappedDelay = Math.min(
                        REFRESH_BACKOFF_CAP,
                        REFRESH_BACKOFF_BASE * Math.pow(2, failures - 1),
                    );
                    // Full jitter: spread across [floor, cappedDelay]
                    const jitteredDelay =
                        REFRESH_BACKOFF_FLOOR +
                        Math.random() * (cappedDelay - REFRESH_BACKOFF_FLOOR);
                    const until = now + 5 * 60 * 1000 + jitteredDelay;
                    token.expires_at = until;
                    token.error = "refresh_unavailable";
                    keepRefreshBackoff(
                        refreshed.refreshToken ? [presented, refreshed.refreshToken] : [presented],
                        { until, error: "refresh_unavailable", failures },
                        now,
                    );
                    return token;
                }
            }

            // Impersonation sync for superusers (CHAOS-2328). Runs AFTER the
            // refresh step so a just-refreshed access token is used — polling
            // before refresh could 401 and silently keep stale impersonation
            // state for this request. The status endpoint reads through a
            // shared Valkey cache server-side. `readImpersonationStatus` keeps
            // the answer for 3 s per user and per process, and callers that
            // arrive together share one backend read (CHAOS-9218). update()
            // triggers always read again, so explicit start/stop is observed
            // immediately. The update payload itself is never trusted — only
            // the server response mutates the token.
            if (token.is_superuser && token.access_token && !user && !sessionChangedInThisRead()) {
                const status = await readImpersonationStatus({
                    userId: token.id,
                    accessToken: token.access_token as string,
                    force: trigger === "update",
                    now,
                });
                // The state is the delegated token (isImpersonatingToken); this read never starts
                // it. `undefined` (the read failed, or failed a moment ago) or an answer without a
                // boolean `is_impersonating` changes nothing. A read with the administrator bearer
                // that says false ends it; true refreshes the display data of a held token only.
                if (status === IMPERSONATION_STATUS_REFUSED) {
                    // 401: the backend refused the administrator principal: an impersonating session ends as on a
                    // validation refusal (a non-impersonating one waits for its validation).
                    if (isImpersonatingToken(token)) {
                        // CHAOS-14956: recorded by the hashed sid before the refusal drops the access token.
                        await markSessionRefused(token.access_token);
                        refuseSession(token);
                        endImpersonationForRefusedSession(token);
                        markSessionChanged();
                    }
                } else if (status === IMPERSONATION_STATUS_FORBIDDEN) {
                    // 403: a policy refusal of the status read, not of the principal: the delegation ends, the
                    // administrator session stays.
                    if (isImpersonatingToken(token)) {
                        endImpersonationForStatusForbidden(token);
                        markSessionChanged();
                    }
                } else if (status?.is_impersonating === false) {
                    if (isImpersonatingToken(token) || token.impersonated_user_id !== undefined) {
                        markSessionChanged();
                    }
                    clearImpersonationToken(token);
                    token.impersonated_user_id = undefined;
                    token.impersonated_email = undefined;
                    token.impersonated_org_id = undefined;
                } else if (status?.is_impersonating === true && isImpersonatingToken(token)) {
                    if (
                        token.impersonated_user_id !== status.impersonated_user_id ||
                        token.impersonated_org_id !== status.impersonated_org_id ||
                        token.impersonated_email !== undefined
                    ) {
                        markSessionChanged();
                    }
                    token.impersonated_user_id = status.impersonated_user_id;
                    token.impersonated_email = undefined;
                    if (status.impersonated_email) {
                        targetEmailOfRun.set(token, status.impersonated_email);
                    }
                    token.impersonated_org_id = status.impersonated_org_id;
                }
            }

            // Step 2: Periodic backend validation — confirm user still exists in DB.
            // Only runs when token is NOT expired (fresh or just-refreshed).
            // Runs every VALIDATION_INTERVAL_MS, skips on initial login.
            // Read after the refresh: a token rotated in this read was validated by the rotation.
            const lastValidated = token.last_validated as number | undefined;
            if (
                !user &&
                token.access_token &&
                !token.error &&
                !sessionChangedInThisRead() &&
                (!lastValidated || now - lastValidated >= VALIDATION_INTERVAL_MS)
            ) {
                const before = { access: token.access_token, refresh: token.refresh_token };
                await applyBackendValidationMemo(token, now);
                // A validation that ends the session must reach the cookie.
                if (
                    token.access_token !== before.access ||
                    token.refresh_token !== before.refresh
                ) {
                    if (token.error === "user_invalid") endImpersonationForRefusedSession(token);
                    markSessionChanged();
                }
            }

            // The drop behind the serve gate (session callback): a delegation it would refuse leaves the cookie.
            if (endDelegationNotServable(token, now)) markSessionChanged();
            return token;
        }),
        async session({ session, token: answered }) {
            // ONE clock reading per serve: it picks a held read's copy and runs the serve gate (never a time before the serve).
            const servedAt = Date.now();
            const held = heldCopies<JWT>();
            const token = held ? pickHeldCopy(held, servedAt) : answered;
            // A token with no user is a refused sign-in: the session names no user (CHAOS-13642).
            if (token && !token.id) return { expires: session.expires, error: token.error };
            // CHAOS-14892: a refused session names no user; its error stays for the sign-in redirect.
            if (token && TERMINAL_SESSION_ERRORS.has(token.error)) {
                return { expires: session.expires, error: token.error };
            }
            if (token) {
                // Computed here from the delegated token on every read; never stored (D6720).
                const impersonating = isImpersonatingToken(token);
                session.user.id = token.id as string;
                session.user.is_impersonating = impersonating;
                session.user.impersonated_user_id = impersonating
                    ? (token.impersonated_user_id as string | undefined)
                    : undefined;
                session.user.impersonated_email = impersonating
                    ? targetEmailOfRun.get(token)
                    : undefined;
                session.user.impersonated_org_id = impersonating
                    ? (token.impersonated_org_id as string | undefined)
                    : undefined;
                // org_id is the EFFECTIVE org: while impersonating it is the
                // impersonation target's org, so every consumer (proxy, GraphQL
                // providers, RSC fetchers) is impersonation-aware by construction.
                // Identity-semantic checks must read real_org_id instead.
                session.user.real_org_id = token.org_id as string | undefined;
                session.user.org_id = resolveActiveOrgId({
                    org_id: token.org_id as string | undefined,
                    is_impersonating: impersonating,
                    impersonated_org_id: session.user.impersonated_org_id,
                }) as string;
                session.user.role = token.role as string;
                session.user.is_superuser = (token.is_superuser as boolean) ?? false;
                session.user.needs_onboarding = (token.needs_onboarding as boolean) ?? false;
                session.user.is_new_user = token.is_new_user === true;
                // In-process only (a handoff route continues it): the HTTP session answer drops it.
                session.session_lineage = token.lineage as string | undefined;
                // While a delegated token is set it is the session token (an expired one is refused
                // by the backend: never a fall back to the administrator's). The administrator's
                // own token goes aside for stop and status.
                const delegated = delegatedToken(token);
                // THE serve gate: no delegated bearer unless the administrator's own bearer is live and no error.
                if (
                    impersonating &&
                    (delegatedExpired(token, servedAt) || !delegatedBearerServable(token, servedAt))
                ) {
                    // An ended delegated token whose stop has not succeeded yet, or a delegation the gate refuses:
                    // no bearer at all (neither the delegated token nor the administrator's under the
                    // impersonated view). Data calls fail closed; the next JWT callback retries the stop.
                    session.access_token = undefined;
                    session.session_access_token = undefined;
                    session.error = (token.error as string | undefined) ?? "impersonation_ending";
                } else {
                    session.access_token = (delegated ?? token.access_token) as string;
                    // In-process only: the HTTP session answer drops them (authBrowserSession).
                    // The actor is never put on the session. While impersonating there is no
                    // service token: the delegated one is not kept (cookie byte budget,
                    // CHAOS-13105), and the auth-service routes refuse a pair change then anyway.
                    session.session_access_token = delegated
                        ? undefined
                        : (token.session_access_token as string | undefined);
                    if (delegated)
                        session.admin_access_token = token.access_token as string | undefined;
                    if (token.error) {
                        session.error = token.error as string;
                    }
                }
            }
            return session;
        },
    },
    pages: {
        signIn: "/auth/signin",
        error: "/auth/error",
    },
    secret: authSecret,
});

export const { handlers, signIn, signOut } = nextAuth;

/** Salt of the session-handoff key (HKDF from the auth secret); never the session cookie salt. */
export const SESSION_HANDOFF_SALT = "dev-health.session-handoff.v1";
/** A handoff is used at once by the page that received it; a short life bounds a copied one. */
const SESSION_HANDOFF_MAX_AGE_SECONDS = 120;

export type SessionHandoffKind =
    "activeOrg" | "onboardComplete" | "impersonation" | "impersonationEnd";

type OnboardPair = {
    access_token: string;
    refresh_token?: string;
    org_id?: string;
    role?: string;
    expires_in?: number;
};

type ActiveOrgPair = {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    // The route read the answer: the verified access expiry and session id, the verified actor, and
    // the service token with its expiry (CHAOS-10876).
    access_exp?: number;
    sid?: string;
    act_sub?: string;
    session_access_token?: string;
    session_exp?: number;
    user: { org_id?: string; role?: string; is_superuser?: boolean };
};

/**
 * Seals a new Ops token pair for the signed-in user (CHAOS-12088). The result is an encrypted JWT
 * (the auth secret, its own salt, 120 s, bound to the user id): the page passes it to
 * `useSession().update({ sessionHandoff })` and cannot read it. A session read that changes nothing
 * writes no cookie (CHAOS-14882), so a read in flight cannot write the old session back over the new
 * one; a read in flight that refreshes or ends the old session still writes it (docs/auth-system.md).
 */
export async function sealSessionHandoff(
    kind: SessionHandoffKind,
    pair: OnboardPair | ActiveOrgPair | ImpersonationPair,
    userId: string,
    // CHAOS-15079: the lineage and generation the session continues with (advanceSessionGeneration).
    generation?: HandoffGeneration,
): Promise<string> {
    if (!authSecret) throw new Error("no auth secret to seal a session handoff");
    if (!userId) throw new Error("no user id to bind a session handoff to");
    return encode({
        secret: authSecret,
        salt: SESSION_HANDOFF_SALT,
        maxAge: SESSION_HANDOFF_MAX_AGE_SECONDS,
        // The seal time in ms makes a start handoff one-use (admitPairWrite).
        token: {
            sub: userId,
            kind,
            pair,
            issued_ms: Date.now(),
            ...(generation ? { lineage: generation.lineage } : {}),
            ...(generation?.gen ? { gen: generation.gen } : {}),
        },
    });
}

/** Salt of the SSO ticket key (HKDF from the auth secret); never the session cookie or handoff salt. */
export const SSO_TICKET_SALT = "dev-health.sso-ticket.v1";
const SSO_TICKET_MAX_AGE_SECONDS = 60;

/**
 * Seals the session of a completed SSO call (CHAOS-10878): an encrypted JWT (the auth secret, its
 * own salt, 60 s, bound to the user id) that the server passes to `signIn("sso", { ticket })`. The
 * tokens in it never reach the browser.
 */
export async function sealSsoTicket(session: SsoSession): Promise<string> {
    if (!authSecret) throw new Error("no auth secret to seal an SSO ticket");
    if (!session.userId) throw new Error("no user id to bind an SSO ticket to");
    return encode({
        secret: authSecret,
        salt: SSO_TICKET_SALT,
        maxAge: SSO_TICKET_MAX_AGE_SECONDS,
        token: { sub: session.userId, kind: "sso", session },
    });
}

async function openSsoTicket(value: unknown): Promise<SsoSession | null> {
    const refuse = (reason: string) => {
        authLogger.warn({ reason }, "sso ticket refused");
        return null;
    };
    if (typeof value !== "string" || !value) return refuse("not_a_string");
    if (!authSecret) return refuse("no_secret");
    let payload: Record<string, unknown> | null;
    try {
        payload = (await decode({
            secret: authSecret,
            salt: SSO_TICKET_SALT,
            token: value,
        })) as Record<string, unknown> | null;
    } catch (error) {
        authLogger.warn(
            { reason: "unreadable_or_expired", errorName: thrownErrorName(error) },
            "sso ticket refused",
        );
        return null;
    }
    if (!payload) return refuse("empty");
    const session = payload.session as Record<string, unknown> | undefined;
    if (payload.kind !== "sso" || !session || typeof session !== "object") return refuse("not_sso");
    const text = (v: unknown) => typeof v === "string" && v !== "";
    const optText = (v: unknown) => v === undefined || text(v);
    const optNumber = (v: unknown) =>
        v === undefined || (typeof v === "number" && Number.isFinite(v));
    if (
        !text(session.userId) ||
        payload.sub !== session.userId ||
        !text(session.orgId) ||
        !text(session.accessToken) ||
        !text(session.refreshToken) ||
        !optText(session.email) ||
        !optText(session.role) ||
        !optText(session.sid) ||
        !optText(session.sessionAccessToken) ||
        !optText(session.actorSub) ||
        !optNumber(session.expiresIn) ||
        !optNumber(session.accessExp) ||
        !optNumber(session.sessionExp)
    ) {
        return refuse("bad_session");
    }
    return session as unknown as SsoSession;
}

// The service fields of a pair, when present: strings that are not empty and finite numbers.
function validServiceFields(pair: Record<string, unknown>): boolean {
    const text = (v: unknown) => v === undefined || (typeof v === "string" && v !== "");
    const number = (v: unknown) => v === undefined || (typeof v === "number" && Number.isFinite(v));
    return (
        text(pair.session_access_token) &&
        text(pair.sid) &&
        text(pair.act_sub) &&
        number(pair.session_exp) &&
        number(pair.access_exp)
    );
}

async function openSessionHandoff(
    value: unknown,
    userId: string | undefined,
): Promise<{
    kind: SessionHandoffKind;
    pair: unknown;
    issued_ms: unknown;
    lineage?: string;
    gen?: string;
} | null> {
    if (value === undefined) return null;
    const refuse = (reason: string) => {
        authLogger.warn({ reason, userId }, "session handoff refused");
        return null;
    };
    if (typeof value !== "string" || !value) return refuse("not_a_string");
    if (!authSecret || !userId) return refuse("no_secret_or_user");
    let payload: Record<string, unknown> | null;
    try {
        payload = (await decode({
            secret: authSecret,
            salt: SESSION_HANDOFF_SALT,
            token: value,
        })) as Record<string, unknown> | null;
    } catch (error) {
        authLogger.warn(
            { reason: "unreadable_or_expired", errorName: thrownErrorName(error), userId },
            "session handoff refused",
        );
        return null;
    }
    if (!payload) return refuse("empty");
    if (payload.sub !== userId) return refuse("other_user");
    const kind = payload.kind;
    if (
        kind !== "activeOrg" &&
        kind !== "onboardComplete" &&
        kind !== "impersonation" &&
        kind !== "impersonationEnd"
    ) {
        return refuse("unknown_kind");
    }
    const pair = payload.pair as { access_token?: unknown; user?: unknown } | undefined;
    if (!pair || typeof pair.access_token !== "string" || !pair.access_token) {
        return refuse("no_access_token");
    }
    if (kind === "activeOrg" && (!pair.user || typeof pair.user !== "object")) {
        return refuse("no_user");
    }
    if (!validServiceFields(pair as Record<string, unknown>)) return refuse("bad_service_fields");
    if (kind === "impersonation") {
        const expiresIn = (pair as { expires_in?: unknown }).expires_in;
        if (expiresIn !== undefined && (typeof expiresIn !== "number" || !(expiresIn > 0))) {
            return refuse("bad_expires_in");
        }
        const handoffId = (pair as { handoff_id?: unknown }).handoff_id;
        if (typeof handoffId !== "string" || !handoffId) return refuse("no_handoff_id");
    }
    const stamp = (value: unknown) => (typeof value === "string" && value ? value : undefined);
    const lineage = stamp(payload.lineage);
    const gen = stamp(payload.gen);
    // CHAOS-15079: a pair handoff older than its lineage's live generation (a retry after a later handoff)
    // would write the older session over the newer one.
    if (
        (kind === "activeOrg" || kind === "onboardComplete") &&
        lineage &&
        (await isHandoffSuperseded(lineage, gen, sessionIdOf(pair)))
    ) {
        return refuse("superseded_generation");
    }
    return { kind, pair, issued_ms: payload.issued_ms, lineage, gen };
}

import type { Session } from "next-auth";
import { IMPERSONATION_DENY_PATH, impersonationLimited } from "@/lib/auth/platform/limits";

// Per-request memoized session read. React.cache() dedupes calls within a
// single RSC render tree so auth()/requireSession()/requireRole()/
// requireSuperuser() share one next-auth read no matter how many server
// components or layouts invoke them. Safe because the module is server-only
// (`import "server-only"`: a client import fails the build) and the getter has
// no side effects.
const getServerSession = cache(async (): Promise<Session | null> => {
    try {
        return await nextAuth.auth();
    } catch {
        return null;
    }
});

/**
 * For the actions that start or stop an impersonation: drops the kept impersonation status of
 * the signed-in user, so the next session read of that user asks the backend again (CHAOS-9218).
 */
export async function forgetOwnImpersonationStatus(): Promise<void> {
    const session = await getServerSession();
    forgetImpersonationStatus(session?.user?.id);
}

type SessionReadOptions = {
    refusal?: "refresh_rate_limited";
    /**
     * The proxy's read (CHAOS-14039): the session is read from this request through next-auth's
     * route form, which keeps the session answer's Set-Cookie. When this read changed the session
     * (a refresh, an impersonation stop or end), `onSessionCookies` gets Auth.js's own Set-Cookie
     * lines, unchanged; otherwise it is not called.
     */
    request?: Request;
    onSessionCookies?: (setCookies: string[]) => void;
};

type RouteFormAuth = (ctx: {
    req: { headers: Headers };
    res: { headers: Headers };
}) => Promise<Session | null>;

async function readSession(options?: SessionReadOptions): Promise<Session | null> {
    if (!options?.request) return getServerSession();
    const sink = { headers: new Headers() };
    try {
        const read = await runSessionRead(() =>
            (nextAuth.auth as unknown as RouteFormAuth)({
                req: { headers: options.request!.headers },
                res: sink,
            }),
        );
        const setCookies = sink.headers.getSetCookie();
        if (read.changed && setCookies.length > 0) options.onSessionCookies?.(setCookies);
        return read.value;
    } catch {
        return null;
    }
}

/**
 * The signed-in session, or null when it has no access token or carries an error. With `refusal`, a
 * session that carries exactly that error is returned as it is (no access token), so the proxy can
 * name it on the sign-in page; any other errored session is still null.
 */
export async function auth(options?: SessionReadOptions): Promise<Session | null> {
    const session = await readSession(options);
    // Only a session with no bearer at all: one that still holds a (delegated) access token stays null.
    if (
        options?.refusal !== undefined &&
        session?.error === options.refusal &&
        !session.access_token
    ) {
        return session;
    }
    if (!session?.access_token) return null;
    if (session.error) return null;
    return session;
}

/** The session cookie names Auth.js uses: the `__Secure-` one on https, the plain one on http. */
const SESSION_COOKIE_NAMES = ["__Secure-authjs.session-token", "authjs.session-token"] as const;

/**
 * The Ops tokens of the signed-in session, for sign-out only (CHAOS-12096: the Ops logout revokes
 * the session its refresh token belongs to). Read from the sealed session cookie of the request
 * and nothing else: an `Authorization` header is never read, and no refresh runs (a refresh would
 * rotate the credential the logout names). `null` unless the cookie is one this server sealed and
 * holds both tokens. Never log the result.
 */
export async function readSessionCredentialsForSignOut(request: Request): Promise<{
    readonly access_token: string;
    readonly refresh_token: string;
    readonly user_id?: string;
    /** Stops a held impersonation with the administrator bearer; a failed stop is logged. */
    readonly endImpersonation: () => Promise<void>;
} | null> {
    const cookie = request.headers.get("cookie");
    if (!authSecret || !cookie) return null;
    const req = { headers: new Headers({ cookie }) };
    for (const cookieName of SESSION_COOKIE_NAMES) {
        const token = await getToken({
            cookieName,
            req,
            secret: authSecret,
            secureCookie: cookieName.startsWith("__Secure-"),
        }).catch((error: unknown) => {
            authLogger.warn(
                { cookieName, errorName: thrownErrorName(error) },
                "sign-out: the session cookie could not be read",
            );
            return null;
        });
        if (!token) continue;
        const { access_token: accessToken, refresh_token: refreshToken } = token;
        if (typeof accessToken !== "string" || accessToken === "") return null;
        if (typeof refreshToken !== "string" || refreshToken === "") return null;
        return {
            access_token: accessToken,
            refresh_token: refreshToken,
            ...(typeof token.id === "string" ? { user_id: token.id } : {}),
            endImpersonation: () => endImpersonationForSignOut(token, Date.now()),
        };
    }
    return null;
}

export async function requireSession(callbackUrl?: string): Promise<Session> {
    const session = await getServerSession();
    // Transient backend outage: access_token revoked but refresh_token preserved for retry.
    // Redirect to /auth/error (not /auth/signin) — user is not hard-logged-out on a blip.
    if (session?.error === "refresh_unavailable") {
        redirect("/auth/error?error=refresh_unavailable");
    }
    // An impersonation whose stop is not yet recorded: no data, the next request retries it.
    if (session?.error === "impersonation_ending") {
        redirect("/auth/error?error=impersonation_ending");
    }
    // Terminal errors (social login failure, user invalidated, refresh_failed, etc.)
    if (session?.error) {
        redirect(`/auth/signin?error=${encodeURIComponent(session.error)}`);
    }
    if (!session?.access_token || !session?.user) {
        redirect(
            callbackUrl
                ? `/auth/signin?callbackUrl=${encodeURIComponent(callbackUrl)}`
                : "/auth/signin",
        );
    }
    if (session.user.needs_onboarding) {
        redirect("/auth/onboard");
    }
    return session;
}

export async function requireRole(
    roles: string | string[],
    callbackUrl?: string,
): Promise<Session> {
    const session = await requireSession(callbackUrl);
    const roleList = Array.isArray(roles) ? roles : [roles];
    const superuserBypass =
        session.user.is_superuser === true && session.user.is_impersonating !== true;
    if (!superuserBypass && !roleList.includes(session.user.role || "")) {
        redirect("/dashboard");
    }
    return session;
}

export async function requireSuperuser(callbackUrl?: string, surfaceId?: string): Promise<Session> {
    const session = await requireSession(callbackUrl);
    if (surfaceId) schedulePlatformShadow(session, [surfaceId]);
    // Enforce only: a deny page instead of the silent redirect. Off and shadow never reach it.
    if (await impersonationLimited(session)) redirect(IMPERSONATION_DENY_PATH);
    if (session.user.is_superuser !== true || session.user.is_impersonating === true) {
        redirect("/dashboard");
    }
    return session;
}

export function getAvailableSocialProviders(): string[] {
    return configuredSocialProviders(getServerEnv()).map(({ key }) => key);
}
