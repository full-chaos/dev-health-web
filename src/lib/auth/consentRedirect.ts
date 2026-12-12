// A redirect_to is followed only when it is written as an absolute http(s) URL: "https:host/x"
// parses as https with no base but a browser can resolve it as a path on the current origin.
export function isAbsoluteHttpUrl(value: unknown): value is string {
    if (typeof value !== "string" || !/^https?:\/\//iu.test(value)) return false;
    try {
        const protocol = new URL(value).protocol;
        return protocol === "http:" || protocol === "https:";
    } catch {
        return false;
    }
}

const CONSENT_SIGN_IN_PREFIX = "/auth/signin?";

// reauth=consent lets the sign-in page show the form while the web session still reads as valid.
export function consentReauthPath(requestId: string): string {
    const callback = encodeURIComponent(`/oauth/consent?request_id=${requestId}`);
    return `${CONSENT_SIGN_IN_PREFIX}reauth=consent&callbackUrl=${callback}`;
}

export function isConsentSignInPath(value: unknown): value is string {
    return typeof value === "string" && value.startsWith(CONSENT_SIGN_IN_PREFIX);
}

export function consentSignInPath(requestId: string): string {
    return `/auth/signin?callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${requestId}`)}`;
}
