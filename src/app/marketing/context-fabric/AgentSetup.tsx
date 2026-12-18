import { CTA_LABELS } from "@/lib/design/cta";

export function AgentSetup() {
    return (
        <div className="mt-6 border-t border-(--card-stroke) pt-6">
            <p className="text-sm leading-relaxed text-(--ink-muted)">
                For hosted Dev Health, connect a compatible agent to the hosted Model Context
                Protocol (MCP) server. If you run your own server, use your deployment’s address
                instead. Your agent needs permission to read the requested evidence.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-5 text-sm font-semibold text-(--accent-2)">
                <a
                    href="https://github.com/full-chaos/context-fabric-agents"
                    className="hover:underline"
                >
                    {CTA_LABELS.connectAgentViaMcp}
                </a>
                <a
                    href="https://github.com/full-chaos/context-fabric-agents/blob/main/docs/self-hosted.md"
                    className="hover:underline"
                >
                    {CTA_LABELS.selfHostedAgentSetup}
                </a>
            </div>
        </div>
    );
}
