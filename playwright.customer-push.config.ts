import { defineConfig, type ReporterDescription } from "@playwright/test";
import { captureDevServer, e2eAuthEnv } from "./ci/next-dev-env";

const isCI = process.env.CI === "true" || process.env.CI === "1";
const resultsDirectory =
    process.env.PLAYWRIGHT_RESULTS_DIR ?? "test-results/playwright/customer-push";
const htmlReportDirectory =
    process.env.PLAYWRIGHT_HTML_REPORT ?? "test-results/playwright-html/customer-push";
const mockServerPort = Number(process.env.PLAYWRIGHT_CUSTOMER_PUSH_MOCK_PORT ?? "8004");
const webServerPort = Number(process.env.PLAYWRIGHT_CUSTOMER_PUSH_WEB_PORT ?? "3004");
const baseURL = `http://127.0.0.1:${webServerPort}`;
const mockServerURL = `http://127.0.0.1:${mockServerPort}`;
const authFile = "test-results/.auth/state.json";
// CHAOS-14923: with E2E_CAPTURE_DIR set, every try keeps its trace and the request-log reporter writes one
// line per request (start, duration, status). Without it nothing changes.
const captureRequests = Boolean(process.env.E2E_CAPTURE_DIR);
const requestLogReporter: ReporterDescription[] = captureRequests
    ? [["./ci/playwright-request-log.ts", { name: "customer-push" }]]
    : [];
const devServer = captureDevServer(
    `npm run dev -- --webpack --hostname 127.0.0.1 --port ${webServerPort}`,
    "customer-push",
);

export default defineConfig({
    testDir: "./tests",
    outputDir: resultsDirectory,
    workers: 1,
    retries: isCI ? 2 : 0,
    forbidOnly: isCI,
    reporter: [
        ["list"],
        ...requestLogReporter,
        ["html", { outputFolder: htmlReportDirectory, open: "never" }],
        ["junit", { outputFile: `${resultsDirectory}/junit.xml` }],
    ],
    projects: [
        { name: "customer-push-auth-setup", testMatch: /auth\.setup\.ts/ },
        {
            name: "customer-push",
            testMatch: /admin-customer-push\.spec\.ts/,
            dependencies: ["customer-push-auth-setup"],
            use: { storageState: authFile },
        },
    ],
    use: {
        baseURL,
        headless: true,
        trace: captureRequests ? "on" : "retain-on-failure",
        video: "retain-on-failure",
        screenshot: "only-on-failure",
    },
    webServer: [
        {
            command: "npx tsx ./tests/mocks/http-server.ts",
            url: `${mockServerURL}/health`,
            reuseExistingServer: false,
            timeout: 30_000,
            env: { MOCK_SERVER_PORT: String(mockServerPort) },
        },
        {
            command: devServer.command,
            url: baseURL,
            reuseExistingServer: false,
            timeout: 120_000,
            stdout: devServer.stdout,
            env: {
                ...e2eAuthEnv(mockServerURL),
                PLAYWRIGHT_TEST: "true",
                DEV_HEALTH_TEST_MODE: "true",
                NEXT_PUBLIC_DEV_HEALTH_TEST_MODE: "true",
                NEXT_PUBLIC_GUIDED_ONBOARDING: "false",
                BACKEND_URL: mockServerURL,
            },
        },
    ],
});
