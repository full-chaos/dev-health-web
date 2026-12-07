import { logger } from "@/lib/logger";

const log = logger.child({ module: "auth-session" });

/**
 * Every branch of the session token life cycle that takes a token away from a
 * session, or keeps a session on a fallback (CHAOS-8443).
 *
 * - `refresh_failed`        the backend answered 401 to the refresh token: both tokens go.
 * - `refresh_unavailable`   the refresh got another non-2xx answer: the access token goes,
 *                           the refresh token stays for a retry after backoff.
 * - `refresh_call_failed`   the refresh call threw (network, unreadable body): same as above.
 * - `refresh_rate_limited`  the refresh answered 429: the access token goes, the refresh token
 *                           stays for a retry after the answer's Retry-After.
 * - `user_invalid`          backend validation refused the session (a 2xx with `valid: false`,
 *                           or 401 / 403): both tokens go.
 * - `validate_transient`    validation got an answer that says nothing about the user (404, 400,
 *                           422, 429, 5xx, a 2xx body without a boolean `valid` or that is
 *                           not JSON): the session is KEPT, retry after backoff.
 * - `validate_call_failed`  the validation call itself threw (no answer arrived): the session
 *                           is KEPT, retry after backoff.
 * - `login_unavailable`     the credentials login got no usable answer (408, 425, 5xx, a thrown
 *                           call): no session starts, the sign-in says "unavailable".
 * - `login_invalid_response` the login answered 2xx with a body or an access token web refuses:
 *                           no session starts.
 * - `auth_config_invalid`   no issuer is pinned (AUTH_ACCESS_TOKEN_ISSUER): the operation is refused
 *                           before any call.
 * - `key_set_unusable`      the published key set could not be fetched or is refused as a whole (a
 *                           repeated kid, an invalid key).
 * - `token_shape_refused`  the login answered 2xx with an access token of the wrong shape for the
 *                           access-token contract: no session starts. A fixed message; the token
 *                           text is never logged.
 * - `refresh_invalid_response` the refresh answered 2xx without both tokens, or with an access token
 *                           that fails verification: the session ends.
 * - `session_token_*`        the service session token of an answer (aud auth-service): `missing`
 *                           (none sent: accepted), and one branch per refusal reason (`malformed`,
 *                           `unverified`, `sid_mismatch`, `sub_mismatch`, `exp_mismatch`): the
 *                           answer is refused.
 * - `sso_org_mismatch`      the SSO answer names another org than its verified access token.
 * - `logout_failed`         the auth-service logout call did not answer 200.
 */
export type SessionBranch =
    | "refresh_failed"
    | "refresh_unavailable"
    | "refresh_call_failed"
    | "refresh_rate_limited"
    | "user_invalid"
    | "validate_transient"
    | "validate_call_failed"
    | "login_unavailable"
    | "login_invalid_response"
    | "auth_config_invalid"
    | "key_set_unusable"
    | "token_shape_refused"
    | "refresh_invalid_response"
    | "session_token_missing"
    | "session_token_malformed"
    | "session_token_unverified"
    | "session_token_sid_mismatch"
    | "session_token_sub_mismatch"
    | "session_token_exp_mismatch"
    | "sso_org_mismatch"
    | "logout_failed";

export interface SessionBranchFields {
    readonly operation:
        | "refresh"
        | "validate"
        | "login"
        | "logout"
        | "switch_org"
        | "change_password"
        | "social_login"
        | "sso_login"
        | "create_workspace"
        | "accept_invite";
    readonly branch: SessionBranch;
    /** HTTP status of the backend answer. Absent when no answer arrived. */
    readonly status?: number;
    /** The `name` of a thrown error, for example `TypeError`. Never its message. */
    readonly errorName?: string;
    /** Consecutive failures of this operation for this token, this one included. */
    readonly failures?: number;
}

const MESSAGES: Record<SessionBranch, string> = {
    refresh_failed: "session ended: the backend refused the refresh token",
    refresh_unavailable:
        "access token dropped: the refresh got no usable answer; retry after backoff",
    refresh_call_failed: "access token dropped: the refresh call failed; retry after backoff",
    refresh_rate_limited:
        "access token dropped: the refresh was rate limited; retry after its Retry-After",
    user_invalid: "session ended: backend validation refused the session",
    validate_transient:
        "session kept: backend validation got no usable answer; retry after backoff",
    validate_call_failed: "session kept: the backend validation call failed; retry after backoff",
    login_unavailable: "login refused: the backend gave no usable answer",
    login_invalid_response: "login refused: the backend answer or its access token was refused",
    auth_config_invalid: "operation refused: no access token issuer is pinned",
    key_set_unusable: "login refused: the published key set is unusable",
    token_shape_refused:
        "login refused: the access token has the wrong shape for the access-token contract",
    refresh_invalid_response: "session ended: the refresh answer or its access token was refused",
    session_token_missing: "an eddsa answer carried no service session token; accepted",
    session_token_malformed: "answer refused: the service session token is not a usable string",
    session_token_unverified: "answer refused: the service session token did not verify",
    session_token_sid_mismatch: "answer refused: the service session token names another session",
    session_token_sub_mismatch: "answer refused: the service session token names another subject",
    session_token_exp_mismatch: "answer refused: the service session token expiry differs",
    sso_org_mismatch: "sso sign-in refused: the answer org differs from the verified token org",
    logout_failed: "sign-out: the backend logout did not answer 200",
};

/**
 * One warn line per backend call that changes, or declines to change, what a
 * session holds. The fields are a closed set: operation, branch, status, error
 * name and failure count. A token, a cookie, an e-mail address and any text the
 * backend served must never be passed here; the logger adds the time.
 */
export function logSessionBranch(fields: SessionBranchFields): void {
    // A log line must never change what the caller does with the session. The
    // refresh branches call this inside their own `try`, where a logger that
    // throws would send a 401 down the "call failed" path, and the "call
    // failed" path would then throw out of the JWT callback.
    try {
        // The five fields by name: nothing else a caller passes is written.
        const line: Record<string, string | number> = {
            operation: fields.operation,
            branch: fields.branch,
        };
        if (fields.status !== undefined) line.status = fields.status;
        if (fields.errorName !== undefined) line.errorName = fields.errorName;
        if (fields.failures !== undefined) line.failures = fields.failures;
        log.warn(line, MESSAGES[fields.branch]);
    } catch {
        // There is no second channel to report a failed log line on; the
        // session logic goes on unchanged.
    }
}

/**
 * The `name` of a thrown error, for a log line (`typeof` for a thrown value that
 * is not an Error). Never the message.
 */
export function thrownErrorName(error: unknown): string {
    return error instanceof Error ? error.name : typeof error;
}
