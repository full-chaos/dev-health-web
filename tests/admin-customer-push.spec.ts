import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, test, type Locator, type Page, type Route, type TestInfo } from "@playwright/test";

// Seeded in tests/mocks/handlers.ts MOCK_CUSTOMER_PUSH_SOURCES/_TOKENS/_BATCHES.
const SEEDED_SOURCE_ID = "cps-github-1";
const SEEDED_SOURCE_INSTANCE = "meridian/api";
const COMPLETED_BATCH_ID = "batch-completed-1";
const PARTIAL_BATCH_ID = "batch-partial-1";

// CHAOS-8147: the three dynamic customer-push routes are compiled by `next dev --webpack` on their FIRST
// visit. On a CI runner that compile takes longer than the 5 s expect timeout, so the first attempt of the
// tests that land on one of them for the first time failed and the retry (route now compiled) passed:
// ":33 happy path" (redirect to the source overview), ":285 empty state" (same redirect, jira) and
// ":311 seeded batches" (click through to the batch detail). A wait that equals a timeout is a fallback
// path, not the happy path. The compile is not what these tests measure, so it happens once, here, before
// any test, with the stored sign-in; the timings are printed so a slow compile is visible, not silent.
// The expect timeouts are NOT raised.
const AUTH_STATE = "test-results/.auth/state.json";
const SOURCE_BASE = `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}`;
// Every source sub-route the spec opens: a route left out compiles on first visit inside a 30 s test.
// CHAOS-14923: the provider page and the create form are opened by the tests too; before they were listed each compiled
// inside a test (9.2 s and 6.5 s). The coverage cell below walks only the [source_id] pages.
const WARM_ROUTES = [
    "/org/admin/integrations/github",
    "/org/admin/integrations/github/customer-push/new",
    SOURCE_BASE,
    `${SOURCE_BASE}/batches`,
    `${SOURCE_BASE}/batches/${COMPLETED_BATCH_ID}`,
    `${SOURCE_BASE}/credentials`,
    `${SOURCE_BASE}/credentials/new`,
    `${SOURCE_BASE}/examples`,
    `${SOURCE_BASE}/validate`,
];

const ACTION_HOLD_MS = 6_000;
// CHAOS-15096: a cell that runs 2-3 server actions (create + rotate / revoke) gets 60 s, not the 30 s default. First-try
// passes measured 9.2-17.4 s (Tests 47762272098: rotate 9.2 s, revoke-confirm 10.6 s, own-row 13.0 s on retry; 47703564917
// attempt 1: own-row 17.4 s); the own-row cell's attempt 1 in 47762272098 hit 30 s during a CI server stall (CHAOS-14933).
// It also covers the create-token cell (CHAOS-14933).
const MULTI_ACTION_TIMEOUT_MS = 60_000;
const CREDENTIALS_PATH = `${SOURCE_BASE}/credentials`;

type ActionRequest = {
    method(): string;
    headerValue(name: string): Promise<string | null>;
    postData(): string | null;
};

/** A server action request: a POST that carries the Next-Action header (read from the raw headers). */
async function isServerAction(request: ActionRequest): Promise<boolean> {
    return request.method() === "POST" && (await request.headerValue("next-action")) !== null;
}

/**
 * The server action request a click starts: a server action POST whose body carries `marker` (the clicked row's credential
 * id, or the submitted token name for a create) as a JSON string, as the action arguments are encoded. No other action
 * matches, e.g. the shell's billing getSubscription() POST (src/components/billing/TrialBanner.tsx:15-22), whose body
 * carries no credential id or token name.
 */
async function isActionFor(request: ActionRequest, marker: string): Promise<boolean> {
    return (
        (await isServerAction(request)) &&
        (request.postData() ?? "").includes(JSON.stringify(marker))
    );
}

/**
 * Routes only the server action POSTs of the credentials list page: that URL with no query is the only one routed (RSC
 * refetches carry ?_rsc= and are not), and any other request to it falls through untouched.
 */
async function routeCredentialsActions(
    page: Page,
    onAction: (route: Route) => Promise<void>,
): Promise<void> {
    await page.route(
        (url) => url.pathname === CREDENTIALS_PATH && url.search === "",
        async (route) => {
            if (await isServerAction(route.request())) {
                await onAction(route);
                return;
            }
            await route.fallback();
        },
    );
}

/**
 * Holds ACTION_HOLD_MS in the browser, then sends on, only the credentials-list action POSTs whose body carries one of
 * `markers` (isActionFor); any other action falls through. Returns the markers of the requests it held.
 */
async function holdActionAnswers(page: Page, markers: string[]): Promise<string[]> {
    const held: string[] = [];
    await routeCredentialsActions(page, async (route) => {
        const body = route.request().postData() ?? "";
        const marker = markers.find((candidate) => body.includes(JSON.stringify(candidate)));
        if (marker === undefined) {
            await route.fallback();
            return;
        }
        held.push(marker);
        await new Promise((resolve) => setTimeout(resolve, ACTION_HOLD_MS));
        await route.continue();
    });
    return held;
}

/**
 * Clicks a control that runs a server action and waits for that action's answer (CHAOS-15096): only the POST this click
 * starts counts (isActionFor `marker`, armed before the click), and a non-2xx answer fails the test. The checks after it
 * keep their own strict timeouts.
 */
async function clickAndAwaitAction(page: Page, control: Locator, marker: string): Promise<void> {
    const answer = page.waitForResponse((response) => isActionFor(response.request(), marker));
    await control.click();
    const response = await answer;
    expect(response.ok(), `the server action answered ${response.status()}`).toBe(true);
}

/**
 * Waits until the clicked row or form shows its own end state: `endState` is a locator that matches only once the
 * action's transition is over on the client (Next resolves the action result before it commits the server's
 * re-render). It is never an absent element. Bounded by the test timeout only; the strict checks after it keep their
 * default 5 s, counted from this end state.
 */
async function settled(endState: Locator): Promise<void> {
    await expect(endState.first()).toBeVisible({ timeout: 0 });
}

// The URL router.push sets after a create: the overview of the new source. The form URL
// .../customer-push/new must not match, or the wait ends before the create action answers.
function sourceOverviewUrl(provider: string): RegExp {
    return new RegExp(`/org/admin/integrations/${provider}/customer-push/(?!new$)[^/]+$`);
}

test.beforeAll(async ({ browser, baseURL }) => {
    // The hook has its own timeout (the 30 s test default would end it: the first CI run of this warm-up
    // spent 17 s + 15 s on two routes, and the hook failed, skipping every test in the first pass). This
    // sets the HOOK timeout only; the test and expect timeouts are unchanged.
    test.setTimeout(300_000);
    const context = await browser.newContext({ baseURL, storageState: AUTH_STATE });
    const page = await context.newPage();
    for (const route of WARM_ROUTES) {
        const startedAt = Date.now();
        const response = await page.goto(route, { waitUntil: "load", timeout: 120_000 });
        console.log(
            `customer-push warm-up ${route}: ${response?.status()} in ${Date.now() - startedAt} ms`,
        );
        expect(response?.ok(), `warm-up of ${route} must answer 2xx`).toBe(true);
    }
    await context.close();
});

test.describe("Warm-up coverage", () => {
    test("every customer-push source route the spec opens is in the warm-up list", () => {
        const sourceRouteDir = path.resolve(
            __dirname,
            "../src/app/(app)/org/admin/integrations/[provider]/customer-push/[source_id]",
        );
        const pageRoutes = (readdirSync(sourceRouteDir, { recursive: true }) as string[])
            .filter((entry) => path.basename(entry) === "page.tsx")
            .map((entry) => path.dirname(entry).split(path.sep).join("/"))
            .map((dir) =>
                dir === "."
                    ? SOURCE_BASE
                    : `${SOURCE_BASE}/${dir.replace("[ingestion_id]", COMPLETED_BATCH_ID)}`,
            )
            .sort();
        expect(pageRoutes.length).toBeGreaterThan(0);
        expect(pageRoutes.filter((route) => !WARM_ROUTES.includes(route))).toEqual([]);
    });
});

test.describe("Provider detail — mode cards (D3/D4)", () => {
    test("provider detail page renders both Managed sync and Customer push cards", async ({
        page,
    }) => {
        await page.goto("/org/admin/integrations/github");

        await expect(page.getByRole("heading", { name: "Managed sync" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Customer push" })).toBeVisible();
    });

    test("custom provider renders only the Customer push card, no managed-sync form", async ({
        page,
    }) => {
        await page.goto("/org/admin/integrations/custom");

        await expect(page.getByRole("heading", { name: "Customer push" })).toBeVisible();
        await expect(page.getByRole("heading", { name: "Managed sync" })).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Saved Credentials" })).toHaveCount(0);
    });
});

test.describe("Create customer-push source", () => {
    test("happy path: fill form, submit, redirected to the new source overview", async ({
        page,
    }, testInfo) => {
        // Per-retry instance key: the mock source store is a shared
        // module-level array that survives retries, so a first attempt
        // whose POST succeeded but whose assertion timed out would leave a
        // row behind and turn every retry into a deterministic
        // duplicate-registration 409 (root cause of the standing CI-only
        // terminal failure of this spec).
        const teamKey = testInfo.retry === 0 ? "E2E" : `E2E-R${testInfo.retry}`;
        await page.goto("/org/admin/integrations/linear/customer-push/new");

        await page.locator("#customer-push-display-name").fill("Linear e2e team");
        await page.locator("#customer-push-instance").fill(teamKey);
        await clickAndAwaitAction(
            page,
            page.getByRole("button", { name: "Create customer-push source" }),
            teamKey,
        );

        // waitForURL (30s nav timeout) before asserting: the redirect
        // target route cold-compiles under next dev on the CI runner and
        // routinely exceeds the 5s expect timeout (same pattern as the
        // "empty state" test below).
        await page.waitForURL(sourceOverviewUrl("linear"));
        await expect(page.getByRole("heading", { name: "Linear e2e team" })).toBeVisible();
        await expect(
            page.getByText(`Customer-push source · ${teamKey}`, { exact: true }),
        ).toBeVisible();
    });

    test("duplicate/conflicting source shows the real backend one-active-owner message", async ({
        page,
    }) => {
        await page.goto("/org/admin/integrations/github/customer-push/new");

        await page.locator("#customer-push-display-name").fill("Duplicate source");
        await page.locator("#customer-push-instance").fill(SEEDED_SOURCE_INSTANCE);
        await clickAndAwaitAction(
            page,
            page.getByRole("button", { name: "Create customer-push source" }),
            SEEDED_SOURCE_INSTANCE,
        );
        // End state: the form's submit button idle again ("Create customer-push source", not "Creating...").
        await settled(
            page.getByRole("button", { name: "Create customer-push source", exact: true }),
        );

        await expect(page.getByText("One-active-owner conflict")).toBeVisible();
        await expect(page.getByText(/already registered for system='github'/)).toBeVisible();
        // Stays on the form — no redirect on conflict.
        await expect(page).toHaveURL(/\/customer-push\/new$/);
    });

    test("the redirect wait does not accept the form URL while the create action has no answer", async ({
        page,
    }, testInfo) => {
        const instanceKey = testInfo.retry === 0 ? "E2EH" : `E2EH-R${testInfo.retry}`;
        let releaseCreate = () => {};
        const createReleased = new Promise<void>((resolve) => {
            releaseCreate = resolve;
        });
        await page.route("**/org/admin/integrations/jira/customer-push/new", async (route) => {
            const request = route.request();
            if (request.method() === "POST" && (request.postData() ?? "").includes(instanceKey)) {
                await createReleased;
            }
            await route.continue();
        });
        await page.goto("/org/admin/integrations/jira/customer-push/new");
        await page.locator("#customer-push-display-name").fill("Jira held create");
        await page.locator("#customer-push-instance").fill(instanceKey);
        await page.getByRole("button", { name: "Create customer-push source" }).click();

        // The create action is held, so the page is still the form: a wait that matches it now is no wait.
        await expect(page.getByRole("button", { name: "Creating..." })).toBeVisible();
        expect(page.url()).toMatch(/\/customer-push\/new$/);
        expect(sourceOverviewUrl("jira").test(page.url())).toBe(false);

        releaseCreate();
        await page.waitForURL(sourceOverviewUrl("jira"));
        await expect(page.getByRole("heading", { name: "Jira held create" })).toBeVisible();
    });

    test("missing instance shows the design-doc validation copy client-side", async ({ page }) => {
        await page.goto("/org/admin/integrations/github/customer-push/new");
        await page.getByRole("button", { name: "Create customer-push source" }).click();
        await expect(page.getByText(/enter a stable provider instance/i)).toBeVisible();
    });
});

test.describe("Credential creation — one-time token display (D9)", () => {
    // The mock keeps tokens for the whole run and has no delete route, so the name is unique per attempt
    // (a retry never sees the rows of an earlier attempt) and afterEach revokes the attempt's rows.
    let tokenName = "";

    test.afterEach(async ({ page }) => {
        if (!tokenName) return;
        const listResp = await page.request.get(
            `/api/v1/admin/customer-push/sources/${SEEDED_SOURCE_ID}/tokens`,
        );
        expect(listResp.ok()).toBe(true);
        const rows = (await listResp.json()) as Array<{ id: string; name: string }>;
        for (const row of rows.filter((r) => r.name === tokenName)) {
            const revokeResp = await page.request.post(
                `/api/v1/admin/customer-push/tokens/${row.id}/revoke`,
            );
            expect(revokeResp.ok()).toBe(true);
        }
    });

    test("create token flow: one-time panel renders, then the plaintext is never shown again", async ({
        page,
    }, testInfo) => {
        // CHAOS-14933: 2 page loads + 1 action; the warm credentials list load took 19.9 s on CI (run 47937548064).
        test.setTimeout(MULTI_ACTION_TIMEOUT_MS);
        tokenName = `e2e runner token ${testInfo.retry}-${randomUUID().slice(0, 8)}`;
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/credentials/new`,
        );

        await page.locator("#customer-push-token-name").fill(tokenName);
        await clickAndAwaitAction(
            page,
            page.getByRole("button", { name: "Create credential" }),
            tokenName,
        );
        await settled(
            page
                .getByText(`${tokenName} — token created`)
                .or(page.getByRole("button", { name: "Create credential", exact: true })),
        );

        await expect(page.getByText(`${tokenName} — token created`)).toBeVisible();
        const tokenCode = page.locator("code");
        await expect(tokenCode).toContainText("fcpush_");
        const tokenText = (await tokenCode.textContent())?.trim() ?? "";
        expect(tokenText.startsWith("fcpush_")).toBe(true);

        await page.getByRole("button", { name: "Done" }).click();

        // Navigate to the credentials list — the new token must appear by
        // name/metadata only, never with the plaintext secret rendered.
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/credentials`,
        );
        await expect(page.getByText(tokenName, { exact: true })).toBeVisible();
        await expect(page.getByText(tokenText)).toHaveCount(0);

        // Contract-level guard (adversarial-review finding): the token-LIST
        // response itself must not re-serve the one-time plaintext — asserting
        // only that the UI hides it would let a leaking API pass.
        const listResp = await page.request.get(
            `/api/v1/admin/customer-push/sources/${SEEDED_SOURCE_ID}/tokens`,
        );
        expect(listResp.ok()).toBe(true);
        const listBody = await listResp.text();
        expect(listBody).not.toContain(tokenText);
        for (const row of JSON.parse(listBody) as Array<Record<string, unknown>>) {
            expect(row).not.toHaveProperty("token");
        }
    });
});

test.describe("Credential management — rotate/revoke", () => {
    // The mock keeps rows for the whole run and has no delete route, so each call gives a new name (a retry
    // never meets the row of an earlier attempt) and afterEach revokes the rows a cell left active.
    let createdTokenNames: string[] = [];
    const revokeConfirmTokenName = (retry: number): string => {
        const name = `revoke-confirm-e2e-token ${retry}-${randomUUID().slice(0, 8)}`;
        createdTokenNames.push(name);
        return name;
    };

    const rotateTokenName = (retry: number): string => {
        const name = `rotate-e2e-token ${retry}-${randomUUID().slice(0, 8)}`;
        createdTokenNames.push(name);
        return name;
    };

    test.afterEach(async ({ page }) => {
        const names = createdTokenNames;
        createdTokenNames = [];
        if (names.length === 0) return;
        const listResp = await page.request.get(
            `/api/v1/admin/customer-push/sources/${SEEDED_SOURCE_ID}/tokens`,
        );
        expect(listResp.ok()).toBe(true);
        const rows = (await listResp.json()) as Array<{
            id: string;
            name: string;
            revoked_at: string | null;
        }>;
        for (const row of rows.filter((r) => names.includes(r.name) && !r.revoked_at)) {
            const revokeResp = await page.request.post(
                `/api/v1/admin/customer-push/tokens/${row.id}/revoke`,
            );
            expect(revokeResp.ok()).toBe(true);
        }
    });

    async function createTokenViaForm(page: Page, name: string): Promise<void> {
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/credentials/new`,
        );
        await page.locator("#customer-push-token-name").fill(name);
        // The create has no row id yet: its request is matched on the submitted token name.
        await clickAndAwaitAction(
            page,
            page.getByRole("button", { name: "Create credential" }),
            name,
        );
        // End state: this token's reveal, or the submit button idle again ("Create credential", not "Creating...").
        await settled(
            page
                .getByText(`${name} — token created`)
                .or(page.getByRole("button", { name: "Create credential", exact: true })),
        );
        await expect(page.getByText(`${name} — token created`)).toBeVisible();
        await page.getByRole("button", { name: "Done" }).click();
    }

    async function revokeViaConfirmDialog(page: Page, name: string): Promise<void> {
        // "Done" returns to the create form, not the list — navigate there
        // explicitly to find the row for the token just created.
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/credentials`,
        );
        const row = page.locator('[data-testid^="token-row-"]', { hasText: name });
        const rowId = (await row.getAttribute("data-testid")) ?? "";
        const keyedRow = page.getByTestId(rowId);
        await row.getByRole("button", { name: "Revoke" }).click();
        await expect(page.getByRole("heading", { name: "Revoke credential" })).toBeVisible();
        await clickAndAwaitAction(
            page,
            row.getByRole("button", { name: "Revoke" }).last(),
            rowId.replace(/^token-row-/, ""),
        );
        // End state of this row: "Revoked", or an enabled Revoke button again (the action ended without a revoke). While the
        // action runs, both of its Revoke buttons are disabled (the confirm reads "Revoking...").
        await settled(
            keyedRow
                .getByText("Revoked", { exact: true })
                .or(keyedRow.locator("button:not([disabled])", { hasText: /^Revoke$/ })),
        );

        await expect(row.getByText("Revoked", { exact: true })).toBeVisible();
        await expect(row.getByRole("button", { name: "Rotate" })).toBeDisabled();
        await expect(row.getByRole("button", { name: "Revoke" }).first()).toBeDisabled();
    }

    // Rotates the token named `name` from the credentials list: the one-time panel shows the new token, and the old row
    // (its own data-testid) is revoked (a hard cutover).
    async function rotateRow(page: Page, name: string): Promise<void> {
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/credentials`,
        );
        const row = page.locator('[data-testid^="token-row-"]', { hasText: name });
        const rowId = (await row.getAttribute("data-testid")) ?? "";
        const keyedRow = page.getByTestId(rowId);
        await clickAndAwaitAction(
            page,
            keyedRow.getByRole("button", { name: "Rotate" }),
            rowId.replace(/^token-row-/, ""),
        );
        // End state: this token's reveal (it replaces the row), or the row back with its idle "Rotate" label (not
        // "Rotating...": the action ended without a reveal).
        await settled(
            page
                .getByText(`${name} — token created`)
                .or(keyedRow.getByRole("button", { name: "Rotate", exact: true })),
        );

        await expect(page.getByText(`${name} — token created`)).toBeVisible();
        await expect(page.locator("code")).toContainText("fcpush_");
        await page.getByRole("button", { name: "Done" }).click();
        // After Done the old row renders again; its end state is its idle "Rotate" label (the rotate transition, which
        // carries the re-rendered list, is over).
        await settled(keyedRow.getByRole("button", { name: "Rotate", exact: true }));

        const oldRow = page.getByTestId(rowId);
        await expect(oldRow.getByText("Revoked", { exact: true })).toBeVisible();
        await expect(oldRow.getByRole("button", { name: "Rotate" })).toBeDisabled();
    }

    // CHAOS-15096: its own token per call, never the seed cpt-1. The mock keeps the rotated (revoked) seed for the whole run,
    // so a retry on the seed meets a disabled Rotate.
    async function rotateFlow(page: Page, testInfo: TestInfo): Promise<void> {
        const name = rotateTokenName(testInfo.retry);
        await createTokenViaForm(page, name);
        await rotateRow(page, name);
    }

    test("rotate shows a new one-time token; revoke disables the row", async ({
        page,
    }, testInfo) => {
        test.setTimeout(MULTI_ACTION_TIMEOUT_MS);
        await rotateFlow(page, testInfo);
    });

    test("revoke via confirm dialog disables the row", async ({ page }, testInfo) => {
        test.setTimeout(MULTI_ACTION_TIMEOUT_MS);
        // Create a fresh token for this test: the mock keeps rows for the whole run, so a seeded row may already be
        // revoked (its Revoke button disabled).
        const name = revokeConfirmTokenName(testInfo.retry);
        await createTokenViaForm(page, name);
        await revokeViaConfirmDialog(page, name);
    });

    test("the revoke flow finds only its own row when an earlier attempt left one", async ({
        page,
    }, testInfo) => {
        test.setTimeout(MULTI_ACTION_TIMEOUT_MS);
        // The mock keeps rows across retries: an earlier attempt that failed after its create left a row.
        await createTokenViaForm(page, revokeConfirmTokenName(testInfo.retry));
        const name = revokeConfirmTokenName(testInfo.retry);
        await createTokenViaForm(page, name);
        await revokeViaConfirmDialog(page, name);
    });

    // CHAOS-15096 (C): CI retries a failed cell against the same run-long mock. A flow that passes once must pass again in
    // the same run: two runs of the rotate flow in one test stand for attempt 1 and its retry.
    test("R1 retry-safe: the rotate flow passes twice in one run (CHAOS-15096)", async ({
        page,
    }, testInfo) => {
        test.setTimeout(60_000);
        await rotateFlow(page, testInfo);
        await rotateFlow(page, testInfo);
    });

    // CHAOS-15096 (B): on a CPU-bound CI runner a server action can answer after more than the 5 s expect timeout
    // (CHAOS-14933). The browser holds every server action answer ACTION_HOLD_MS (over 5 s); rotate and revoke must still pass,
    // and their checks after the answer stay as strict as before.
    test("R2 slow answer: rotate and revoke pass when the action answers after 6 s (CHAOS-15096)", async ({
        page,
    }, testInfo) => {
        test.setTimeout(90_000);
        const rotateName = revokeConfirmTokenName(testInfo.retry);
        await createTokenViaForm(page, rotateName);
        const revokeName = revokeConfirmTokenName(testInfo.retry);
        await createTokenViaForm(page, revokeName);
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/credentials`,
        );
        const idOf = async (name: string): Promise<string> =>
            (
                (await page
                    .locator('[data-testid^="token-row-"]', { hasText: name })
                    .getAttribute("data-testid")) ?? ""
            ).replace(/^token-row-/, "");
        const rotateId = await idOf(rotateName);
        const revokeId = await idOf(revokeName);
        const held = await holdActionAnswers(page, [rotateId, revokeId]);
        await rotateRow(page, rotateName);
        await revokeViaConfirmDialog(page, revokeName);
        expect([...held].sort(), "both target action requests were held").toEqual(
            [rotateId, revokeId].sort(),
        );
    });
});

test.describe("Runner setup examples", () => {
    test("all 5 tabs render; cURL tab uses the real external-ingest data-plane path", async ({
        page,
    }) => {
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/examples`,
        );

        for (const label of [
            "GitHub Actions",
            "GitLab Runner",
            "Generic Docker",
            "cURL",
            "Webhook relay",
        ]) {
            await expect(page.getByRole("button", { name: label, exact: false })).toBeVisible();
        }

        await page.getByRole("button", { name: "cURL", exact: false }).click();
        await expect(page.locator("pre code")).toContainText("/api/v1/external-ingest/batches");
    });
});

test.describe("Validate payload — validate-only in v1 (CC25 overrule)", () => {
    // Clicks Validate payload and waits for that validate action (its body carries `marker`: the source id, or the
    // payload's idempotencyKey), then for the panel's end state: the button idle again ("Validate payload", not
    // "Validating...").
    async function validateViaPanel(page: Page, marker: string): Promise<void> {
        await clickAndAwaitAction(
            page,
            page.getByRole("button", { name: "Validate payload" }),
            marker,
        );
        await settled(page.getByRole("button", { name: "Validate payload", exact: true }));
    }

    // Round-trip restored: the admin validate proxy landed with ops
    // CHAOS-2695, so VALIDATE_PROXY_AVAILABLE is flipped on and the panel
    // submits for real (against the MSW mock in e2e, the live endpoint in
    // prod — the mock mirrors the ops 200-on-envelope-failure contract).
    test("sample payload validates successfully end-to-end", async ({ page }) => {
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/validate`,
        );

        // The interim "not available yet" gate is gone.
        await expect(page.getByText(/Server-side validation isn't available yet/)).toHaveCount(0);

        await page.getByRole("button", { name: "Use sample" }).click();
        await expect(page.getByPlaceholder(/schemaVersion/)).toHaveValue(/external-ingest.v1/);
        await validateViaPanel(page, SEEDED_SOURCE_ID);

        await expect(page.getByText(/Payload is valid/)).toBeVisible();

        // Regression guard: the console-push CTA was cut from v1 (CC25) —
        // Screen 5 is validate-only, there must be no push button anywhere.
        await expect(page.getByRole("button", { name: /push this payload/i })).toHaveCount(0);
    });

    test("rejected records render in the results table", async ({ page }) => {
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/validate`,
        );

        // Wrapper is VALID (kind + externalId present) so the envelope
        // parses; the payload omits required sourceSystem — a genuine
        // PER-RECORD rejection on the real ops endpoint, not the
        // envelope-level invalid_envelope path (adversarial-review finding:
        // the old fixture dropped wrapper externalId, which the real
        // endpoint classifies as an envelope failure with items_rejected 0).
        const payload = {
            schemaVersion: "external-ingest.v1",
            idempotencyKey: "e2e-validate-1",
            source: { type: "customer_push", system: "github", instance: "acme/api" },
            records: [
                {
                    kind: "repository.v1",
                    externalId: "acme/api",
                    payload: { externalId: "acme/api" },
                },
            ],
        };
        await page.getByPlaceholder(/schemaVersion/).fill(JSON.stringify(payload));
        await validateViaPanel(page, payload.idempotencyKey);

        await expect(page.getByText(/1 record rejected/)).toBeVisible();
        await expect(page.getByText("missing_required_field")).toBeVisible();
        await expect(page.getByText("records[0].payload.sourceSystem")).toBeVisible();
    });

    test("envelope-level failure renders as a result, not an API error", async ({ page }) => {
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/validate`,
        );

        // Missing wrapper externalId → the real endpoint fails BatchEnvelope
        // parsing → 200 valid:false with code invalid_envelope and zero
        // per-record counts (never a 4xx the panel would show as apiError).
        const payload = {
            schemaVersion: "external-ingest.v1",
            idempotencyKey: "e2e-validate-2",
            source: { type: "customer_push", system: "github", instance: "acme/api" },
            records: [
                {
                    kind: "repository.v1",
                    payload: { externalId: "acme/api", sourceSystem: "github" },
                },
            ],
        };
        await page.getByPlaceholder(/schemaVersion/).fill(JSON.stringify(payload));
        await validateViaPanel(page, payload.idempotencyKey);

        await expect(page.getByText("invalid_envelope")).toBeVisible();
        await expect(page.getByText(/Validation request failed/)).toHaveCount(0);
    });
});

test.describe("Ingest status — batch list + drilldown", () => {
    test("empty state shows guidance linking to Validate and Examples", async ({
        page,
    }, testInfo) => {
        // A freshly created source has zero batches in the mock store.
        await page.goto("/org/admin/integrations/jira/customer-push/new");
        await page.locator("#customer-push-display-name").fill("Jira e2e project");
        await page
            .locator("#customer-push-instance")
            // Per-retry key: see the happy-path test's comment (mock store
            // survives retries; a leftover row 409s the re-create).
            .fill(testInfo.retry === 0 ? "E2EJ" : `E2EJ-R${testInfo.retry}`);
        await clickAndAwaitAction(
            page,
            page.getByRole("button", { name: "Create customer-push source" }),
            testInfo.retry === 0 ? "E2EJ" : `E2EJ-R${testInfo.retry}`,
        );
        // Wait for (and verify) the actual redirect target rather than
        // reading page.url() after a generic visibility assertion — pins
        // down the provider segment so a misrouted redirect fails loudly
        // here instead of silently reusing a stale/wrong URL below.
        await page.waitForURL(sourceOverviewUrl("jira"));
        await expect(page.getByRole("heading", { name: "Jira e2e project" })).toBeVisible();
        const sourceUrl = page.url();

        await page.goto(`${sourceUrl}/batches`);
        await expect(page.getByText(/No batches yet/)).toBeVisible();
        await expect(page.getByRole("link", { name: "Validate" })).toBeVisible();
        await expect(page.getByRole("link", { name: "CI job" })).toBeVisible();
    });

    test("seeded batches show status badges and link to their drilldown", async ({ page }) => {
        await page.goto(`/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/batches`);

        // Scope to the table body — "Completed" is also a column header
        // (the batch's completed_at timestamp column).
        const tbody = page.locator("tbody");
        await expect(tbody.getByText("Completed", { exact: true })).toBeVisible();
        await expect(tbody.getByText("Partial", { exact: true })).toBeVisible();

        // Only the ingestion-id cell (first column) is a link — the status
        // badge itself is not clickable.
        await page
            .locator("tbody tr", { has: page.getByText("Completed", { exact: true }) })
            .getByRole("link")
            .click();
        // The navigation signal (30 s nav timeout), not the 5 s expect default: the click is a client-side
        // navigation that is finished when the URL changes.
        // The wait has the 30 s navigation timeout, so a slow step would be invisible: its duration is printed
        // (like the warm-up lines) and a step over the 5 s that used to fail is named in the log.
        const navStartedAt = Date.now();
        await page.waitForURL(new RegExp(`/batches/${COMPLETED_BATCH_ID}$`));
        const navMs = Date.now() - navStartedAt;
        console.log(`customer-push batch drilldown navigation: ${navMs} ms`);
        if (navMs > 5_000)
            console.warn(`customer-push batch drilldown navigation took ${navMs} ms (over 5 s)`);
        await expect(page).toHaveURL(new RegExp(`/batches/${COMPLETED_BATCH_ID}$`));
    });

    test("batch detail renders rejected records with the correct empty-state copy", async ({
        page,
    }) => {
        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/batches/${PARTIAL_BATCH_ID}`,
        );
        await expect(page.getByRole("columnheader", { name: "Index" })).toBeVisible();
        await expect(
            page.getByRole("cell", { name: "missing_external_id", exact: true }),
        ).toBeVisible();

        await page.goto(
            `/org/admin/integrations/github/customer-push/${SEEDED_SOURCE_ID}/batches/${COMPLETED_BATCH_ID}`,
        );
        await expect(page.getByText("No rejected records.")).toBeVisible();
    });
});
