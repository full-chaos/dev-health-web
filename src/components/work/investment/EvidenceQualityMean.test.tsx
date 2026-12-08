import { describe, expect, it, vi } from "vitest";

import { EvidenceDrawerProvider } from "@/components/evidence/EvidenceDrawerProvider";
import type { MetricFilter } from "@/lib/filters/types";
import type { InvestmentMixAggregate } from "@/lib/investmentMix";
import { render, screen, within } from "@/test/utils";

import { ConfidencePanel } from "./ConfidencePanel";
import { ReadWithContextCard } from "./ReadWithContextCard";
import type { MixExplanationState } from "./types";

vi.mock("next/navigation", () => ({ usePathname: () => "/investment" }));
vi.mock("@/components/charts/SparklineChart", () => ({ SparklineChart: () => null }));

const filters: MetricFilter = {
    scope: { level: "org", ids: ["org-1"] },
    time: { range_days: 90, compare_days: 90 },
    who: {},
    what: {},
    why: {},
    how: {},
};

const mixExplanation: MixExplanationState = {
    data: {
        status: "valid",
        summary: "Example investment mix",
        top_findings: [],
        confidence: {
            level: "low",
            quality_mean: 0.35,
            quality_stddev: 0.3,
            band_mix: { high: 2, moderate: 4, low: 14 },
            drivers: [],
        },
        what_to_check_next: [],
        anti_claims: [],
    },
    filtersKey: "org-1:90d",
    focus: { theme: null, subcategory: null },
};

const evidenceQualityStats = {
    mean: 0.71,
    stddev: 0.12,
    band_counts: { high: 20, moderate: 12, low: 8 },
    total: 40,
} satisfies NonNullable<InvestmentMixAggregate["evidence_quality_stats"]>;

function renderPanel(stats: InvestmentMixAggregate["evidence_quality_stats"] | null) {
    const investmentMix = {
        theme_distribution: { quality: 1 },
        subcategory_distribution: {},
        // Exercise a runtime null even though the aggregate type models missing stats as optional.
        evidence_quality_stats: stats as InvestmentMixAggregate["evidence_quality_stats"],
    } satisfies InvestmentMixAggregate;
    render(
        <ConfidencePanel
            filters={filters}
            workUnits={[]}
            investmentMix={investmentMix}
            mixExplanation={mixExplanation}
            teamCategoryFlow={null}
            repoTeamFlow={null}
            isCategoryFlowLoading={false}
        />,
    );
}

function renderContextCard(
    stats?: InvestmentMixAggregate["evidence_quality_stats"],
    explanation: MixExplanationState = mixExplanation,
) {
    const statsProps = stats ? { evidenceQualityStats: stats } : {};
    render(
        <EvidenceDrawerProvider>
            <ReadWithContextCard
                {...statsProps}
                mixExplanation={explanation}
                mixExplainKey={mixExplanation.filtersKey}
                teamCategoryFlow={null}
                repoTeamFlow={null}
                isCoverageLoading={false}
                confidenceHref="/investment?tab=confidence"
            >
                <p>Example explanation</p>
            </ReadWithContextCard>
        </EvidenceDrawerProvider>,
    );
}

describe("ConfidencePanel mean evidence quality", () => {
    it("shows the served mean and spread when both sources are present", () => {
        renderPanel(evidenceQualityStats);

        expect(screen.getByTestId("confidence-tile-level")).toHaveTextContent("Low");
        const tile = screen.getByTestId("confidence-tile-mean");
        expect(tile).toHaveTextContent("71%");
        expect(tile).toHaveTextContent("± 12%");
        expect(tile).not.toHaveTextContent("35%");
    });

    it("shows the explanation mean and spread when served stats are null", () => {
        renderPanel(null);

        const tile = screen.getByTestId("confidence-tile-mean");
        expect(tile).toHaveTextContent("35%");
        expect(tile).toHaveTextContent("± 30%");
    });
});

describe("ReadWithContextCard mean evidence quality", () => {
    it("shows the served mean and spread when both sources are present", () => {
        renderContextCard(evidenceQualityStats);

        const quality = within(screen.getByTestId("context-quality"));
        expect(quality.getByText("Confidence caveat")).toBeInTheDocument();
        expect(quality.getByText(/^Mean evidence quality:/)).toHaveTextContent(
            "Mean evidence quality: 71% ± 12%",
        );
    });

    it("shows the explanation mean and spread when served stats are absent", () => {
        renderContextCard();

        expect(screen.getByText(/^Mean evidence quality:/)).toHaveTextContent(
            "Mean evidence quality: 35% ± 30%",
        );
    });
});

describe("ReadWithContextCard mean evidence quality without a usable explanation", () => {
    const noExplanation: MixExplanationState = { ...mixExplanation, data: null };
    const llmUnavailable: MixExplanationState = {
        ...mixExplanation,
        data: { ...mixExplanation.data!, status: "llm_unavailable" },
    };
    const otherWindow: MixExplanationState = { ...mixExplanation, filtersKey: "org-1:30d" };

    it.each([
        ["no explanation data", noExplanation],
        ["an llm_unavailable explanation", llmUnavailable],
        ["an explanation for another window", otherWindow],
    ])("shows the served mean and spread with %s", (_state, explanation) => {
        renderContextCard(evidenceQualityStats, explanation);

        const quality = within(screen.getByTestId("context-quality"));
        expect(quality.getByText(/^Mean evidence quality:/)).toHaveTextContent(
            "Mean evidence quality: 71% ± 12%",
        );
        expect(quality.queryByText("Confidence caveat")).toBeNull();
        expect(quality.queryByText("unavailable")).toBeNull();
    });

    it("shows unavailable with no served stats and no explanation", () => {
        renderContextCard(undefined, noExplanation);

        expect(screen.getByTestId("context-quality")).toHaveTextContent("unavailable");
        expect(screen.queryByText(/^Mean evidence quality:/)).toBeNull();
    });
});
