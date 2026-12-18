"use client";

import { countPublicStep } from "@/lib/telemetry/public-counters";
import { useEffect, useId, useState } from "react";
import { EvidenceFact, EvidenceFactList } from "@/components/evidence/EvidenceFacts";

export function DeliveryInvestigation() {
    const rolloutGroup = useId();
    const [recorded, setRecorded] = useState(true);
    const [selected, setSelected] = useState(false);
    useEffect(() => {
        countPublicStep("sample_rendered");
        if (selected) countPublicStep("evidence_viewed");
    }, [selected, recorded]);
    return (
        <section
            aria-label="Checkout investigation"
            className="@container mt-8 grid grid-cols-1 gap-6 rounded-3xl border border-(--card-stroke) bg-(--card-80) p-3 wrap-anywhere sm:p-8 lg:grid-cols-2"
        >
            <div className="min-w-0 @max-2xs:[&_dl>div]:flex-col @max-2xs:[&_dl>div]:items-start @max-2xs:[&_dd]:ml-0 @max-2xs:[&_dd]:text-left">
                <h2 className="font-(--font-display) text-2xl">Checkout · Delivery evidence</h2>
                <p className="mt-2 mb-4 text-sm text-(--ink-muted)">12 May 2026 · All times UTC</p>
                <EvidenceFactList aria-label="Delivery records">
                    <EvidenceFact label="Linear · SHOP-42" value="09:15 · In Progress" />
                    <EvidenceFact
                        label="GitHub · PR #318"
                        value="10:24 · Merged · Linked to SHOP-42"
                    />
                    <EvidenceFact
                        label="GitHub Actions · Run 87"
                        value="10:31 · Passed for PR #318"
                    />
                    <EvidenceFact
                        label="GitHub Deployments · Production"
                        value="10:42 · Deployed build 87"
                    />
                    <EvidenceFact
                        label="Feature flags · New checkout"
                        value={recorded ? "11:00 · Pilot group enabled" : "No rollout record"}
                    />
                </EvidenceFactList>
            </div>
            <div className="min-w-0">
                <fieldset className="min-w-0">
                    <legend className="text-sm font-medium">Choose the available evidence</legend>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {[
                            { label: "Rollout recorded", available: true },
                            { label: "Rollout missing", available: false },
                        ].map(({ label, available }) => (
                            <label
                                key={label}
                                className="flex cursor-pointer items-center gap-2 rounded-xl border border-(--card-stroke) px-3 py-3 text-sm has-checked:border-(--accent-2) has-checked:bg-(--accent-2)/10 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--accent-2)"
                            >
                                <input
                                    type="radio"
                                    name={rolloutGroup}
                                    className="accent-(--accent-2)"
                                    checked={recorded === available}
                                    onChange={() => {
                                        setRecorded(available);
                                        setSelected(true);
                                    }}
                                />
                                {label}
                            </label>
                        ))}
                    </div>
                </fieldset>
                <div
                    role="status"
                    aria-atomic="true"
                    className="mt-5 rounded-2xl border border-(--accent)/35 bg-(--accent)/10 p-3 sm:p-5"
                >
                    <p className="mb-2 text-xs font-semibold text-(--accent-text)">
                        Illustrative AI answer · Synthetic data
                    </p>
                    <h3 className="font-(--font-display) text-2xl">
                        {recorded
                            ? "Evidence suggests pilot access"
                            : "Availability remains unconfirmed"}
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed">
                        {recorded
                            ? "The rollout record suggests the pilot group can use the new checkout. Check for remaining work before closing SHOP-42."
                            : "The checkout appears to have deployed, but the records do not show who has access. Check the rollout before closing SHOP-42."}
                    </p>
                </div>
            </div>
        </section>
    );
}
