export const ADMIN_LIST_PAGE_SIZE = 100;

export type ListPage = { limit: number; offset: number };

export function pageQuery(page?: ListPage): string {
    return page ? `&limit=${page.limit}&offset=${page.offset}` : "";
}
