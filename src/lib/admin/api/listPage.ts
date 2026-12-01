import { UserFacingActionError } from "@/lib/actionFailure";

export const ADMIN_LIST_PAGE_SIZE = 100;

export type ListPage = { limit: number; offset: number };

export function pageParams(params: URLSearchParams, page?: ListPage): void {
    if (page) {
        params.set("limit", String(page.limit));
        params.set("offset", String(page.offset));
    }
}

export function pageFromOffset(offset: unknown): ListPage | undefined {
    if (offset === undefined) return undefined;
    if (typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0) {
        throw new UserFacingActionError(400, "Invalid list offset.");
    }
    return { limit: ADMIN_LIST_PAGE_SIZE, offset };
}
