import { randomBytes } from "node:crypto";

/** ACR keeps an inbound X-Request-ID only as `req_` + 32 lowercase hex; any other form is replaced. */
export function newAcrRequestId(): string {
    return `req_${randomBytes(16).toString("hex")}`;
}
