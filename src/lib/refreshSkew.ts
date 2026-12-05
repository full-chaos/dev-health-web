const MAX_SKEW_MS = 5 * 60 * 1000;

/**
 * CHAOS-14908: how long before its `exp` an access token is refreshed: min(5 min, half its lifetime). With a
 * lifetime at or below 5 min a fixed 5 min skew refreshes a just-rotated pair at once, so a burst of reads chains
 * rotations and a late read with an older credential is refresh reuse. The payload is decoded, not verified: the
 * token comes from the server-sealed session cookie. No readable iat / exp keeps 5 min.
 */
export function refreshSkewMs(accessToken: unknown): number {
    if (typeof accessToken !== "string") return MAX_SKEW_MS;
    const payload = accessToken.split(".")[1];
    if (!payload) return MAX_SKEW_MS;
    try {
        const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
            iat?: unknown;
            exp?: unknown;
        };
        const { iat, exp } = claims;
        if (typeof iat !== "number" || typeof exp !== "number" || exp <= iat) return MAX_SKEW_MS;
        return Math.min(MAX_SKEW_MS, ((exp - iat) * 1000) / 2);
    } catch {
        return MAX_SKEW_MS;
    }
}
