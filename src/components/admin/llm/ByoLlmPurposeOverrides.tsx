"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/shared/Button";
import { CTA_LABELS } from "@/lib/design/cta";
import { Section } from "@/components/ui/Section";
import { notifyByoLlmConfigChanged, onByoLlmConfigChanged } from "@/lib/admin/byoLlmConfigChanges";
import { READ_FAILED_MESSAGE } from "@/lib/readFailure";
import {
    TARGET_CHANGE_NEEDS_KEY_MESSAGE,
    categorizeRefusalMessage,
} from "@/lib/admin/categorizeRefusals";
import { connectionChanged, keyAfterConnectionChange } from "@/lib/admin/apiKeyReset";
import {
    CATEGORIZE_PROVIDERS,
    categorizeProviderFor,
    LLM_PROVIDERS,
    LLM_PROVIDER_LABELS,
    LLM_PURPOSES,
    isUnreadableSettings,
    LLM_PURPOSE_LABELS,
    type LLMPurpose,
    type LLMPurposeSettings,
    type LLMPurposeUpsert,
    type LLMSettingsActionResult,
    type LLMSettingsResponse,
} from "@/lib/admin/types";

export type ByoLlmPurposeOverridesProps = {
    loadSettingsAction: () => Promise<LLMSettingsActionResult<LLMSettingsResponse>>;
    loadPurposeAction: (
        purpose: LLMPurpose,
    ) => Promise<LLMSettingsActionResult<LLMPurposeSettings>>;
    saveAction: (data: LLMPurposeUpsert) => Promise<LLMSettingsActionResult<LLMPurposeSettings>>;
    removeAction: (
        purpose: LLMPurpose,
    ) => Promise<LLMSettingsActionResult<{ deleted: boolean; purpose: string }>>;
};

const inputClass =
    "w-full rounded-lg border border-(--card-stroke) bg-(--card-70) px-3 py-2 text-sm focus:border-(--accent-2) focus:outline-none";
const labelClass = "mb-1 block text-xs font-medium uppercase tracking-wide text-(--ink-muted)";

const PURPOSE_HELP: Record<LLMPurpose, string> = {
    investigate: "Answering a question: the heavier model for complex investigations.",
    explain: "Short explanations of a chart or work unit: a smaller, cheaper model fits.",
    categorize:
        "Sorting work into categories: runs on your own Cloudflare Workers AI or TypeSafe account.",
};

function providerLabel(provider: string): string {
    const categorize = categorizeProviderFor(provider);
    if (categorize) return categorize.label;
    return LLM_PROVIDER_LABELS[provider as keyof typeof LLM_PROVIDER_LABELS] ?? provider;
}

type Loaded = {
    defaultProvider: string | null;
    defaultBaseUrl: string;
    hasDefaultKey: boolean;
    optedIn: boolean;
    overrides: Partial<Record<LLMPurpose, LLMPurposeSettings>>;
};

function initialCategorizeProvider(stored: LLMPurposeSettings | undefined): string {
    return categorizeProviderFor(stored?.provider)?.value ?? CATEGORIZE_PROVIDERS[0].value;
}

function initialCategorizeModel(stored: LLMPurposeSettings | undefined): string {
    const provider = categorizeProviderFor(initialCategorizeProvider(stored))!;
    return stored?.model ?? provider.models[0];
}

export function ByoLlmPurposeOverrides({
    loadSettingsAction,
    loadPurposeAction,
    saveAction,
    removeAction,
}: ByoLlmPurposeOverridesProps) {
    const [loaded, setLoaded] = useState<Loaded | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);

    const load = useCallback(async () => {
        const result = await loadSettingsAction();
        if (!result.data) {
            setLoaded(null);
            // 402/403 mean BYO is gated, and a 409 llm_settings_undecryptable means the saved key cannot be
            // read (CHAOS-12173): the default section above says so and offers Replace and Remove.
            const ownedAbove =
                result.status === 402 || result.status === 403 || isUnreadableSettings(result);
            setLoadError(ownedAbove ? null : READ_FAILED_MESSAGE);
            return;
        }
        const optedIn = result.data.categorize_byo === true;
        const overrides = { ...result.data.purposes };
        // The default read lists no categorize override; only an opted-in org may read it (else 400).
        if (optedIn && !overrides.categorize) {
            const categorize = await loadPurposeAction("categorize");
            if (categorize.data) {
                overrides.categorize = categorize.data;
            } else if (categorize.status !== 404) {
                setLoaded(null);
                setLoadError(READ_FAILED_MESSAGE);
                return;
            }
        }
        setLoadError(null);
        setLoaded({
            defaultProvider: result.data.provider ?? null,
            defaultBaseUrl: result.data.base_url ?? "",
            hasDefaultKey: Boolean(result.data.api_key),
            optedIn,
            overrides,
        });
    }, [loadSettingsAction, loadPurposeAction]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- load on mount
        void load();
    }, [load]);

    // A save, Replace or Remove in the default section changes what this section shows.
    useEffect(() => onByoLlmConfigChanged(() => void load()), [load]);

    if (loadError) {
        return (
            <Section title="Models per purpose" description={loadError}>
                <Button variant="secondary" onClick={() => void load()}>
                    {CTA_LABELS.retry}
                </Button>
            </Section>
        );
    }
    if (!loaded || !loaded.defaultProvider) return null;

    const purposes: LLMPurpose[] = loaded.optedIn ? [...LLM_PURPOSES, "categorize"] : LLM_PURPOSES;

    return (
        <Section
            title="Models per purpose"
            description="Optional. Each purpose uses the default configuration above unless you set its own model."
        >
            <div className="flex flex-col gap-6">
                {purposes.map((purpose) => (
                    <PurposeForm
                        key={purpose}
                        purpose={purpose}
                        loaded={loaded}
                        saveAction={saveAction}
                        removeAction={removeAction}
                        onChanged={load}
                    />
                ))}
            </div>
        </Section>
    );
}

function PurposeForm({
    purpose,
    loaded,
    saveAction,
    removeAction,
    onChanged,
}: {
    purpose: LLMPurpose;
    loaded: Loaded;
    saveAction: ByoLlmPurposeOverridesProps["saveAction"];
    removeAction: ByoLlmPurposeOverridesProps["removeAction"];
    onChanged: () => Promise<void>;
}) {
    const stored = loaded.overrides[purpose];
    const [editing, setEditing] = useState(false);
    const [provider, setProvider] = useState(
        purpose === "categorize"
            ? initialCategorizeProvider(stored)
            : (stored?.provider ?? loaded.defaultProvider ?? ""),
    );
    const [model, setModel] = useState(
        purpose === "categorize" ? initialCategorizeModel(stored) : (stored?.model ?? ""),
    );
    const [apiKey, setApiKey] = useState("");
    const [baseUrl, setBaseUrl] = useState(stored?.base_url ?? "");
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const idPrefix = `byo-${purpose}`;
    const isCategorize = purpose === "categorize";

    // The default key serves an override only on the default's provider and base URL.
    const keyInherited =
        !isCategorize &&
        loaded.hasDefaultKey &&
        !connectionChanged(
            { provider: loaded.defaultProvider ?? "", baseUrl: loaded.defaultBaseUrl },
            { provider, baseUrl },
        );
    const categorizeProvider = isCategorize ? categorizeProviderFor(provider) : undefined;
    // A stored key is bound to the provider and base URL it was saved with.
    const storedKeyKept =
        stored !== undefined &&
        !connectionChanged(
            { provider: stored.provider, baseUrl: stored.base_url ?? "" },
            { provider, baseUrl },
        );

    function changeProvider(next: string) {
        setProvider(next);
        if (isCategorize) {
            setApiKey(
                keyAfterConnectionChange(
                    { provider, baseUrl },
                    { provider: next, baseUrl: "" },
                    apiKey,
                ),
            );
            setModel(categorizeProviderFor(next)?.models[0] ?? "");
            setBaseUrl("");
        }
    }

    function open() {
        setProvider(
            isCategorize
                ? initialCategorizeProvider(stored)
                : (stored?.provider ?? loaded.defaultProvider ?? ""),
        );
        setModel(isCategorize ? initialCategorizeModel(stored) : (stored?.model ?? ""));
        setApiKey("");
        setBaseUrl(stored?.base_url ?? "");
        setError(null);
        setEditing(true);
    }

    async function save() {
        if (!model.trim()) {
            setError("Enter a model for this purpose.");
            return;
        }
        if (!keyInherited && !storedKeyKept && !apiKey.trim()) {
            setError(
                stored
                    ? TARGET_CHANGE_NEEDS_KEY_MESSAGE
                    : "A different provider needs its own API key.",
            );
            return;
        }
        setBusy(true);
        setError(null);
        const result = await saveAction({
            purpose,
            provider,
            model: model.trim(),
            ...(apiKey.trim() ? { api_key: apiKey.trim() } : {}),
            ...(baseUrl.trim() ? { base_url: baseUrl.trim() } : {}),
        });
        setBusy(false);
        if (result.error) {
            setError(categorizeRefusalMessage(result.code, provider) ?? result.error);
            return;
        }
        toast.success(`${LLM_PURPOSE_LABELS[purpose]} model saved.`);
        setEditing(false);
        await onChanged();
        notifyByoLlmConfigChanged();
    }

    async function remove() {
        setBusy(true);
        const result = await removeAction(purpose);
        setBusy(false);
        if (result.error) {
            setError(categorizeRefusalMessage(result.code) ?? result.error);
            return;
        }
        toast.success(`${LLM_PURPOSE_LABELS[purpose]} now uses the default.`);
        setEditing(false);
        await onChanged();
        notifyByoLlmConfigChanged();
    }

    return (
        <div className="flex flex-col gap-3 border-t border-(--card-stroke) pt-4 first:border-t-0 first:pt-0">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h3 className="text-sm font-semibold">{LLM_PURPOSE_LABELS[purpose]}</h3>
                    <p className="text-xs text-(--ink-muted)">{PURPOSE_HELP[purpose]}</p>
                    {!editing ? (
                        <p className="mt-1 text-sm">
                            {stored
                                ? `${providerLabel(stored.provider)} · ${stored.model}`
                                : "Use default"}
                        </p>
                    ) : null}
                </div>
                {!editing ? (
                    <div className="flex gap-2">
                        <Button variant="secondary" onClick={open}>
                            {stored ? "Edit" : "Set model"}
                        </Button>
                        {stored ? (
                            <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void remove()}
                            >
                                {CTA_LABELS.useDefaultModel}
                            </Button>
                        ) : null}
                    </div>
                ) : null}
            </div>
            {editing ? (
                <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                        <label htmlFor={`${idPrefix}-provider`} className={labelClass}>
                            Provider
                        </label>
                        <select
                            id={`${idPrefix}-provider`}
                            value={provider}
                            onChange={(e) => changeProvider(e.target.value)}
                            className={inputClass}
                        >
                            {isCategorize
                                ? CATEGORIZE_PROVIDERS.map((p) => (
                                      <option key={p.value} value={p.value}>
                                          {p.label}
                                      </option>
                                  ))
                                : LLM_PROVIDERS.map((p) => (
                                      <option key={p} value={p}>
                                          {LLM_PROVIDER_LABELS[p]}
                                      </option>
                                  ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor={`${idPrefix}-model`} className={labelClass}>
                            Model
                        </label>
                        {isCategorize ? (
                            <select
                                id={`${idPrefix}-model`}
                                value={model}
                                onChange={(e) => setModel(e.target.value)}
                                className={inputClass}
                            >
                                {(categorizeProvider?.models ?? []).map((m) => (
                                    <option key={m} value={m}>
                                        {m}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            <input
                                id={`${idPrefix}-model`}
                                value={model}
                                onChange={(e) => setModel(e.target.value)}
                                className={inputClass}
                                autoComplete="off"
                            />
                        )}
                    </div>
                    <div>
                        <label htmlFor={`${idPrefix}-key`} className={labelClass}>
                            API Key
                        </label>
                        <input
                            id={`${idPrefix}-key`}
                            type="password"
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                            className={inputClass}
                            autoComplete="off"
                            placeholder={
                                stored?.api_key
                                    ? stored.api_key
                                    : keyInherited
                                      ? "Uses the default key"
                                      : ""
                            }
                        />
                    </div>
                    {categorizeProvider?.baseUrl === "none" ? null : (
                        <div>
                            <label htmlFor={`${idPrefix}-base-url`} className={labelClass}>
                                Base URL
                            </label>
                            <input
                                id={`${idPrefix}-base-url`}
                                value={baseUrl}
                                onChange={(e) => setBaseUrl(e.target.value)}
                                className={inputClass}
                                autoComplete="off"
                            />
                        </div>
                    )}
                    {error ? (
                        <p role="alert" className="text-sm text-(--negative) sm:col-span-2">
                            {error}
                        </p>
                    ) : null}
                    <div className="flex gap-2 sm:col-span-2">
                        <Button disabled={busy} onClick={() => void save()}>
                            {CTA_LABELS.save}
                        </Button>
                        <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setEditing(false)}
                        >
                            {CTA_LABELS.cancel}
                        </Button>
                    </div>
                </div>
            ) : error ? (
                <p role="alert" className="text-sm text-(--negative)">
                    {error}
                </p>
            ) : null}
        </div>
    );
}
