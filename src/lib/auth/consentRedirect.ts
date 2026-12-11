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

export function consentSignInPath(requestId: string): string {
    return `/auth/signin?callbackUrl=${encodeURIComponent(`/oauth/consent?request_id=${requestId}`)}`;
}
