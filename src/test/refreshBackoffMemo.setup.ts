import { beforeEach } from "vitest";

import { resetRefreshBackoffMemoForTests } from "@/lib/authRefreshBackoffMemo";

// The refresh back-off memo is per process (CHAOS-15260): a refresh token one test answered 429 or 5xx for must not
// hold the back-off of the next test that uses the same synthetic token.
beforeEach(() => {
    resetRefreshBackoffMemoForTests();
});
