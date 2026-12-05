import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logger", () => ({
    logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
        child: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
    },
}));

vi.mock("next-auth/react", () => ({
    useSession: () => ({
        data: { user: { id: "user-1", org_id: "org-1" }, expires: "2099-01-01" },
        status: "authenticated",
        update: vi.fn(),
    }),
    getSession: vi.fn(),
}));

import { acrBrowserClientOff, acrBrowserClientOn } from "@/test/acrBrowserClient";

/**
 * CHAOS-14938: in test mode, availability and the conversation read one transport decision. Test
 * mode is a build constant read when the Ask Dev modules load, so each cell loads them fresh (with
 * React and Testing Library, so one React runs the tree) after it sets the variable. Nothing here
 * mocks the decision: the real provider and the real hooks answer.
 */

const STREAM_KEY = "ask-dev:test-mode-stream";
const ANSWER_KEY = "ask-dev:test-mode-answer";
const ENTITLED = { ask_dev: true };
const REFUSAL_TURN = {
    question: "Which projects are at risk?",
    refusal: {
        type: "error",
        reserved_result_id: "result_00000000000000000000000000000001",
        error: {
            schema_version: "error.v1",
            request_id: "request_test_14938",
            error: {
                code: "budget_refusal",
                message: "The question is over budget.",
                http_status: 429,
                retryable: false,
            },
        },
    },
};

async function load(testMode: boolean) {
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_DEV_HEALTH_TEST_MODE", testMode ? "true" : "false");
    const rtl = await import("@testing-library/react");
    const tier = await import("@/components/admin/AdminTierContext");
    const context = await import("../conversation/AskDevConversationContext");
    const chat = await import("../conversation/chatSource");
    const fake = await import("../conversation/__tests__/fakeTransport");
    const availability = await import("../useAskDevAvailability");
    const decision = await import("../conversation/askDevTransport");
    return { rtl, tier, context, chat, fake, availability, decision };
}

type Loaded = Awaited<ReturnType<typeof load>>;
let loaded: Loaded | undefined;

function renderProbe(modules: Loaded, tree?: ReactNode, transport?: unknown) {
    const { AdminTierProvider } = modules.tier;
    const { AskDevConversationProvider, useAskDevConversation } = modules.context;
    const { useAskDevAvailability } = modules.availability;
    const { useAskDevChatSource } = modules.chat;
    function Probe() {
        const availability = useAskDevAvailability();
        const conversation = useAskDevConversation();
        const source = useAskDevChatSource();
        const snapshot = source?.getSnapshot();
        return (
            <output data-testid="probe">
                {JSON.stringify({
                    availability,
                    hasStore: conversation !== null,
                    composerHidden: snapshot?.composerHidden === true,
                    turns: snapshot?.turns.length ?? null,
                })}
            </output>
        );
    }
    modules.rtl.render(
        <AdminTierProvider tier="team" features={ENTITLED}>
            <AskDevConversationProvider
                {...(transport === undefined ? {} : { transport: transport as never })}
            >
                {tree}
                <Probe />
            </AskDevConversationProvider>
        </AdminTierProvider>,
    );
    return JSON.parse(modules.rtl.screen.getByTestId("probe").textContent ?? "{}") as {
        availability: string;
        hasStore: boolean;
        composerHidden: boolean;
        turns: number | null;
    };
}

beforeEach(() => {
    window.sessionStorage.clear();
    vi.stubGlobal("BroadcastChannel", undefined);
    acrBrowserClientOff();
});

afterEach(() => {
    loaded?.rtl.cleanup();
    loaded = undefined;
    acrBrowserClientOff();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe("test mode: availability and the conversation read one transport", () => {
    it("R1: no script, availability on => the conversation has a transport", async () => {
        loaded = await load(true);
        const probe = renderProbe(loaded);
        expect(probe.availability).toBe("on");
        expect(probe.hasStore).toBe(true);
    });

    it("R2: a script that is not an array, availability on => the conversation has a transport", async () => {
        window.sessionStorage.setItem(STREAM_KEY, "{}");
        loaded = await load(true);
        const probe = renderProbe(loaded);
        expect(probe.availability).toBe("on");
        expect(probe.hasStore).toBe(true);
    });

    it("C1: a script that is an array => on, with a transport", async () => {
        window.sessionStorage.setItem(STREAM_KEY, "[]");
        loaded = await load(true);
        const probe = renderProbe(loaded);
        expect(probe.availability).toBe("on");
        expect(probe.hasStore).toBe(true);
    });

    it("C2: test mode off, no browser ACR client => off, no transport (prod shape)", async () => {
        loaded = await load(false);
        const probe = renderProbe(loaded);
        expect(probe.availability).toBe("off");
        expect(probe.hasStore).toBe(false);
    });

    it("C3: test mode off, browser ACR client on => on, with a transport (prod shape)", async () => {
        acrBrowserClientOn();
        loaded = await load(false);
        const probe = renderProbe(loaded);
        expect(probe.availability).toBe("on");
        expect(probe.hasStore).toBe(true);
    });

    it("G1b: test mode on with a stored test turn: the read-only turn wins over the live source", async () => {
        window.sessionStorage.setItem(ANSWER_KEY, JSON.stringify(REFUSAL_TURN));
        loaded = await load(true);
        const transport = new loaded.fake.FakeTransport();
        const probe = renderProbe(loaded, undefined, transport);
        expect(probe.composerHidden).toBe(true);
        expect(probe.turns).toBeGreaterThan(0);
    });

    it("C4: test mode on with the browser ACR client on: the ACR transport, not the test one", async () => {
        acrBrowserClientOn();
        loaded = await load(true);
        expect(loaded.decision.askDevTransportKind()).toBe("acr");
    });

    it("G1: test mode off ignores a stored test turn: the live source, no read-only turns", async () => {
        window.sessionStorage.setItem(ANSWER_KEY, JSON.stringify(REFUSAL_TURN));
        loaded = await load(false);
        const transport = new loaded.fake.FakeTransport();
        const probe = renderProbe(loaded, undefined, transport);
        expect(probe.hasStore).toBe(true);
        expect(probe.composerHidden).toBe(false);
        expect(probe.turns).toBe(0);
    });
});
