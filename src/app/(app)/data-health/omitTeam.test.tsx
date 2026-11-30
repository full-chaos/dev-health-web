import { beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@/test/utils";

import {
    DataHealthIdentityDocument,
    GetConnectorsDataHealthDocument,
    GetMappingCoverageHealthDocument,
    MetricLineageDocument,
} from "@/lib/graphql/__generated__/graphql";
import DataHealthOverviewPage from "./page";
import ConnectorsHealthPage from "./connectors/page";
import MappingHealthPage from "./mapping/page";

// The org view sends no team: no variable, no literal, no org id, no pseudo team.

vi.mock("next/navigation", () => ({
    usePathname: () => "/data-health",
    useSearchParams: () => new URLSearchParams(),
    useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/lib/auth", () => ({
    requireSession: vi.fn(async () => ({ user: { org_id: "org-synthetic" } })),
}));

const graphqlFetch = vi.fn();
vi.mock("@/lib/graphql/urqlClient", () => ({
    graphqlFetch: (...args: unknown[]) => graphqlFetch(...args),
}));

beforeEach(() => {
    graphqlFetch.mockReset();
    graphqlFetch.mockResolvedValue({
        dataHealth: {
            connectors: [],
            identityMapping: { unmappedCount: 0 },
            mappingCoverage: {
                deployments: { totalRepos: 0, coveredRepos: 0, coveragePct: 0 },
                workItems: { totalRepos: 0, coveredRepos: 0, coveragePct: 0 },
            },
        },
    });
});

describe("data-health org view omits the team", () => {
    it("the four documents select dataHealth with no argument and take no team variable", () => {
        for (const doc of [
            DataHealthIdentityDocument,
            GetConnectorsDataHealthDocument,
            GetMappingCoverageHealthDocument,
            MetricLineageDocument,
        ]) {
            const text = doc.toString();
            expect(text).toMatch(/dataHealth \{/u);
            expect(text).not.toMatch(/team/iu);
            expect(text).not.toContain('"ALL"');
        }
    });

    it("the overview page sends no variables", async () => {
        render(await DataHealthOverviewPage());
        expect(graphqlFetch).toHaveBeenCalledTimes(3);
        for (const call of graphqlFetch.mock.calls) expect(call.length).toBe(1);
    });

    it("the connectors page sends no variables", async () => {
        render(await ConnectorsHealthPage());
        expect(graphqlFetch).toHaveBeenCalledTimes(1);
        expect(graphqlFetch.mock.calls[0]).toHaveLength(1);
    });

    it("the mapping page sends no variables", async () => {
        render(await MappingHealthPage());
        expect(graphqlFetch).toHaveBeenCalledTimes(1);
        expect(graphqlFetch.mock.calls[0]).toHaveLength(1);
    });
});
