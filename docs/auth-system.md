# Authentication System

Documentation for the dev-health-web authentication and authorization architecture.

## Overview

The system uses **NextAuth.js v5 (beta)** with the `CredentialsProvider`.

- **Central Config**: `src/lib/auth.ts`
- **Exports**: `auth`, `handlers`, `signIn`, `signOut`
- **Provider**: Custom `CredentialsProvider` authenticating against the backend API.
- **Summary reference** (Auth.js config, authorization, ACR assertion, rollback switches): [auth-web-reference.md](auth-web-reference.md).
- **ACR device approval** (sequence and token diagrams, the approver decision, why web is in the path): [auth-acr-device-approval.md](auth-acr-device-approval.md).

## Authentication Flow

1. User submits credentials via `/auth/signin`.
2. `CredentialsProvider` calls backend `/api/v1/auth/login` through `src/lib/authServiceWire.ts`.
3. Backend returns JWT and user metadata. The server verifies the access token and reads `exp` and
   `sid` from its claims (below); an answer it refuses is a refused sign-in.
4. NextAuth stores the backend token and user info in its own session/JWT.

**Sign-in answers** (a status table, `src/lib/authServiceOutcome.ts`): 401 and every other
request refusal is "Invalid email or password"; 429 with `retry_after_seconds` is an account lock;
other 429 is a rate limit; the verification answer asks for the e-mail check; 408, 425, 5xx and a
call that fails are `auth_unavailable` (a retry message, not a credential refusal).

**Access token** (EdDSA is the only access-token class; web reads no HS256 token and the former
`AUTH_ACCESS_TOKEN_CLASS` setting is gone: a value still set in the environment is ignored). The
token is verified against the key set the pinned issuer publishes: the server reads
`{issuer}/.well-known/openid-configuration`, requires its `issuer` to be the pinned one and its
`jwks_uri` to be exactly `{issuer}/.well-known/jwks.json`, then reads that key set; a redirect at
either step is a failure. `AUTH_ACCESS_TOKEN_ISSUER` (the pinned issuer, an https origin with an
optional path prefix) must be set; without it sign-in, refresh and the exchanges are refused as
`auth_config_invalid`. The keys are fresh for 300 s; a refresh is tried at most once
per 30 s; when a refresh fails the last good keys are used until 10 minutes past the 300 s, and
then sign-in is `auth_unavailable`; a key id that is not in the keys gets one refresh, and a key id
still unknown is refused. A key set with a repeated `kid` or an invalid key is refused whole.

**Refresh** (`refreshSession` in `src/lib/authServiceWire.ts`; the jwt callback calls it when the access
token is within min(5 minutes, half its lifetime) of its `exp`, `src/lib/refreshSkew.ts`; CHAOS-14908: with a
lifetime at or below 5 minutes a fixed 5 minute skew refreshed a just-rotated pair at once, so a burst of reads
chained rotations and a late read with an older credential was refresh reuse, the family revoked): one backend call per refresh credential per process
(parallel callbacks share it; the key is a hash). The answer maps by status: 408, 425, 429, 5xx and a
failed call are transient (the access token is dropped, the refresh token is kept, jittered
backoff); every other non-2xx status is terminal (both tokens are cleared, `refresh_failed`); a 200
without both a non-empty access token and a non-empty rotated refresh token is terminal. The new
access token is verified (above); a token that does not verify is terminal. The
credential is single use, so the rotated one is always stored, also when the key set cannot be read
(then the access token is dropped and the refresh is retried). `expires_at` comes from the token
`exp` and `sid` is stored. A refreshed token whose `exp` is absent, not a number or not positive is
terminal (fail closed); the body `expires_in` never sets a lifetime on refresh. A missing issuer never ends a session at refresh: it
is transient.

**Forced sign-out bound** (`applyBackendValidationMemo` in `src/lib/authValidationMemo.ts`): the jwt callback
asks the backend `POST /api/v1/auth/validate` when 60 s (`VALIDATION_INTERVAL_MS`) or more have passed since the
token's last backend check. A refused answer (200 `valid: false`, 401, 403) ends the session. A forced sign-out
(the user deactivated, its token version moved, the session revoked) thus ends every web session of the user on its
first request 60 s or more after the backend refuses it. The per-process memo shares one answer between
parallel callbacks of the same access token; a memo hit keeps the memo's check time, so a hit never moves the next
check past that bound. Transient answers keep the session and retry after backoff. The drill
`scripts/drills/session-forced-signout/drill.sh` measures the bound and the recovery after an auth-service restart.

See [session recovery](runbooks/session-recovery.md), [forced sign-out](runbooks/forced-sign-out.md), and [release notes](release-notes.md).

**Service session token** (`session_access_token`, aud `auth-service`; PR C1): the
login and refresh answers carry a second token for the auth-service routes that refuse the access
token's audience. `readAnswerTokens` (`src/lib/authServiceWire.ts`) reads it against the access token
with the same keys and clock: it must verify for aud `auth-service`, carry the same `sid` and `sub`,
and have exactly the access token's `exp`; any other answer refuses the sign-in (same answer as any
refused sign-in) or ends the session at refresh, with one closed log branch per reason
(`session_token_malformed`, `_unverified`, `_sid_mismatch`, `_sub_mismatch`, `_exp_mismatch`). An
answer without one is accepted and counted (`session_token_missing`); a non-zero count is a report,
since change-password then fails for that session. It lives only in the sealed
session beside the verified actor (`act_sub`, read only from the verified access token claims; no ops
mint sets an actor yet, so there is no producer today). It follows the access token: replaced on a
refresh (cleared when the answer has none), dropped with it on a transient failure, cleared on a
terminal one, and cleared by a handoff or a social exchange that sets a new access token. The session
callback puts it on the in-process session only; `authBrowserSession` removes it from every HTTP
answer.

**Service session token, other answers** (PR C2): the switch-org and change-password answers and the
social exchange are read through `readExchangeAnswer` (`src/lib/authServiceWire.ts`). Under
the answer is read like a login answer (operation `switch_org`, `change_password` or
`social_login`); the sealed handoff pair then
carries `access_exp`, `sid`, `act_sub`, `session_access_token` and `session_exp`, and the jwt callback
adopts them (a pair without them clears the old service token; `sid` is set only when the pair has
one). A refused or unreadable answer leaves the session as it is (switch-org: the fixed 502;
change-password: the sign-in-again 502; social: `social_login_failed`); a missing issuer refuses
before the backend is called. `openSessionHandoff` refuses a pair
whose service fields have the wrong type (`bad_service_fields`). The change-password Bearer is
the service token when the session holds one, else the access token. switch-org and logout keep the access token as Bearer. Size: the pair
travels sealed (an encrypted JWT, 120 s) in the JSON body of `update()`; the session cookie that
results is split into chunks by Auth.js and, with two tokens of the largest size the verifier accepts
(4096 bytes each), is about 11.8 KB in 3 chunks (Node's default request header limit is 16 KiB for all
cookies together); with real-size tokens it is about 2.5 KB in 1 chunk. `AUTH_PROXY_CREDENTIALS`
must be on (CHAOS-12339) for the change-password Bearer, and the count of `session_token_missing`
is watched.

**Session Data**:

- `access_token`: Backend API bearer token — **server only** (see below)
- `role`: User's primary role (e.g., "admin", "viewer")
- `is_superuser`: Boolean flag for global access

**The Ops token never reaches page JS (CHAOS-12088).** Server code (`auth()`, `src/proxy.ts`,
route handlers, server actions) reads `session.access_token` from the in-process session. The
HTTP route `/api/auth/*` (what `useSession` reads) is wrapped by `browserSafeAuthHandlers`
(`src/lib/authBrowserSession.ts`): it removes `access_token` and `refresh_token` from every JSON
answer, refuses (500) an answer that still holds a token value under another key, and refuses
(400) a browser `update()` that carries a token pair in clear (`activeOrg`, `onboardComplete`).

A new token pair (organization switch, password change, workspace creation) reaches the session
as a **sealed handoff**: the route or server action that got the pair from Ops seals it with
`sealSessionHandoff()` (`src/lib/auth.ts`: an encrypted JWT under the auth secret, its own salt,
120 s, bound to the user id) and the page passes it on with `useSession().update({ sessionHandoff })`
without being able to read it. The jwt callback opens it and refuses a forged, expired or
other-user handoff. The write goes through the page's own `update()` on purpose: a cookie written
by the server action itself was overwritten when a `/api/auth/session` read the page had started
before it finished later and re-issued the old session.

**Which session reads write the cookie (CHAOS-14882).** The browser applies Set-Cookie in answer
order, so any `/api/auth/session` answer that lands after the `update()` answer wins. A `GET
/api/auth/session` whose jwt callback changed nothing (no refresh call, no validation that ended
the session, no impersonation stop or end) writes **no** session cookie: `browserSafeAuthHandlers`
runs it in `runSessionRead` (`src/lib/sessionWriteScope.ts`, the proxy's rule since CHAOS-14039) and
drops its session-token lines; a line that removes the cookie (empty value or `Max-Age=0`) stays, except on a supersede-held read (CHAOS-14884), which writes no session cookie of any kind (no replacement, no deletion).
The cookie still rolls to the Auth.js maxAge (30 days) at every write: each refresh call, an ended
session, every `update()`, sign-in. The refresh token (7 days rolling) still ends an idle session
first, so no session ends earlier than before. A read in flight that refreshes or validates the
OLD pair (its token inside the 5 minute refresh lead, or its 60 s validation due) is refused, since
the switch superseded that session, and still writes its cleared session over the new cookie: the
server cannot see the newer cookie. So the organization switcher confirms the switch
(`applyOrgSessionHandoff`, `src/lib/sessionHandoffApply.ts`): after `update()` it reads the
session again with `getSession({ broadcast: false })` (the next-auth client queues its session calls
in one tab, so this read starts after the update answered; a failed read is a miss, never a
confirm), and when the session does not hold the new organization it applies the same sealed handoff again (an `activeOrg` handoff is accepted again
while it lives: 120 s plus the 15 s decode tolerance; its use count and life are unchanged). At
most 3 updates, one warning line per miss with 8-character id cuts only, then the existing "Could
not switch organization" error. Password change and impersonation start / stop do not confirm
(no served field tells the old pair from the new one there), and workspace creation keeps its own
update retry and then routes by the backend's onboarding state: only the plain-read rule covers them.
Guards: `src/app/api/auth/[...nextauth]/__tests__/session-read-race.test.ts`,
`session-lifetime.test.ts`, `session-handoff-reapply.test.ts`,
`src/lib/__tests__/authBrowserSession.test.ts`, `src/lib/__tests__/sessionHandoffApply.test.ts`,
`src/components/navigation/OrgSwitcher.test.tsx`. A switch made while next-auth's session provider is still loading (right after the page loaded)
would get a no-op from `update()` (next-auth returns without a request while loading, CHAOS-14898):
the switcher waits on the provider's real state (status leaving "loading"), before each update and
after an update that answered nothing, bounded at 15 s; when the bound wins it logs one error
(`reason: "session_provider_loading_bound"`) and shows the same "Could not switch organization"
error. It calls the `update()` of the latest render, since an earlier one keeps the loading state.
The wait lives in `src/lib/useReadySessionUpdate.ts`. The password change (`ChangePasswordSettings`)
uses it too (CHAOS-14903): it passes its sealed handoff on only after the provider left "loading", and
when the bound wins or the update answers no session it logs one error
(`reason: "session_handoff_not_applied"`) and says the password was changed but this page could not
adopt the new session, never "Password changed".

**A read of a just-replaced session writes no cookie (CHAOS-14884).** The routes that replace the
caller's auth-service session mark it before they answer the browser: switch-org (the old session is
superseded), change-password (the password stamp revokes it) and workspace creation (the old session
stays live, so its refresh would succeed and write the old pair back). The mark is a Valkey key of the
sha256 of the session id (`src/lib/sessionSupersede.ts`; never the id or a token), `EX 120`. A session
read (`GET /api/auth/session` or the proxy read) that would write the cookie (a refresh call, an ended
session) checks the mark of the session it carries: the `sid` claim of its access token (never the
sid kept beside it, which a handoff without a sid field leaves stale; no access token or no claim =
no hold, one warning with `reason: "no_sid"`); when it is marked, the read writes no cookie
and returns the session as it came (`holdSessionWrite`, `src/lib/sessionWriteScope.ts`). So a read
in flight on any channel, the next-auth client or a raw `fetch` (the `UserMenu` probe, the ask-dev
`sessionHasEnded()`), cannot clear or roll back the new session; raw readers need no list any more.
The successor and other sessions of the user are never held: the check keys on the carried session id.
Known cost: a session that truly ended while marked (the browser never got the new cookie, for example
its update failed) keeps its dead cookie for at most 120 s: its reads write nothing and its API calls
answer 401; then the mark expires and the next read clears it. Fail-open: no Valkey client
(`REDIS_URL` unset), an error, or a call slower than 250 ms means no mark and no hold, one warning
(`module: "session-supersede"`, `operation`, `reason`); the refresh and validation arms of a read in
flight are then exposed again, as before this change. Web reaches Valkey already (rate limits): no
new boot dependency. Guards: `src/app/api/auth/[...nextauth]/__tests__/session-supersede-hold.test.ts`
and the `supersede-mark.test.ts` cells of switch-org, change-password and onboarding.

**A cookie replayed after a complete sign-out names no user (CHAOS-14892).** Sign-out revokes the
Ops session and clears this browser's cookie, but a copy of the JWT cookie stays valid to its own
expiry. So the revoke route (`/api/auth/revoke-session`), after the Ops logout answered 200, marks the
ended session: a Valkey key `web:session-ended:` + sha256 of the access token's `sid` claim, `EX` `ENDED_TTL_SECONDS`
(7 days + 60 s: the copy's refresh token idle life, ops at the prod pin d27b038f9293 `internal/auth/sessionrule/sessionrule.go:22`, plus 60 s; it is never less than the 15 min validation backoff cap plus one 60 s validation interval; `src/lib/sessionTiming.ts`; `src/lib/sessionEnded.ts`; never the raw id, and apart from the 14884 supersede hold). Every session
read (`GET /api/auth/session`, the proxy read, and a server read: `auth()` with no request, `requireSession`
and the RSC guards, CHAOS-14947) and every update (`POST /api/auth/session`, the
public `update()` call, which an old cookie with its csrf token can reach) checks it; a marked session
serves no session and clears the cookie (a server read cannot write a cookie: it only names no user, and the
next proxied or HTTP read clears it). A sign-in is not checked. After the mark the periodic validation ends a replay: a read in which the backend
refuses the session (`user_invalid`, `refresh_failed`) names no user and keeps its error for the
sign-in redirect; its cookie is NOT cleared but rewritten as a dead token (no Ops tokens), which no
later read can revive (no refresh or validation without tokens), and a refusal is also kept server-side by the session id
(CHAOS-14956, below), so an older copy of the cookie (a write that lands later, a server read that could not write) is
refused too; only a new sign-in or a sealed handoff replaces it. An impersonation start handoff that go-api did not confirm never replaces the refused
session's error, so it cannot revive it; a validation refusal also drops a held delegated token. A cookie that holds a delegated
token with no usable administrator credential (no live access token and no refresh token) ends at its next read, and a supersede-held read (CHAOS-14884) that ends a delegation
answers with its own session, never the held copy's delegated token. One gate serves a delegated (impersonation)
bearer: only while the administrator's own bearer is live and the session has no error; a status read that refuses the
administrator bearer (401) ends an impersonating session as a validation refusal does, and a status read refused by policy
(403) ends only the delegation and keeps the administrator session. The cookie stays because the org switch's confirm (CHAOS-14882) must be able to
apply its handoff over a session that a stale read refused. A transient refresh error (5xx, network, 429) keeps the user. This holds in the impersonation step too (CHAOS-14962): when the delegated token and the administrator access token have both run out, a transient refresh answer keeps the delegation and the refresh token, serves no bearer (`refresh_unavailable` / `refresh_rate_limited` with the refresh back-off) and the read after the back-off retries; only a terminal refusal ends the session (`refresh_failed`). A supersede-held read answers with its own token unless both copies pass the gate, and the administrator bearer is live only until the earlier of its signed exp and the stored expiry (the impersonation step's refresh lead reads the same expiry, with the token's own refresh skew); a held read keeps both copies and picks one with the same single clock reading at the serve that the gate uses (the gate never reads a time before the serve). The bound (CHAOS-14948): the mark lives longer than anything that can still serve a copy. A replayed cookie was
last validated at or before the sign-out; its next due check comes within the validation interval (60 s, plus
the 60 s per-process memo), or, while validation backs off after transient answers, by the backoff cap (15 min,
the jitter never passes it). After the copy's access token dies, a transient refresh answer (5xx, 429, a call
failure) keeps its refresh token and names the user, so the mark lasts the refresh token's idle life (7 days, which
cannot roll after a sign-out) plus 60 s. Until a refusal, the mark refuses the copy. Only the signed-out session is marked: another device's cookie (a sign-out everywhere ended its
session too) ends through that validation, so it is served for at most 60 s after its last check. The
sid is the claim of the access token in the server-sealed cookie (decoded, as for the 14884 hold); no
access token or no claim marks nothing, with one warning. Known gap: with Valkey down (no client, an
error, or a call slower than 250 ms) a replay inside the first validation interval still names the
user, as before; one warning per process per minute (`module: "session-ended"`), whose `unavailable_checks`
counts the unknown checks since the previous warning (itself included). Guards: `src/app/api/auth/[...nextauth]/__tests__/session-ended.test.ts`,
`src/app/api/auth/[...nextauth]/__tests__/session-ended-server-read.test.ts`,
`src/app/api/auth/revoke-session/__tests__/ended-mark.test.ts`, `tests/live/auth-session-live.spec.ts`.

**A refusal is kept server-side (CHAOS-14956).** A refusal lived only in the cookie that the refusing read wrote, so an
older copy of the cookie could come back: a concurrent update that lands last (an impersonation start handoff answered
503 keeps Auth.js's Set-Cookie of the pre-refusal cookie), or a server read (`auth()` with no request: the organizations
route, `requireSession`, the RSC guards) that cannot write a cookie at all. A copy whose next validation got a transient
answer (backoff up to 15 min) was then served again, with its delegated bearer when it impersonated. Now the read in which
the backend refuses the session marks it before it answers: a Valkey key `web:session-refused:` + sha256 of the
administrator access token's `sid` claim (never the raw id, never the delegated token's), `EX` = min(`ENDED_TTL_SECONDS`,
the access token's remaining signed life + 15 min); with no `exp` claim, or an `exp` already past, 15 min
(`refusedTtlSeconds`, `src/lib/sessionTiming.ts`; `src/lib/sessionRefused.ts`), read from the clock when the `SET` goes
out. The `SET` goes out only on a ready Valkey connection: a command issued while the client connects or reconnects would
wait in the offline queue and create the mark after the write failed open. Two reads write it: a validation
refusal (`user_invalid`: a 2xx with `valid: false`, or 401 / 403; only the read that made the call, `authValidationMemo.ts`)
and a status read 401 of an impersonating session (`auth.ts`). A status 401 refuses the bearer that was sent: a read
of another session of the same superuser that joined the shared status read reads again with its own bearer
(`impersonationStatusMemo.ts`). Every session read and update that checks the sign-out
mark (the same guard, the two checks run in parallel) refuses a cookie of a marked sid as the refusing read did: no tokens,
`user_invalid`, the delegation dropped and the start handoff floor moved; the cookie is rewritten as the dead token, never
cleared, so the org switch's confirm (CHAOS-14882) still applies its handoff over it. The dead token keeps the refused
credential's `sid`, so the 14884 hold asks that session, never an older `sid` the cookie kept. A pair handoff
(`activeOrg`, `onboardComplete`) installed over a refused cookie clears its `user_invalid`; the installed pair's own
`sid` is then asked, before any Ops call or session answer uses it, and a marked one is refused the same way. The sealed
pair's destination `sid` is asked first, before the impersonation step's refresh or stop calls Ops: a marked one ends the
session at once (dead token, delegation dropped), so no refresh outcome of that read replaces the refusal. A sign-in is not checked, and a dead
token (no access token, no sid) makes no Valkey call. In-process backstop: the validation memo keeps a refused access token
as refused until its signed `exp` (1 h when it has none). Not marked: `refresh_failed` (out of scope: a copy with a
spent refresh token is refused by auth-service again, and a transient refresh answer drops the access token, so no bearer
is served) and a delegation ended for want of an administrator credential (local, decided the same way on every copy). A
backend refusal by a misrouted 401 is now sticky for that session id until the mark ends. Fail open, as the sign-out mark
(D6465): with Valkey down (no client, an error, or a call slower than 250 ms) nothing is marked or checked and a copy
behaves as before; one warning per process per minute (`module: "session-refused"`, `unavailable_checks`). Guards:
`src/app/api/auth/[...nextauth]/__tests__/session-handoff-terminal.test.ts` (2T-RED, 2T-W2, 2T-ORG, SH-401, ONB-REF,
PAIR-REF, PAIR-REF-EARLY), `src/app/api/auth/[...nextauth]/__tests__/session-supersede-hold.test.ts` (HOLD-REF),
`src/app/api/auth/organizations/__tests__/refused-session.test.ts`, `src/lib/__tests__/sessionRefused.test.ts`.

A client component that needs an authenticated Ops call uses a server action or a route handler,
never the session token; that handler serves named fields or a fixed error, never the Ops body as
it came. Guards: `src/app/api/auth/[...nextauth]/__tests__/route.test.ts` and
`src/lib/__tests__/auth-session-handoff.test.ts` (real Auth.js handlers),
`src/lib/__tests__/noOpsTokenInClientCode.test.ts` (source scan) and
`tests/session-token-boundary.production.spec.ts` (production build, served bytes).

## User Journeys

All supported **authentication** journeys documented below. Each includes a Mermaid diagram and test coverage annotations showing where the journey is verified.

> For non-auth journeys (onboarding, admin, user, platform admin), see the [E2E Test Journey Specs](testing/e2e-specs/README.md) (test-coverage maps). For narrative product walkthroughs, see the end-user [User Journeys](user-journeys/README.md).

### Authentication

#### Registration

New user creates an account. Backend auto-creates user, organization, and owner membership in a single transaction.

```mermaid
sequenceDiagram
    participant U as User
    participant SF as SignupForm
    participant R as Backend /register
    participant DB as PostgreSQL
    participant E as Email Service
    participant SI as /auth/signin

    U->>SF: Fill name, email, password, confirm password
    SF->>SF: Client-side validation (password match, length)
    SF->>R: POST /register {email, password, full_name, org_name?}
    R->>R: validate_password (length, digits)
    R->>DB: Check duplicate email (case-insensitive)
    R->>DB: INSERT User (is_verified=false)
    R->>DB: INSERT Organization (tier="community")
    R->>DB: INSERT Membership (role="owner")
    R->>DB: Create verification token
    R->>DB: COMMIT
    R->>E: Send verification email (async, best-effort)
    R-->>SF: 201 {user_id, org_id}
    SF->>SI: Redirect to /auth/signin?registered=true
    SI-->>U: Show "Account created successfully" banner
```

**Rate limit:** 3 registrations per hour per IP.

| Test Layer          | File                                         | What is verified                                                           |
| ------------------- | -------------------------------------------- | -------------------------------------------------------------------------- |
| Backend unit        | `tests/api/auth/test_register.py`            | 201 response, DB records, duplicate rejection, password policy, email send |
| Backend unit        | `tests/api/auth/test_email_normalization.py` | Case-insensitive duplicate detection                                       |
| Backend integration | `tests/api/test_new_user_journey.py`         | Register creates user+org+membership                                       |

> **Note:** Backend test references (Python/pytest paths like `tests/api/...`) are in the [`dev-health-ops`](https://github.com/chrisgeo/dev-health-ops) repository, not this repo.
> | Frontend unit | `src/components/auth/SignupForm.test.tsx` | Form rendering, validation, redirect, error handling |
> | Frontend E2E | `tests/auth-signup.spec.ts` | Full form submission, mismatch/short password, duplicate email |
> | Frontend E2E | `tests/account-creation-journey.spec.ts` (step 1) | Signup redirects with banner |
> | Live E2E | `tests/live/onboarding-ui.spec.ts` | Full signup flow against real backend |

#### Email Verification

User clicks the verification link from their inbox. Backend validates the token and marks the user as verified.

```mermaid
sequenceDiagram
    participant U as User
    participant E as Verification Email
    participant V as Backend /verify
    participant DB as PostgreSQL
    participant SI as /auth/signin

    U->>E: Click verification link
    E->>V: GET /verify?token=xxx
    V->>DB: Validate token (not expired)
    V->>DB: SET is_verified=true
    V->>DB: COMMIT
    V-->>U: 200 {verified: true}
```

Resend flow: `POST /resend-verification` creates a new token and resends. Returns a generic message regardless of account existence (anti-enumeration).

| Test Layer   | File                                                    | What is verified                                                  |
| ------------ | ------------------------------------------------------- | ----------------------------------------------------------------- |
| Backend unit | `tests/api/auth/test_email_verification_enforcement.py` | Token validation, user marked verified, resend always returns 200 |

#### Login (Happy Path)

Verified user submits credentials. Backend validates password, resolves org membership, returns tokens.

```mermaid
sequenceDiagram
    participant U as User
    participant LF as LoginForm
    participant NA as NextAuth authorize
    participant L as Backend /login
    participant S as NextAuth session
    participant C as callbackUrl
    participant D as /dashboard
    participant O as /auth/onboard

    U->>LF: Submit email + password
    LF->>NA: signIn("credentials", {redirect: false})
    NA->>L: POST /login {email, password}
    L->>L: check_lockout, bcrypt verify
    L-->>NA: LoginResponse {access_token, refresh_token, needs_onboarding, user}
    NA->>S: Create session/JWT with backend token
    alt needs_onboarding is true
        LF->>O: hard-navigate to /auth/onboard
    else safe callbackUrl is present
        LF->>C: hard-navigate to callbackUrl
    else
        LF->>D: hard-navigate to /dashboard
    end
```

| Test Layer          | File                                                    | What is verified                           |
| ------------------- | ------------------------------------------------------- | ------------------------------------------ |
| Backend unit        | `tests/api/auth/test_email_normalization.py`            | Case-insensitive lookup                    |
| Backend unit        | `tests/api/auth/test_email_verification_enforcement.py` | Verified user can login                    |
| Backend integration | `tests/api/test_new_user_journey.py`                    | Register then login returns tokens         |
| Frontend unit       | `src/components/auth/LoginForm.test.tsx`                | Dashboard/callbackUrl redirect on success  |
| Frontend unit       | `src/components/auth/SocialLoginButtons.test.tsx`       | Provider sign-in preserves callbackUrl     |
| Frontend unit       | `src/app/(auth)/auth/signin/page.test.tsx`              | Sign-in page threads callbackUrl into form |
| Frontend E2E        | `tests/auth-signin.spec.ts`                             | Form, errors, protected-route return       |
| Frontend E2E        | `tests/account-creation-journey.spec.ts` (step 2-3)     | Login then onboard then dashboard          |
| Live E2E            | `tests/live/onboarding-ui.spec.ts`                      | Login with verified user reaches dashboard |

#### Login (Unverified Email)

User has valid credentials but has not verified their email.

```mermaid
sequenceDiagram
    participant U as User
    participant LF as LoginForm
    participant NA as NextAuth authorize
    participant L as Backend /login
    participant ERR as EmailVerificationRequired

    U->>LF: Submit credentials
    LF->>NA: signIn("credentials", {redirect: false})
    NA->>L: POST /login
    L-->>NA: 200 {status: "email_verification_required", email, message}
    NA->>ERR: Throw EmailVerificationRequired (code="email_verification_required")
    ERR-->>LF: signIn returns {code: "email_verification_required"}
    LF-->>U: Show amber "Please verify your email" banner
```

The backend returns HTTP 200 (not 401) with `status: "email_verification_required"`. The frontend `EmailVerificationRequired` class extends `CredentialsSignin` with `code = "email_verification_required"`. `LoginForm` checks `result.code` and renders the amber banner instead of an error toast.

| Test Layer    | File                                                    | What is verified                                          |
| ------------- | ------------------------------------------------------- | --------------------------------------------------------- |
| Backend unit  | `tests/api/auth/test_email_verification_enforcement.py` | Unverified local user gets verification required response |
| Backend unit  | `tests/api/auth/test_email_verification_enforcement.py` | OAuth user bypasses verification                          |
| Frontend unit | `src/components/auth/LoginForm.test.tsx`                | Banner shown for verification code                        |

#### Login (Invalid Credentials / Account Lockout)

Password mismatch, nonexistent user, or disabled account. Constant-time comparison using `DUMMY_PASSWORD_HASH` prevents timing attacks.

```mermaid
sequenceDiagram
    participant U as User
    participant LF as LoginForm
    participant NA as NextAuth authorize
    participant L as Backend /login

    U->>LF: Submit credentials
    LF->>NA: signIn("credentials", {redirect: false})
    NA->>L: POST /login
    alt account locked (too many failures)
        L-->>NA: 429 {retry_after_seconds}
    else invalid credentials
        L->>L: record_failed_attempt
        L-->>NA: 401 "Invalid credentials"
    end
    NA-->>LF: signIn returns {error: "CredentialsSignin"}
    LF-->>U: Show "Invalid email or password" toast
```

| Test Layer    | File                                         | What is verified                 |
| ------------- | -------------------------------------------- | -------------------------------- |
| Backend unit  | `tests/api/auth/test_email_normalization.py` | Nonexistent user returns 401     |
| Frontend unit | `src/components/auth/LoginForm.test.tsx`     | Error toast on CredentialsSignin |
| Frontend E2E  | `tests/auth-signin.spec.ts`                  | Error toast on failed login      |

#### Password Reset

Two-step flow: request reset email, then submit new password with token.

```mermaid
flowchart TD
    A[User submits email] -->|POST /forgot-password| B[Backend]
    B --> C{User exists?}
    C -->|No| D[Return generic message]
    C -->|Yes| E[Create reset token + send email]
    E --> D
    D --> F[User clicks email link]
    F -->|POST /reset-password| G{Token valid?}
    G -->|No| H[400 Invalid/expired]
    G -->|Yes| I[Update password hash]
    I --> J[Redirect to /auth/signin]
```

Anti-enumeration: `POST /forgot-password` always returns the same message regardless of whether the account exists.

| Test Layer   | File                                    | What is verified                                                                             |
| ------------ | --------------------------------------- | -------------------------------------------------------------------------------------------- |
| Backend unit | `tests/api/auth/test_password_reset.py` | Token creation, password update, expired token rejection, generic response for unknown email |

**Gap:** No frontend E2E tests for forgot-password or reset-password pages.

### Onboarding

#### Workspace Creation (create_org)

For users without an organization membership. Typically occurs after invite-based registration where the user was not auto-assigned to an org.

```mermaid
sequenceDiagram
    participant U as User
    participant RS as requireSession guard
    participant O as /auth/onboard
    participant OF as OnboardForm
    participant B as Backend /auth/onboard
    participant S as NextAuth session
    participant D as /dashboard

    U->>RS: Access any (app) route
    RS->>RS: Check needs_onboarding
    RS->>O: Redirect to /auth/onboard
    participant A as createWorkspace (server action)

    U->>OF: Enter organization name
    OF->>A: createWorkspace(org_name)
    A->>B: POST /auth/onboard {action: "create_org", org_name} (session bearer)
    B->>B: Create Organization + Membership (role=owner)
    B-->>A: OnboardResponse {tokens, org_id, org_name, role}
    A-->>OF: {ok, orgId, sessionHandoff} (pair sealed, unreadable to the page)
    OF->>S: session.update({sessionHandoff})
    S->>D: Redirect to /dashboard
```

| Test Layer    | File                                              | What is verified                                                   |
| ------------- | ------------------------------------------------- | ------------------------------------------------------------------ |
| Backend unit  | `tests/test_onboarding.py`                        | Org creation, token return, already-onboarded rejection            |
| Frontend unit | `src/components/auth/OnboardForm.test.tsx`        | Form submission, redirect, error handling                          |
| Frontend unit | `src/lib/onboarding/__tests__/actions.test.ts`    | Server action: bearer, session write, no token in the result       |
| Frontend E2E  | `tests/auth-onboard.spec.ts`                      | Form renders, creates workspace, blank name fallback               |
| Frontend E2E  | `tests/account-creation-journey.spec.ts` (step 3) | Login -> onboard -> dashboard                                      |
| Live E2E      | `tests/live/journey.spec.ts`                      | POST /onboard with org_name, re-login shows needs_onboarding=false |

#### Join Organization (join_org)

User joins an existing organization via invite code during onboarding.

```mermaid
sequenceDiagram
    participant U as User
    participant OF as OnboardForm
    participant B as Backend /auth/onboard
    participant DB as PostgreSQL

    U->>OF: Enter invite code
    OF->>B: POST /auth/onboard {action: "join_org", invite_code}
    B->>DB: validate_org_invite(invite_code)
    B->>DB: accept_org_invite -> INSERT Membership
    B-->>OF: OnboardResponse {tokens, org_id, org_name, role}
```

| Test Layer   | File                                 | What is verified                       |
| ------------ | ------------------------------------ | -------------------------------------- |
| Backend unit | `tests/test_onboarding.py`           | Authentication required for onboard    |
| Backend unit | `tests/api/auth/test_invite_flow.py` | Invite validation, membership creation |

### Organization Invitations

#### Invite Lifecycle (Create -> Accept)

Admin creates an invite; invited user accepts it to join the organization. The email links the
web page `/accept-invite?token=…` (CHAOS-14917). The page is public, so a signed-out invitee sees
sign-in and sign-up links that carry the invite back as `callbackUrl`; a user who still needs
onboarding goes to that callback, not to `/auth/onboard`. The page calls nothing when it loads. On
"Accept invite" the `acceptInvite` server action (`src/lib/onboarding/acceptInvite.ts`) sends the
token with the session token, seals the new org's token pair as an `activeOrg` handoff, marks the
old session superseded, and the page applies the handoff and opens `/dashboard`.

```mermaid
sequenceDiagram
    participant A as Admin
    participant API as Backend /admin/invites
    participant DB as PostgreSQL
    participant E as Email Service
    participant U as Invited User
    participant P as Web /accept-invite + acceptInvite (server action)
    participant AI as Backend /accept-invite

    A->>API: POST create invite {email, role}
    API->>DB: INSERT Invite
    API->>E: Send invite email
    API-->>A: 201 Invite created
    U->>P: open link, sign in, click "Accept invite"
    P->>AI: POST /api/v1/auth/accept-invite {token} + Bearer
    AI->>DB: validate_org_invite(token)
    AI->>DB: INSERT Membership
    AI-->>P: {tokens, org_id, role}
    P-->>U: sealed activeOrg handoff -> session update -> /dashboard
```

The server action is the only way to accept on the web host: the proxy answers 404 to go-api's
`/api/v1/auth/accept-invite` in every spelling that routes to it (case, repeated or trailing
slashes, percent escapes, dot segments, sub-paths), so another site cannot make a signed-in browser
accept an invite. Every auth exit of the flow keeps the invite as `callbackUrl`: the card links,
the header's Sign In and Get started, sign-in with onboarding still to do, and the sign-in redirect of
a refused OAuth callback. Only a same-origin `/accept-invite` path that passes
`safePostLoginRedirect` is carried. The invite page, and a sign-in or sign-up URL whose callback is
the invite, answer `Referrer-Policy: no-referrer`.

The page shows one fixed text per refusal. The backend answers an expired, used or revoked invite
with the same 400 "Invalid or expired invite", so all three show the expired text.

| Backend answer                                      | Page text                                                                |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| 400 "Invalid or expired invite"                     | This invite expired. Ask for a new one.                                  |
| 400 "User is already a member of this organization" | This invite was already used.                                            |
| 403 `invite_email_mismatch`                         | This invite is for a different email address. Sign in with that address. |
| 403 `invite_email_unverified`                       | Verify your email address, then open the invite link again.              |
| 404, 422, or no token in the link                   | This invite link does not work. Ask for a new one.                       |
| 401 (no session, or the session ended)              | Sign in or create an account to accept this invite.                      |
| Any other answer, or no answer                      | We could not accept the invite. Try again.                               |

| Test Layer    | File                                                                                                                                                                   | What is verified                                                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Backend unit  | `tests/api/auth/test_invite_flow.py`                                                                                                                                   | Admin can create (member cannot), accept creates membership, expired token rejected, duplicate invite rejected, already-member error |
| Frontend unit | `src/app/(auth)/accept-invite/__tests__/page.test.tsx`, `src/components/auth/__tests__/AcceptInviteForm.test.tsx`, `src/lib/onboarding/__tests__/acceptInvite.test.ts` | Page states, no backend call on load, click-to-accept, refusal texts, sealed handoff, superseded mark                                |

**Gap:** No frontend E2E test for invite acceptance.

### Impersonation

Superuser "Login as User" functionality for debugging and support.

What an impersonating session sees and may not do, and the `AUTHZ_PLATFORM_UI` switch: [auth-impersonation.md](auth-impersonation.md).

```mermaid
sequenceDiagram
    participant SA as Superuser
    participant API as Backend /admin/impersonate
    participant DB as PostgreSQL
    participant UI as ImpersonationBanner

    SA->>API: POST /admin/impersonate {target_user_id}
    API->>DB: Validate target exists, is not superuser
    API->>DB: Create impersonation session
    API-->>SA: {status: "active", target_user, expires_at}
    SA->>UI: Session shows impersonator context
    UI-->>SA: Amber banner "Viewing as [user]"
    SA->>API: POST /admin/impersonate/stop
    API->>DB: Mark session ended
    API-->>SA: {status: "stopped"}
```

| Test Layer    | File                                              | What is verified                                                                                                                                      |
| ------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Backend unit  | `tests/api/admin/test_impersonation_endpoints.py` | Start/stop/status lifecycle, target-not-found, superuser-to-superuser blocked, self-impersonation blocked, non-superuser rejected, cache invalidation |
| Frontend unit | `src/lib/__tests__/access-matrix.test.ts`         | RBAC guards under impersonated sessions, tier gating for impersonated org                                                                             |
| Live E2E      | `tests/live/impersonation.spec.ts`                | Full lifecycle: start -> status -> stop, superuser-to-superuser 403, unauthenticated rejection                                                        |

### SSO (SAML / OIDC)

Enterprise SSO signs a user in through an identity provider (IdP) that an organization administrator set up on auth-service. It is dark: every route below answers 404 and makes no backend call until `AUTH_SSO_ENABLED` is `true` or `1`. The backend aggregates `oidc` and `saml` must be on too.

There is no provider lookup for a signed-out visitor. An administrator shares the provider id, and the user opens a deep link. The sign-in page has no form for the id:

- `/auth/sso/oidc/<providerId>` starts OIDC.
- `/auth/sso/saml/<providerId>` starts SAML.
- `?callbackUrl=/some/path` is optional: it is kept only if `safePostLoginRedirect` accepts it, and rides in the `sso_return` cookie.

```mermaid
flowchart TD
    U[User opens the shared link] --> ST[Web start route: asks auth-service]
    ST -->|OIDC authorize / SAML initiate| IDP[Redirect to the IdP]
    IDP -->|OIDC: GET code + state| CB["/api/v1/auth/oidc/&lt;id&gt;/callback"]
    IDP -->|SAML: form POST| ACS["/api/v1/auth/saml/&lt;id&gt;/acs"]
    CB --> C[Web completes on auth-service, server side]
    ACS --> C
    C -->|member, eddsa token, org matches claim| T[Seal a 60 s ticket, sign in through the sso provider]
    T --> D[303 to sso_return or /dashboard]
    C -->|refused| E["303 to /auth/signin?error=sso_*"]
```

How it holds together:

- **Paths and cookies.** The backend binds its login cookies to exact paths of the web origin: the OIDC nonce cookie to `/api/v1/auth/oidc/<id>/callback`, the SAML binding cookie to the ACS path `/api/v1/auth/saml/<id>/acs` (SameSite=None). Web serves those two paths, so the exact redirect URI is `https://<web origin>/api/v1/auth/oidc/<id>/callback`, and a provider's `sp_acs_url` must be the web ACS. `proxy.ts` keeps both paths with Next instead of rewriting them to Ops. Only the login-nonce cookie of the protocol goes to the backend (the SAML ACS forwards the binding cookie only); the Auth.js session cookie and every other cookie never do. Only the login-nonce cookies of the backend answer come back to the browser.
- **`sso_return`.** The return target is stored at start (HttpOnly, Secure, bound to the callback or ACS path, 10 minutes; SameSite=None for SAML, Lax for OIDC), read through `safePostLoginRedirect` at completion, and cleared on every outcome.
- **Tokens stay on the server.** The route calls `completeOidc` or `completeSaml` (`src/lib/authSso.ts`), seals the session with `sealSsoTicket` and signs in through the `sso` Credentials provider (`src/lib/auth.ts`). The ticket is encrypted, bound to the user id and lives 60 seconds. Under eddsa the answer's org must equal the org in the verified access token.
- **Refusals.** The browser gets a 303 to `/auth/signin?error=<code>` and no Auth.js session. A 403 is a non-member only when the body carries `detail.reason = "membership_required"`; web reads only `reason`. Codes: `sso_not_member`, `sso_identity_conflict` (409), `sso_not_licensed` (402), `sso_unavailable` (5xx, a thrown call, a refused token class), `sso_failed` (anything else, including an IdP error, a missing code or state, a missing SAMLResponse, or a failed sign-in).
- **Rate limit.** The two callbacks have their own namespace, `auth-sso-callback`: 60 requests per 15 minutes per client key (method, route shape and client IP key, like the other `auth-*` namespaces), fail closed. A sign-in makes one call; 60 fits a shared corporate egress address that the 20 of `auth-other` would not, and it still cuts off a guesser.
- **Not covered here.** Per-org OAuth SSO and provider discovery are out of scope. The live browser journey against an IdP stub is CHAOS-10886.

| Test Layer    | File                                                                                 | What is verified                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Frontend unit | `src/lib/__tests__/authSso.*.test.ts`, `src/lib/__tests__/auth-sso-provider.test.ts` | Wire calls, refusal mapping (`reason` only), cookie filter, eddsa-only completion, sealed ticket and `sso` provider               |
| Frontend unit | `src/app/(auth)/auth/sso/**/__tests__/route.test.ts`                                 | Start routes: exact redirect URI, relayed nonce cookie, validated `sso_return`, switch off = 404                                  |
| Frontend unit | `src/app/api/v1/auth/{oidc,saml}/**/__tests__/route.test.ts`                         | Callback and ACS: forwarded cookies, sign-in and refusals, `sso_return` read and cleared, no session on refusal, switch off = 404 |
| Frontend unit | `src/lib/__tests__/proxy.test.ts`                                                    | Public start paths, callbacks kept with Next, `auth-sso-callback` limit                                                           |
| Frontend unit | `ci/__tests__/sso_route_rows.test.ts`, `ci/gate_web_auth_profiles.ts`                | Route discovery at the exact paths, one profile row per route                                                                     |

### RBAC & Access Control

Role-based access control enforced at both route layout and API levels.

```mermaid
flowchart TD
    R[Request] --> RS{requireSession}
    RS -->|No session| SI[/auth/signin]
    RS -->|needs_onboarding| OB[/auth/onboard]
    RS -->|Valid session| RR{Route group?}
    RR -->|"(app)"| APP[App pages]
    RR -->|"(app)/org/admin"| RG{requireRole admin/owner}
    RR -->|"(app)/superadmin"| SU{requireSuperuser}
    RG -->|Denied| DASH[/dashboard]
    RG -->|Allowed| ADMIN[Admin pages]
    SU -->|Denied| DASH
    SU -->|is_superuser=true| SADMIN[Superadmin pages]
```

| Test Layer    | File                                      | What is verified                                                                                                              |
| ------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Frontend unit | `src/lib/__tests__/auth.test.ts`          | Session redirect, onboard redirect, valid session passthrough                                                                 |
| Frontend unit | `src/lib/__tests__/access-matrix.test.ts` | Full RBAC matrix: 6 personas x 3 gates, tier feature gating (community/team/enterprise), superuser bypass, impersonation RBAC |
| Frontend E2E  | `tests/admin.spec.ts`                     | Admin redirect for unauthenticated users                                                                                      |
| Live E2E      | `tests/live/pages.spec.ts`                | Dashboard and work page redirect to signin                                                                                    |

### Admin Portal Setup

After authentication, admin users configure integrations, sync, teams, and identities.

#### Full Account Setup Journey

```mermaid
sequenceDiagram
    participant U as Admin User
    participant INT as /admin/integrations
    participant SYNC as /admin/sync
    participant TEAM as /admin/teams
    participant ID as /admin/identities
    participant B as Backend API

    U->>INT: Configure GitHub integration (token, org, repos)
    INT->>B: POST /admin/credentials
    B-->>INT: 200 Credential stored
    U->>SYNC: Create sync config (provider, targets)
    SYNC->>B: POST /admin/sync-configs
    B-->>SYNC: 201 Config created
    U->>SYNC: Trigger sync
    SYNC->>B: POST /admin/sync-configs/:id/trigger
    B-->>SYNC: 202 Triggered
    U->>TEAM: Create team (team_id, name, repo_patterns)
    TEAM->>B: POST /admin/teams
    B-->>TEAM: 200 Team created
    U->>ID: Create identity mapping (canonical_id, provider_identities)
    ID->>B: POST /admin/identities
    B-->>ID: 200 Identity created
```

| Test Layer          | File                                                 | What is verified                                                                    |
| ------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Backend integration | `tests/api/test_new_user_journey.py`                 | Register -> login -> create credential -> create sync config -> trigger sync        |
| Backend integration | `tests/api/test_new_user_journey.py`                 | Register -> create identity -> create team                                          |
| Backend unit        | `tests/api/admin/test_sync_configs.py`               | CRUD, trigger, job listing                                                          |
| Backend unit        | `tests/api/admin/test_teams.py`                      | CRUD, import, Celery sync trigger                                                   |
| Backend unit        | `tests/api/admin/test_identities.py`                 | CRUD, active/inactive filtering                                                     |
| Backend unit        | `tests/test_admin_credentials.py`                    | CRUD, test connection, inline persist                                               |
| Frontend E2E        | `tests/account-creation-journey.spec.ts` (steps 4-7) | GitHub integration -> sync config -> team -> identity                               |
| Frontend E2E        | `tests/admin-integrations.spec.ts`                   | GitHub/GitLab/Jira/Linear forms, save, test connection                              |
| Frontend E2E        | `tests/admin-sync.spec.ts`                           | Form rendering, provider filtering, target checkboxes                               |
| Frontend E2E        | `tests/admin-teams.spec.ts`                          | Create team, validation, cancel                                                     |
| Frontend E2E        | `tests/admin-identities.spec.ts`                     | Create identity, provider identity rows                                             |
| Frontend unit       | `src/lib/admin/__tests__/server.test.ts`             | Server actions for credentials, users, audit logs, IP allowlist, retention          |
| Live E2E            | `tests/live/journey.spec.ts`                         | Full API journey: register -> login -> credential -> sync config -> trigger -> jobs |

### Unauthenticated Access

Public pages are accessible without authentication. Protected pages redirect to signin.

```mermaid
flowchart TD
    U[Unauthenticated User] -->|"/"| M[Marketing landing page]
    U -->|"/dashboard"| SI1[Redirect -> /auth/signin]
    U -->|"/work"| SI2[Redirect -> /auth/signin]
    U -->|"/org/admin/*"| SI3[Redirect -> /auth/signin]
    U -->|"/auth/signin"| LF[Login form]
    U -->|"/auth/signup"| SF[Signup form]
    U -->|"/auth/onboard"| SI4[Redirect -> /auth/signin]
```

| Test Layer   | File                         | What is verified                                             |
| ------------ | ---------------------------- | ------------------------------------------------------------ |
| Frontend E2E | `tests/auth-onboard.spec.ts` | Unauthenticated onboard access redirects to signin           |
| Live E2E     | `tests/live/pages.spec.ts`   | Marketing page accessible, dashboard/work redirect to signin |

### Enterprise Features

Enterprise-tier features with tier-based gating.

| Feature             | Backend Tests                                                                      | Frontend Tests                                                             |
| ------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| IP Allowlisting     | `tests/api/admin/test_ip_allowlist.py` - CRUD, CIDR validation, IP check           | `src/lib/admin/__tests__/server.test.ts` - server actions                  |
| Retention Policies  | `tests/api/admin/test_retention.py` - CRUD, execution, resource types              | `src/lib/admin/__tests__/server.test.ts` - server actions                  |
| Audit Logging       | `tests/api/admin/test_impersonation_endpoints.py` - audit entries on impersonation | `src/lib/admin/__tests__/server.test.ts` - list/get/filter                 |
| Tier Feature Gating | `tests/test_community_features.py` - community denies enterprise features          | `src/lib/__tests__/access-matrix.test.ts` - sidebar filtering, UpgradeGate |

### Token Lifecycle

#### Token Refresh

```mermaid
sequenceDiagram
    participant C as Client
    participant R as Backend /refresh
    participant DB as PostgreSQL

    C->>R: POST /refresh {refresh_token}
    R->>R: Validate refresh token JWT
    R->>DB: find_by_hash(jti)
    alt token revoked (reuse detected)
        R->>DB: revoke_family(family_id)
        R-->>C: 401 "Refresh token reuse detected"
    end
    R->>DB: rotate_token(old_jti -> new_jti)
    R-->>C: 200 {access_token, refresh_token, user}
```

Refresh tokens are single-use with family-based reuse detection.

#### Session branch log lines

The web JWT callback refreshes the access token and validates the session against the backend. Every branch that takes a token away from a session, or keeps a session on a fallback, writes one `warn` line (`module: "auth-session"`, `src/lib/authSessionLog.ts`). Read these lines to find which branch ended a session.

| `branch`                  | `operation` | Backend answer                                                                                      | Effect on the session                                                                                   |
| ------------------------- | ----------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `refresh_failed`          | `refresh`   | 401                                                                                                 | Both tokens are removed; the user must sign in again                                                    |
| `refresh_unavailable`     | `refresh`   | any other answer that is not 200                                                                    | Access token removed; refresh token kept; retry later                                                   |
| `refresh_call_failed`     | `refresh`   | none (the call threw)                                                                               | Access token removed; refresh token kept; retry later                                                   |
| `refresh_no_access_token` | `refresh`   | 2xx with no access token in the body                                                                | Access token removed; no error is set                                                                   |
| `user_invalid`            | `validate`  | a 2xx with `valid: false`, or 401 / 403                                                             | Both tokens and any delegated token are removed; the session id is marked refused (Valkey, CHAOS-14956) |
| `validate_transient`      | `validate`  | any other answer: 404, 400, 422, 429, 5xx, a 2xx body without a boolean `valid` or that is not JSON | Session kept; validation retried after backoff                                                          |
| `validate_call_failed`    | `validate`  | none (the call threw)                                                                               | Session kept; validation retried after backoff                                                          |

Validation ends a session only on an answer that refuses it. The backend says "this user is no longer valid" in one way: HTTP 200 with `valid: false`. 401 and 403 also end the session, so that a refusal of the credentials never keeps one. Every other answer says nothing about the user — for example a 404 from a router that has no backend while a service restarts — and keeps both tokens; validation is retried after backoff (60 s base, 15 min cap). A successful refresh sets the validation failure count back to zero, so a new access token does not inherit the backoff of the one it replaces. The session is not kept without end: the access token expires on its own clock (60 minutes), and then the refresh path decides.

The validation memo and the impersonation status memo are one `Map` per process (`src/lib/processMemo.ts`, kept on `globalThis`), not one per bundle: the proxy, the page render and the route handlers share them, so within one server process one page load makes one validate call (two processes keep two memos). The refresh has no memo: the proxy, the page render and each route handler that see the same expired cookie each call the backend and each write a line, so one page load can produce several lines.

Each line carries only `operation`, `branch`, `status` (HTTP status of the backend answer), `errorName` (the `name` of a thrown error, for example `TypeError`; never its message) and `failures` (consecutive failures for that token). A token, a cookie, an e-mail address or text served by the backend is never logged, and a log line that fails never changes what happens to the session; `src/lib/__tests__/auth-session-branch-logs.test.ts` pins both the branch names and that rule.

#### Logout

```mermaid
sequenceDiagram
    participant C as Client
    participant L as Backend /logout
    participant DB as PostgreSQL

    C->>L: POST /logout {refresh_token} + Bearer JWT (optional)
    L->>DB: revoke_token(jti)
    L->>DB: emit_audit_log(LOGOUT)
    L-->>C: 200 {message: "Logout successful"}
```

## Test Coverage Summary

### Fully Covered Journeys

| Journey                    | Backend | Frontend Unit | Frontend E2E | Live E2E |
| -------------------------- | ------- | ------------- | ------------ | -------- |
| Registration               | ✅      | ✅            | ✅           | ✅       |
| Email Verification         | ✅      | —             | —            | —        |
| Login (happy path)         | ✅      | ✅            | ✅           | ✅       |
| Login (unverified)         | ✅      | ✅            | —            | —        |
| Login (invalid)            | ✅      | ✅            | ✅           | —        |
| Onboarding (create_org)    | ✅      | ✅            | ✅           | ✅       |
| Admin Setup (full journey) | ✅      | ✅            | ✅           | ✅       |
| RBAC / Access Matrix       | —       | ✅            | ✅           | ✅       |
| Impersonation              | ✅      | ✅            | —            | ✅       |
| SSO (SAML/OIDC)            | ✅      | ✅            | —            | —        |

### Coverage Gaps

| Journey                   | Missing Coverage                                                    | Priority |
| ------------------------- | ------------------------------------------------------------------- | -------- |
| Password Reset            | No frontend E2E tests for /forgot-password or /reset-password pages | Medium   |
| Email Verification        | No frontend E2E test for clicking verification link                 | Low      |
| Invite Accept             | No frontend E2E test for invite acceptance (unit tests only)        | Medium   |
| Session Expiry            | No tests for re-authentication after expired session                | Low      |
| Onboarding (join_org)     | No frontend E2E test for join via invite code                       | Medium   |
| Billing -> Feature Unlock | No integration test for upgrade -> pay -> feature unlocked          | Low      |

## Session Shape

The `session.user` object is extended beyond standard NextAuth fields:

```typescript
{
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
    is_superuser: boolean;
    permissions: string[];
    impersonator?: {
      id: string;
      name: string;
    };
  };
  expires: string;
}
```

JWT and session callbacks handle the mapping from backend response to this structure, including support for impersonation.

## Auth Guards

Server-side guards located in `src/lib/auth.ts`:

- `requireSession()`: Redirects to `/auth/signin` if no valid session exists.
- `requireRole(roles: string[])`: Verifies user has one of the required roles OR `is_superuser === true`. Redirects to `/dashboard` on failure.
- `requireSuperuser()`: Strict check for `is_superuser === true`. Redirects to `/dashboard` on failure.

## Proxy Integration

`src/proxy.ts` enforces authentication at the network level for API requests.

- **Enforcement**: Unauthenticated requests to non-`PUBLIC_PATHS` are redirected to `/auth/signin`.
- **Injection**: Automatically injects the `Authorization: Bearer <access_token>` header into outgoing API/GraphQL requests.
- **Next.js 16 Constraint**: `proxy.ts` and `middleware.ts` **cannot coexist**. The proxy handles both routing logic and header injection.

## Route Group Security

Security is enforced via layouts in specific route groups:

| Route Group         | Layout File                            | Guard Applied                                 |
| ------------------- | -------------------------------------- | --------------------------------------------- |
| `(app)`             | `src/app/(app)/layout.tsx`             | `requireSession()`                            |
| `(app)/org/admin`   | `src/app/(app)/org/admin/layout.tsx`   | `requireRole(["admin", "owner"])`             |
| `(app)/superadmin`  | `src/app/(app)/superadmin/layout.tsx`  | `requireSuperuser()`                          |
| `(app)/data-health` | `src/app/(app)/data-health/layout.tsx` | `requireRole(["admin", "owner", "operator"])` |
| `(auth)`            | `src/app/(auth)/layout.tsx`            | Public (No guard)                             |
| `(marketing)`       | `src/app/(marketing)/layout.tsx`       | Public (No guard)                             |

## Impersonation

Support for "Login as User" functionality:

- **Logic**: Handled via JWT/session callbacks that swap the active user context while preserving the original admin's identity in `impersonator`.
- **UI**: The `ImpersonationBanner` component renders at the top of the app when `session.user.impersonator` is present.

## Key Files

| File                                          | Purpose                                                                          |
| --------------------------------------------- | -------------------------------------------------------------------------------- |
| `src/lib/auth.ts`                             | NextAuth configuration and callbacks                                             |
| `src/proxy.ts`                                | Network-level auth enforcement and header injection                              |
| `src/lib/auth.ts` (guards)                    | Server-side redirect logic (`requireSession`, `requireRole`, `requireSuperuser`) |
| `src/components/auth/ImpersonationBanner.tsx` | UI indicator for active impersonation                                            |

## Environment Variables

Auth-related environment variables (see `.env.example` for full list):

| Variable           | Required      | Description                                                                                                                                                                                                                                                               |
| ------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH_SECRET`      | Production    | Secret used to sign/encrypt JWTs. Generate with `openssl rand -base64 32`. Auto-generated in dev.                                                                                                                                                                         |
| `AUTH_URL`         | Non-localhost | Full URL where the app is hosted (e.g., `https://app.example.com`). Required for CSRF origin validation in Docker, reverse proxy, or production environments. Without this, sign-in/sign-up fails with a "request origin validation" error. Auto-detected on `localhost`. |
| `BACKEND_URL`      | Always        | URL of the dev-health-ops backend API (default: `http://127.0.0.1:8000`).                                                                                                                                                                                                 |
| `AUTH_SSO_ENABLED` | No            | `true` or `1` turns on enterprise SSO sign-in (OIDC, SAML) through auth-service. Unset = off: no SSO call is made and the `sso` provider refuses every ticket.                                                                                                            |

### Troubleshooting: "request origin validation" error

If you see this error during sign-in or sign-up, Auth.js cannot match the request's `Origin` header against the expected URL. This happens when:

1. Running behind a reverse proxy (nginx, Caddy, etc.)
2. Running in Docker with port mapping
3. Deployed to production without `AUTH_URL` set

**Fix:** Set `AUTH_URL` to the publicly accessible URL of the app:

```bash
AUTH_URL=https://app.example.com  # production
AUTH_URL=http://localhost:3000     # local dev (usually auto-detected)
```

**Social sign-in** (CHAOS-10877): GitHub, Google and GitLab are built with `checks: ["pkce", "state"]`
in `src/lib/auth.ts`, so the authorization redirect carries a PKCE `code_challenge` with method `S256`
(D6131) and a `state` that the callback checks. The jwt callback sends the provider access token once
to `POST /api/v1/auth/social-login` (go-api proxy to auth-service) as `{provider, provider_access_token}`
and keeps nothing of it. A first sign-in creates the user and no org: the session has no `org_id` and
`needs_onboarding` is true until `create_org` in onboarding creates the org and the owner membership
(D6145 correction). Cells: `auth-social-exchange.test.ts`, `auth-social-pkce.test.ts`.
