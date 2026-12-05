import path from "node:path";
import { pathToFileURL } from "node:url";

export const NEXT_NO_REGISTRY_CHECK_URL = "https://registry.npmjs.org/-/package/next/dist-tags";

const preloadOption = `--import ${pathToFileURL(path.resolve(__dirname, "next-no-registry-check.mjs")).href}`;

/** NODE_OPTIONS for a `next dev` webServer: the existing value plus the registry-check guard. */
export function nextDevNodeOptions(
    existing: string | undefined = process.env.NODE_OPTIONS,
): string {
    const base = (existing ?? "").trim();
    if (base.includes(preloadOption)) return base;
    return base === "" ? preloadOption : `${base} ${preloadOption}`;
}

/** The access-token issuer the mock-backed e2e web servers pin (tests/mocks/mockTokens.ts). */
export const E2E_AUTH_ISSUER = "https://auth.e2e.test";

const authIssuerOption = `--import ${pathToFileURL(path.resolve(__dirname, "e2e-auth-issuer-fetch.mjs")).href}`;

/**
 * The env a web server needs to read the access tokens of the ops mock: the pinned issuer, the mock
 * origin its key reads are sent to, and NODE_OPTIONS with the guard that does the sending.
 */
export function e2eAuthEnv(mockOrigin: string): Record<string, string> {
    const base = nextDevNodeOptions();
    return {
        AUTH_ACCESS_TOKEN_ISSUER: E2E_AUTH_ISSUER,
        E2E_AUTH_ISSUER_ORIGIN: mockOrigin,
        NODE_OPTIONS: base.includes(authIssuerOption) ? base : `${base} ${authIssuerOption}`,
    };
}

// next dev prints "Compiling <route> ..." and "GET <route> 200 in <time>" lines without a wall-clock time. This
// prefixes each output line with the UTC time it was read (perl is in the runner image; one process, no fork per line).
const stampLines =
    "perl -MTime::HiRes=time -MPOSIX=strftime -ne 'BEGIN{$|=1} my $t=time; " +
    'printf("%s.%03dZ %s", strftime("%Y-%m-%dT%H:%M:%S", gmtime($t)), ($t-int($t))*1000, $_)\'';

const gcClockOption = `--import ${pathToFileURL(path.resolve(__dirname, "gc-clock.mjs")).href}`;

/**
 * CHAOS-14923: capture of a `next dev` server's output. With E2E_CAPTURE_DIR set (the e2e-onboarding job
 * sets it), the server's output goes to the job log AND to `$E2E_CAPTURE_DIR/dev-server-<name>.log`, which the job
 * uploads. Without it the command and the default (ignored) stdout are unchanged. The output is next's own
 * request and compile lines; nothing here prints the environment. The server also gets the ci/gc-clock.mjs
 * preload (it turns on --trace-gc, which NODE_OPTIONS refuses) added to its existing NODE_OPTIONS, never replacing
 * them, so GC pauses can be lined up with the request log. Every output line is prefixed with its UTC read time.
 */
export function captureDevServer(
    command: string,
    name: string,
): { command: string; stdout: "pipe" | "ignore" } {
    if (!process.env.E2E_CAPTURE_DIR) return { command, stdout: "ignore" };
    return {
        command: `mkdir -p "$E2E_CAPTURE_DIR" && export NODE_OPTIONS="\${NODE_OPTIONS:-} ${gcClockOption}" && ( ${command} ) 2>&1 | ${stampLines} | tee -a "$E2E_CAPTURE_DIR/dev-server-${name}.log"`,
        stdout: "pipe",
    };
}
