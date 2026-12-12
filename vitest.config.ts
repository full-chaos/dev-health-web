import path from "node:path";
import { defineConfig } from "vitest/config";
import { vitestReporters } from "./ci/vitest-reporters";

export default defineConfig({
    resolve: {
        alias: {
            "@": path.resolve(__dirname, "./src"),
            "server-only": path.resolve(__dirname, "./src/test/server-only.ts"),
            // Unit tests exercise the server variant (the real session read, with `@/lib/auth`
            // mocked by the test). The bundler picks the variant by condition; see package.json.
            "#server-session": path.resolve(__dirname, "./src/lib/serverSession.server.ts"),
            "#server-env": path.resolve(__dirname, "./src/lib/serverEnv.server.ts"),
        },
    },
    test: {
        globalSetup: ["./ci/vitest-global-setup.ts"],
        // CHAOS-12901: one bounded limit for every unit and component test instead of vitest's
        // 5 s test / 10 s hook defaults, which fail heavy-setup files when the host is loaded.
        // Measured on 4 pinned CPUs with 32 workers: main failed 33 files on the defaults; with a
        // 30 s bound the slowest passing test took 26.9 s, so 40 s keeps a margin of about 1.5x.
        // The bound stays finite so a real hang still fails.
        // CHAOS-13768: with VITEST_JUNIT_FILE set (the unit job) a JUnit file is written next to the default output.
        reporters: vitestReporters(process.env),
        testTimeout: 40_000,
        hookTimeout: 40_000,
        // Component tests use jsdom; lib/util tests keep node environment.
        // Projects allow different environments per directory.
        projects: [
            {
                extends: true,
                test: {
                    name: "unit",
                    environment: "node",
                    // next-auth imports `next/server` without an extension, which Node's ESM
                    // resolver refuses for an external dependency. Inlined, Vite resolves it, so
                    // a test can run the real handlers (CHAOS-12088 session endpoint test).
                    server: { deps: { inline: ["next-auth"] } },
                    setupFiles: ["src/test/refreshBackoffMemo.setup.ts"],
                    include: [
                        "src/lib/**/__tests__/**/*.test.ts",
                        "src/utils/**/__tests__/**/*.test.ts",
                        "src/data/**/__tests__/**/*.test.ts",
                        "src/components/**/*.test.ts",
                        "src/app/**/*.test.ts",
                        "scripts/**/__tests__/**/*.test.mjs",
                        "ci/**/__tests__/**/*.test.ts",
                        "tests/mocks/**/*.test.ts",
                        // CHAOS-3219 Phase 4 Lane 4d. The Wave 4 access matrix
                        // runs only under an armed Compose launcher, so its
                        // false-green guard cannot be proven by that suite —
                        // the guard exists precisely for the case where that
                        // suite executes nothing. Its control lives here
                        // instead, in the required unit job, where it always
                        // runs.
                        "tests/live/**/__tests__/**/*.test.ts",
                    ],
                },
            },
            {
                extends: true,
                test: {
                    name: "components",
                    environment: "jsdom",
                    // ask-dev ships TypeScript source through its `exports`, as `next.config.js`'s
                    // `transpilePackages` says: Node cannot load it, so Vite compiles it here too.
                    server: { deps: { inline: ["@full-chaos/ask-dev"] } },
                    // Node 26 defines a global `localStorage` accessor that yields `undefined`
                    // without `--localstorage-file`; vitest's jsdom environment will not
                    // overwrite an existing global, so `window.localStorage.clear` threw
                    // (CHAOS-12144). Turning the Node feature off lets jsdom's own Storage
                    // (same realm as the test's `Storage.prototype`) become the global.
                    // Accepted by Node 22 and 26.
                    execArgv: ["--no-experimental-webstorage"],
                    globals: true,
                    setupFiles: ["src/test/setup.ts"],
                    include: [
                        "src/components/**/*.test.tsx",
                        "src/app/**/*.test.tsx",
                        "src/lib/**/__tests__/**/*.test.tsx",
                    ],
                },
            },
        ],
        coverage: {
            provider: "v8",
            include: ["src/components/**", "src/app/**"],
            reporter: ["text", "lcov"],
        },
    },
});
