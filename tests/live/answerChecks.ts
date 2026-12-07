/** Pure checks of backend answers that the live specs assert. */

/** The refusal statuses of an org-scoped read after the organization is deleted. */
export const OFFBOARD_REFUSALS: readonly number[] = [401, 403, 404];

/** True when the status refuses the offboarded member: a 401, 403 or 404. */
export function isOffboardRefusal(status: number): boolean {
    return OFFBOARD_REFUSALS.includes(status);
}

/** Why a replacement token cannot stand in for the previous one, or "" when it can. */
export function replacementTokenFault(candidate: unknown, previous: string): string {
    if (typeof candidate !== "string" || candidate.trim() === "") return "blank";
    if (candidate === previous) return "same as the previous token";
    return "";
}
