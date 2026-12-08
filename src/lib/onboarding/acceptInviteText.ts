/** CHAOS-14917: the fixed texts of the accept-invite page. No backend text reaches the page. */
export const ACCEPT_INVITE_TEXT = {
    expired: "This invite expired. Ask for a new one.",
    used: "This invite was already used.",
    wrong_account: "This invite is for a different email address. Sign in with that address.",
    unverified: "Verify your email address, then open the invite link again.",
    invalid: "This invite link does not work. Ask for a new one.",
    failed: "We could not accept the invite. Try again.",
    signin: "Sign in or create an account to accept this invite.",
    notApplied: "You joined the organization. Sign in again to open it.",
} as const;
