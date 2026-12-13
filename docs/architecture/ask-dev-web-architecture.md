# Ask Dev in web: architecture and runbook

This page describes what is built on web main (`feb47ee5`), ask-dev as web pins it (`1ac10a3d`, `package.json:63`; every ask-dev path below was read at that commit), acr main (`07fb3202`), ops main (`9ec78010`) and deploy main (`df5c692d`) when it was last checked. It covers the data path, the deadline chain, the run lifecycle, the partition, the admission states, the gates, and the order to turn it on and off. Sibling pages: [Ask Dev in web](../ask-dev.md) (what the user sees) and [the thread seam](ask-dev-thread-seam.md) (the conversation store).

## Status

- **Built** on web main. The askdev-1 stack is set up for it (deploy values files, below); this page did not re-test askdev-1.
- **Stream on, browser client off in prod.** ACR serves the event stream in prod (CHAOS-11967). In the deploy repo, a test requires the flag as one literal `"true"` env entry in container `acr-api` of Deployment `dev-health-acr`, and none anywhere else (`tests/test-acr-prod-direct-browser.sh:31-34`). The browser client is configured only when `ACR_OAUTH_ISSUER` is set and the web origin (`AUTH_URL` or `NEXTAUTH_URL`) is set (`src/lib/acr/config.ts:193-200`; with the issuer alone the public config is empty); the code comments state that prod sets it only in the T13 roll (`src/lib/ask-dev/acr-browser-config.ts:23`, `src/lib/ask-dev/acr-transport/index.ts:32`). With it unset, Ask Dev is hidden: no nav row, launcher, panel, shortcut or palette entry (CHAOS-14918). Organization entitlements in prod (CHAOS-11968) are not done. No date is promised here.
- The askdev-1 values files in the deploy repo (`kiac/askdev-1/values/values.askdev-web-acr.yaml`) cite older pins than web main, so askdev-1 can lag what this page describes.

## Data path

The browser calls ACR directly with an ACR OAuth credential (`fcacr_` token). Web serves no data route for Ask Dev.

| Step                                                                                     | Where                                                                                                                                            |
| ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web mounts the one render, `AskDevChat`, from `@full-chaos/ask-dev/render` (CHAOS-12378) | `src/components/ask-dev/AskDevRender.tsx:4,23`, `AskDevPanel.tsx:73`, `AskDevFullPage.tsx:126`                                                   |
| The host seam: conversation store and transport                                          | `src/components/ask-dev/conversation/chatSource.tsx:932`, `src/lib/ask-dev/acr-transport/browserTransport.ts:43`                                 |
| Silent authorization gets the token                                                      | `src/lib/ask-dev/acr-auth.ts:16`; the only web route is `POST /api/ask-dev/authorize` (`src/app/api/ask-dev/authorize/route.ts:64`, CHAOS-12474) |
| The page may call ACR's issuer origin                                                    | CSP `connect-src` gains exactly that origin, and only when `ACR_OAUTH_ISSUER` is set (`src/proxy.ts:256-267`)                                    |
| The authorize route is rate-limited per user: 6 per window, fail closed                  | `src/lib/acr/service.ts:47-52`                                                                                                                   |

Built: the Ops token is removed from browser session responses and a copy under another key fails closed (T19; `src/lib/authBrowserSession.ts:79-92,163-181`). Not found built: removing the web authorize route (T17).

## Deadline chain

Constants live in ask-dev `src/acr-client/deadline.ts`:

| Constant                                | Value                                                                                | Line                                   |
| --------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------- |
| `RUN_TIMEOUT_DEFAULT_MS`                | 120 s, how long the browser waits on one run                                         | `deadline.ts:4`                        |
| `WAIT_BUDGET_HEADROOM_MS`               | 5 s kept back for ACR to compose a degraded answer                                   | `deadline.ts:7`                        |
| `ACR_MIN_WAIT_BUDGET_SECONDS`           | 10 s, the smallest budget ACR honours                                                | `deadline.ts:9`                        |
| `HEADER_WAIT_MAX_MS`                    | 15 s to wait for response headers (admission)                                        | `deadline.ts:12`                       |
| `STALL_MS`                              | 30 s with no bytes on an open stream means `stalled`                                 | `deadline.ts:15`                       |
| `OBSERVATION_CAP_MS` (web, not ask-dev) | 10 minutes: how long a restored running turn is observed when no run budget is known | `conversationStore.ts:70-74,1842-1849` |

How they combine (`src/acr-client/transport.ts`): the transport sends the budget in `X-ACR-Wait-Budget-Seconds` (`:466`), computed from the deadline minus the headroom. A budget under 10 s is not sent at all: the call fails as `budget_exhausted` (`:446-473`). A stalled stream ends as `stalled` (`:638`). The web store adds `BUDGET_GRACE_MS` = 30 s, because ACR ends a run at its budget plus 30 s (`conversationStore.ts:85-86`).

ACR keeps the stream open: it writes a heartbeat when no other event was written for 10 s (`ContextFabricInvestigationEventHeartbeatInterval`, acr `internal/contracts/v1/context_fabric_investigation_event.go:71`). The stream (`internal/api/context_fabric_event_stream.go:114`) and the run lease keepalive (`internal/api/context_fabric_run_lease.go:85`) both use it.

Not found: a web-side keepalive timer, and a web outer deadline read from an environment variable. The 120 s is a constant in ask-dev. A turn restored after a reload, with no `accepted` seen in this tab, uses the 10-minute observation cap instead.

## Run lifecycle

- **Streaming needs a flag.** With `ACR_CONTEXT_FABRIC_EVENT_STREAM_ENABLED` off (the default, acr `internal/config/hosted_runtime.go:203`), a create request that asks for the event stream gets `406 stream_unavailable` before any admission work, and the panel says "Ask Dev cannot stream answers on this deployment right now. Contact your administrator." (ask-dev `src/render/chat-copy.ts:65-66`).
- **Cancel by run id, detach and re-attach need the run lease.** `ACR_CONTEXT_FABRIC_RUN_LEASE_ENABLED` is off by default (`hosted_runtime.go:211`) and also needs the stream flag (`hosted_runtime.go:214-215`, `internal/api/context_fabric_run_lease.go:124-126`). With it off the run routes answer not found (`internal/api/context_fabric_run_routes.go:77-80`). The web Stop control is still offered for a running turn: for a run ACR cannot stop (no lease), and before ACR admitted the run, the disconnect is the cancel (`conversationStore.ts:605,1016-1021`). With the lease on, Stop asks ACR to cancel the run and keeps the stream open for the result, and a reload can attach to a running turn; ACR answers `410 cursor_expired` when a cursor is too old.
- **The store handles a lost run.** `run_lost` becomes `interrupted` (`conversationStore.ts:348`); a stall after the run was accepted tries one attach and up to two reattaches (`:77`, `:2211-2221`); a dropped run whose status shows no answer ends as `interrupted` (`:174-175`).
- **Retention is off by default.** The purge job needs `ACR_ASK_DEV_RETENTION_ENABLED` (`hosted_runtime.go:207`); web sends no retention header (it sends `X-ACR-Thread-ID`, `src/components/ask-dev/conversation/keys.ts:5`, and other per-turn headers, but none for retention), so a web thread gets ACR's default.
- **Thread titles** use the thread's first question when ACR serves `first_question`; no flag gates it (acr `internal/api/context_fabric_threads.go:175-180`).

## Partition

One conversation exists per (organization, user, impersonated user). The key is built in `partitionKey()` (`src/components/ask-dev/conversation/AskDevConversationContext.tsx:121`). A partition change clears the store (`conversationStore.ts:45`, `setPartition` at `:889`). Sign-out cancels and clears (`src/lib/ask-dev/acr-sign-out.ts`, `signOutCancel.ts`). Ask Dev is hidden while a user impersonates, but only when the browser ACR client is on: with the client off there is no transport, so the hook returns `off` before it checks impersonation (`src/components/ask-dev/useAskDevAvailability.ts`, CHAOS-14918).

Not built: revoking the previous session's ACR token when the user switches organization (T3b).

## Admission states

A submission is `running`, `done`, `done_unsaved` or `abandoned` (`conversationStore.ts:749-752`). ACR refusals the page can show (acr `internal/contextfabric/submission_limits.go:86-90`, `internal/api/context_fabric_submission.go`):

| Code                       | Meaning                                                                                                                                                                                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `409 submission_mismatch`  | The key was reused for another request. A defect.                                                                                                                                                                                       |
| `409 submission_abandoned` | This key's run ended with no answer.                                                                                                                                                                                                    |
| `409 no_repository`        | The organization has no repository the caller may use.                                                                                                                                                                                  |
| `429 concurrency_limited`  | A per-principal or per-organization running-run limit: `ACR_ASK_DEV_MAX_RUNNING_PER_PRINCIPAL` (default 2, at most 16) and `ACR_ASK_DEV_MAX_RUNNING_PER_ORG` (default 4, at most 64) (acr `internal/config/config.go:324-330,588-593`). |
| `429 allowance_exhausted`  | The monthly platform run allowance. Default 1000, set by `ACR_ASK_DEV_MONTHLY_RUN_ALLOWANCE` (`config.go:329,594`).                                                                                                                     |

Refusals before a run are mapped to a reason in the store (`conversationStore.ts:243-276`):

| Reason           | ACR code it comes from                      | Same-key retry offered |
| ---------------- | ------------------------------------------- | ---------------------- |
| `access_denied`  | `access_denied`                             | no                     |
| `no_repository`  | `no_repository`                             | no                     |
| `not_entitled`   | `feature_not_enabled`, `insufficient_scope` | no                     |
| `repo_forbidden` | `repo_forbidden`                            | no                     |
| `budget_refusal` | `budget_refusal`                            | no                     |
| `rate_limited`   | `rate_limited`                              | yes                    |

The store also handles `submission_unsaved`, `submission_required`, `budget_exhausted` and `thread_closed` (`conversationStore.ts:2483-2521`). Web adds its own limit on the authorize route (see Data path). A USD cost ceiling is not found in code.

## Gates: who sees Ask Dev

| Flag                             | Effect                                                                                                                                                                                                                                                        | Source                                                                                                                                                                                                                |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ask_dev`                        | Required for browser calls to ACR on Ask Dev chat routes and for the Ask Dev browser authorize in web (`authorizeAskDevBrowser`)                                                                                                                              | acr `internal/api/principal_access.go:268-280` (browser class: `ask_dev` on an Ask Dev chat route, `ask_dev` and `agent_context_runtime` on every other route); ops `internal/apiservice/acr/access_store.go:278-288` |
| `agent_context_runtime`          | Not needed for Ask Dev chat. Browser calls on other ACR routes also need it. Web issuance for MCP (device approval, OAuth consent, `/api/agent-context/*`) needs this key, not `ask_dev` (CHAOS-14925). Ops reads each flag from its own grant (CHAOS-14926). | same lines                                                                                                                                                                                                            |
| `ask_dev_contextual_entrypoints` | page-context chips                                                                                                                                                                                                                                            | `CONTEXTUAL_ENTRYPOINTS_FEATURE`, `src/components/ask-dev/pageContext/AskDevPageContext.tsx:42`                                                                                                                       |

Web draws the launcher only when `ask_dev` is on in its own feature map (`src/lib/ask-dev/surface.ts`) and a browser transport exists (`useAskDevAvailability`; CHAOS-14918). `askDevTransportKind` (`conversation/askDevTransport.ts`) is the one decision, and availability and the conversation provider both read it: `acr` when the browser ACR client is configured, `test` in a non-production build with test mode on (a transport is always provisioned there, idle without a script), else `none`. Every surface reads that one answer. It no longer reads the raw `agent_context_runtime` grant (CHAOS-14805).

ACR checks access on every call; the web gate only decides whether to draw the button.

## Turn it on and off

Order to enable (plan of record section 2.10 in Linear; no code enforces this order): the ACR event-stream flag, then the organization flags (`ask_dev`, `agent_context_runtime`), then `ask_dev_contextual_entrypoints`. Disable in the reverse order.

| Step turned off                  | What the user sees                                                                                                                                                                                                          |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ask_dev_contextual_entrypoints` | No chips. Plain questions still work.                                                                                                                                                                                       |
| `ask_dev`                        | The launcher is hidden and the Ask Dev authorize is refused (`not_entitled`).                                                                                                                                               |
| `agent_context_runtime`          | MCP sign-in (device approval, OAuth consent) and `/api/agent-context/*` are refused. The launcher does not change.                                                                                                          |
| ACR event-stream flag            | `406 stream_unavailable`; the panel says "Ask Dev cannot stream answers on this deployment right now. Contact your administrator." (ask-dev `src/render/chat-copy.ts:65-66`).                                               |
| Retention job                    | Expired threads and results are still not served on any read after their `expires_at` (24 hours or 30 days after the last turn); the rows stay stored until the job removes them (`src/lib/acr/threadValidators.js:67-73`). |

ACR database migrations roll back with the ACR release, not with these flags. The ACR event stream is on in prod (CHAOS-11967, 2026-12-13; deploy `values.acr-prod.yaml`). Organization entitlements in prod (CHAOS-11968) are not done.

## Environment

Web: `ACR_OAUTH_ISSUER`, `NEXT_PUBLIC_ACR_OAUTH_ISSUER`, `NEXT_PUBLIC_ACR_WEB_ORIGIN`, `AUTH_URL` or `NEXTAUTH_URL` (the web origin the browser client needs, `src/lib/acr/config.ts:193-200`), `ACR_API_ORIGIN`, `ACR_WEB_ASSERTION_AUDIENCE`, `ACR_WEB_ASSERTION_ISSUER`, `ACR_WEB_ASSERTION_KEY_FILE`, `ACR_WEB_ASSERTION_KID` (required by the authorize route, `src/lib/acr/config.ts:103-110`), `ACR_REQUEST_TIMEOUT_MS` (`src/lib/acr/config.ts`). ACR: `ACR_CONTEXT_FABRIC_EVENT_STREAM_ENABLED`, `ACR_CONTEXT_FABRIC_RUN_LEASE_ENABLED`, `ACR_ASK_DEV_RETENTION_ENABLED`, `ACR_ASK_DEV_MONTHLY_RUN_ALLOWANCE`, `ACR_ASK_DEV_MAX_RUNNING_PER_PRINCIPAL`, `ACR_ASK_DEV_MAX_RUNNING_PER_ORG`, `ACR_OAUTH_RESOURCES`, `ACR_OAUTH_BROWSER_CLIENTS`, `ACR_CORS_ALLOWED_ORIGINS`.

## Not built

T17 (remove the web authorize route), T3b (revoke the previous session on organization switch), a USD cost ceiling, a web-side keepalive timer. The 0-day and 30-day retention behaviour beyond the flag was not traced here.
