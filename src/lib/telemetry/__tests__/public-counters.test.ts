// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TELEMETRY_OPT_OUT_KEY } from "../config";
import { countPublicStep } from "../public-counters";
import { marketingSteps, type MarketingStep } from "../marketing";

const send = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
    vi.stubGlobal("fetch", send);
    vi.stubEnv("NEXT_PUBLIC_TELEMETRY_ENABLED", "true");
    sessionStorage.clear();
    const preferences = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (name: string) => preferences.get(name) ?? null,
        setItem: (name: string, value: string) => preferences.set(name, value),
        clear: () => preferences.clear(),
    });
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.useRealTimers();
});

it("sends each permitted counter once with no added context", () => {
    localStorage.setItem("userId", "private");
    for (const step of marketingSteps) {
        countPublicStep(step);
        countPublicStep(step);
    }
    for (const invalid of ["arbitrary text", "/path?q=private", "org@example.com", "__proto__"]) {
        countPublicStep(invalid as MarketingStep);
    }
    expect(send.mock.calls).toEqual(
        marketingSteps.map((step) => [
            "/marketing/events",
            {
                method: "POST",
                credentials: "omit",
                referrerPolicy: "no-referrer",
                redirect: "error",
                keepalive: true,
                headers: { "X-Marketing-Step": step },
            },
        ]),
    );
    expect(JSON.stringify(sessionStorage)).not.toContain("private");
});

it("keeps first arrivals distinct until 30 minutes of inactivity", () => {
    vi.useFakeTimers();
    countPublicStep("sample_rendered");
    countPublicStep("sample_shown");
    vi.advanceTimersByTime(29 * 60_000);
    countPublicStep("sample_rendered");
    vi.advanceTimersByTime(29 * 60_000);
    countPublicStep("sample_rendered");
    vi.advanceTimersByTime(30 * 60_000);
    countPublicStep("sample_shown");
    countPublicStep("sample_rendered");
    expect(send.mock.calls.map(([, init]) => init.headers["X-Marketing-Step"])).toEqual([
        "sample_direct",
        "sample_shown",
        "sample_shown",
        "sample_opened",
    ]);
});

it("rechecks privacy controls before storage or delivery", () => {
    vi.stubEnv("NEXT_PUBLIC_TELEMETRY_ENABLED", "false");
    countPublicStep("team_selected");
    vi.stubEnv("NEXT_PUBLIC_TELEMETRY_ENABLED", "true");
    localStorage.setItem(TELEMETRY_OPT_OUT_KEY, "true");
    countPublicStep("community_selected");
    countPublicStep("sample_activated");
    localStorage.clear();
    vi.stubGlobal("navigator", { doNotTrack: "1" });
    countPublicStep("enterprise_selected");
    vi.stubGlobal("navigator", { globalPrivacyControl: true });
    countPublicStep("guide_outbound");
    vi.stubGlobal("navigator", {});
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
        throw new Error("blocked");
    });
    countPublicStep("sample_shown");
    expect(send).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
});
