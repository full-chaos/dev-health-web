"use client";

import { useState } from "react";
import { EvidenceFact, EvidenceFactList } from "@/components/evidence/EvidenceFacts";

export function DeliveryInvestigation() {
    const [recorded, setRecorded] = useState(true);
    return (
        <div className="mt-8 grid gap-6 rounded-3xl border border-(--card-stroke) bg-(--card-80) p-5 sm:p-8 lg:grid-cols-2">
            <div>
                <h2 className="font-(--font-display) text-2xl">Checkout · Delivery evidence</h2>
                <p className="mt-2 mb-4 text-sm text-(--ink-muted)">12 May 2026 · All times UTC</p>
                <EvidenceFactList aria-label="Delivery records">
                    <EvidenceFact label="Linear · SHOP-42" value="09:15 · In Progress" />
                    <EvidenceFact
                        label="GitHub · PR #318"
                        value={
                            <>
                                10:24 · Merged ·{" "}
                                <span className="whitespace-nowrap">Linked to SHOP-42</span>
                            </>
                        }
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
            <div>
                <fieldset>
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
                                    name="rollout"
                                    className="accent-(--accent-2)"
                                    checked={recorded === available}
                                    onChange={() => setRecorded(available)}
                                />
                                {label}
                            </label>
                        ))}
                    </div>
                </fieldset>
                <div
                    role="status"
                    aria-atomic="true"
                    className="mt-5 rounded-2xl border border-(--accent)/35 bg-(--accent)/10 p-5"
                >
                    <h3 className="font-(--font-display) text-2xl">
                        {recorded
                            ? "Access confirmed for the pilot group"
                            : "Availability is unconfirmed"}
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed">
                        {recorded
                            ? "The checkout deployed. The flag confirms access for the pilot group. Check for remaining work before closing SHOP-42."
                            : "The checkout deployed. Without a flag record, we cannot tell who has access. Check the rollout before closing SHOP-42."}
                    </p>
                </div>
            </div>
        </div>
    );
}
