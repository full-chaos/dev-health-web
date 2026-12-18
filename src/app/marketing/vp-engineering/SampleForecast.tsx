"use client";

import { useId, useState } from "react";

// Precomputed with ops ForecastCapacity (d423b716), 2026-05-13 UTC, seed 42,
// 10,000 simulations. Synthetic daily completions from 15 April through 12 May:
// 1,1,2,0,0,0,1 / 0,2,1,0,0,2,1 / 2,0,1,0,0,1,1 / 1,2,0,0,0,1,1.
const scenarios = [
    {
        scope: "12 items",
        dates: ["29 May", "2 June", "5 June"],
        decision: "For a 2 June release, the current scope meets the 85% planning threshold.",
    },
    {
        scope: "18 items",
        dates: ["6 June", "11 June", "15 June"],
        decision:
            "Adding six items moves the 85% date nine days later. To keep 2 June as the target, review which items can wait.",
    },
] as const;

export function SampleForecast() {
    const [scenario, setScenario] = useState<(typeof scenarios)[number]>(scenarios[0]);
    const group = useId();
    return (
        <section
            id="example"
            tabIndex={-1}
            aria-labelledby="forecast-heading"
            className="mx-auto max-w-6xl scroll-mt-6 px-[min(6vw,1.5rem)]"
        >
            <div className="rounded-3xl border border-(--card-stroke) bg-(--card-80) p-[min(5vw,2.5rem)]">
                <p className="text-sm font-semibold text-(--accent-2)">
                    Synthetic data · 13 May 2026
                </p>
                <div className="mt-3 flex flex-wrap items-end justify-between gap-6">
                    <div className="max-w-xl">
                        <h2
                            id="forecast-heading"
                            className="font-(--font-display) text-3xl text-balance sm:text-4xl"
                        >
                            Checkout completion forecast
                        </h2>
                        <p className="mt-3 text-(--ink-muted)">
                            The team finished 21 items in 28 days, from 15 April to 12 May 2026.
                            What changes if you add six more items to the backlog?
                        </p>
                    </div>
                    <fieldset className="min-w-0">
                        <legend className="text-sm font-medium">Remaining work</legend>
                        <div className="mt-2 flex flex-wrap gap-2">
                            {scenarios.map((option) => (
                                <label
                                    key={option.scope}
                                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-(--card-stroke) px-4 py-2 text-sm has-checked:border-(--accent-2) has-checked:bg-(--accent-2)/10 has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
                                >
                                    <input
                                        type="radio"
                                        name={group}
                                        checked={scenario === option}
                                        onChange={() => setScenario(option)}
                                        className="accent-(--accent-2)"
                                    />
                                    {option.scope}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                </div>
                <div role="status" aria-atomic="true" className="mt-6">
                    <p className="text-sm text-(--ink-muted)">
                        Completion dates across 10,000 simulations
                    </p>
                    <dl className="mt-3 grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
                        {["50%", "85%", "95%"].map((share, index) => (
                            <div
                                key={share}
                                className={`rounded-2xl border p-4 ${share === "85%" ? "border-(--accent-2) bg-(--accent-2)/10" : "border-(--card-stroke) bg-(--card)"}`}
                            >
                                <dt className="text-sm font-medium">{share} finish by</dt>
                                <dd className="mt-1 font-(--font-display) text-3xl tabular-nums">
                                    {scenario.dates[index]}
                                </dd>
                            </div>
                        ))}
                    </dl>
                    <p className="mt-4 font-medium">{scenario.decision}</p>
                </div>
                <div className="mt-6 grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] gap-5 border-t border-(--card-stroke) pt-5 text-sm leading-relaxed text-(--ink-muted)">
                    <p>
                        Each simulation samples past daily completions until the backlog is empty.
                        The dates assume a similar pace. Use at least 14 days of history. If you
                        have less, widen the window or wait for more data.
                    </p>
                    <p>
                        Before changing the plan, check how long pull requests wait for review.
                        Compare review wait with work in progress to see where the team could use
                        help.
                    </p>
                </div>
            </div>
        </section>
    );
}
