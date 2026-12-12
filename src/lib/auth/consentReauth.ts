import "server-only";

import { consentReauthPath } from "@/lib/auth/consentRedirect";
import type { ConsentRefusal } from "@/lib/auth/oauthConsent";
import { markSessionRefused } from "@/lib/sessionRefused";

// Marks only this session (the backend said it ended); the reauth=consent flag in the path ends the loop when no mark is written.
export async function consentReauth(
    reason: ConsentRefusal,
    accessToken: string,
    requestId: string,
): Promise<string> {
    if (reason === "session_ended") await markSessionRefused(accessToken);
    return consentReauthPath(requestId);
}
