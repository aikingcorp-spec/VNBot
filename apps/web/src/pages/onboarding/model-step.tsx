import { Trans, useLingui } from "@lingui/react/macro";
import { isUnlistedCompatibleModel, modelMark } from "@rakazo/core";
import {
  Button,
  Disclosure,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@rakazo/ui-web";
import { SparklesIcon } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { FoundModelPicker } from "../../components/models/FoundModelPicker";
import { ModelHeadersEditor } from "../../components/models/ModelHeadersEditor";
import { ModelMarkIcon } from "../../components/models/ModelMarkIcon";
import { SubscriptionSignInSteps } from "../../components/models/SubscriptionSignInSteps";
import { CompatibleKeyField } from "../model-settings/compatible-key-field";
import { ModelApiKeyAdvice } from "../model-settings/ModelApiKeyAdvice";
import type { OnboardingModel } from "./use-onboarding-model";

const CUSTOM_MODEL_OPTION = "__rakazo_custom_model__";

export function ModelStep({
  model,
  fieldId,
  catalogStatus,
  retryCatalog,
  onSkip,
  onBack,
}: {
  model: OnboardingModel;
  fieldId: string;
  catalogStatus: "loading" | "failed" | "empty" | "ready";
  retryCatalog: () => void;
  onSkip?: () => void;
  onBack?: () => void;
}) {
  const { t } = useLingui();
  const [showMoreProviders, setShowMoreProviders] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, []);
  const {
    acceptsKey,
    accountId,
    apiKey,
    cancelOAuthAttempt,
    canSaveModel,
    compatibleKeyRequired,
    chooseProvider,
    credits,
    endpointPreset,
    error,
    fundWithCredits,
    gatewayId,
    projectId,
    region,
    isOpenAiCompatible,
    modelId,
    modelItems,
    modelsForProvider,
    needsGateway,
    needsProject,
    needsRouting,
    provider,
    providerItems,
    providerOptions,
    providerValue,
    saveModel,
    selected,
    setAccountId,
    setGatewayId,
    setProjectId,
    setRegion,
    setModelId,
    setThinkingLevel,
    subscriptionSignIn,
    updateApiKey,
  } = model;

  const selectedInRest = Boolean(
    providerValue && providerOptions.rest.some((option) => option.value === providerValue),
  );
  const catalogUnavailable = catalogStatus === "failed" || catalogStatus === "empty";
  const moreOpen = showMoreProviders || selectedInRest || catalogUnavailable;

  return (
    <div data-testid="onboarding-ai-provider-list">
      {onBack ? (
        <Button variant="ghost" disabled={model.savingModel} onClick={onBack}>
          <Trans>Back</Trans>
        </Button>
      ) : null}
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-display font-medium text-foreground outline-none"
      >
        {onBack ? t`Connect your AI account` : t`Connect a model`}
      </h1>
      {onSkip ? (
        <p className="mt-2 text-body text-muted-foreground">
          <Trans>Your bot needs an AI account to reply. You can connect one now or later.</Trans>
        </p>
      ) : null}
      <div className="mt-8 block text-body font-medium text-foreground">
        {!catalogUnavailable && providerOptions.main.length > 0 ? (
          <div className="grid grid-cols-2 gap-2.5">
            {providerOptions.main.map((option) => {
              const active = providerValue === option.value;
              const isCredits = option.value === "__rakazo_credits__";
              const baseProvider = option.value.split(":")[0] ?? option.value;
              const mark = isCredits ? undefined : modelMark({ provider: baseProvider });
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseProvider(option.value)}
                  className={`flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-left text-body font-medium transition-colors ${
                    active
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-transparent text-foreground hover:bg-muted/60"
                  }`}
                >
                  {isCredits ? (
                    <SparklesIcon aria-hidden="true" className="h-4 w-4 shrink-0" />
                  ) : (
                    <ModelMarkIcon mark={mark} className="h-4 w-4 shrink-0" />
                  )}
                  <span className="min-w-0 [overflow-wrap:anywhere]">{option.label}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        {catalogUnavailable || providerOptions.rest.length > 0 ? (
          moreOpen ? (
            <div className="mt-5">
              <span>
                {catalogUnavailable ? <Trans>Provider</Trans> : <Trans>More providers</Trans>}
              </span>
              <Select
                disabled={providerItems.length === 0}
                value={providerValue}
                onValueChange={(value) => {
                  if (typeof value !== "string" || !value) return;
                  chooseProvider(value);
                }}
                items={providerItems}
              >
                <SelectTrigger aria-label={t`Provider`} className="mt-2 w-full">
                  <SelectValue placeholder={t`Choose a provider`} />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {providerOptions.main.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                  {providerOptions.main.length && providerOptions.rest.length ? (
                    <SelectSeparator />
                  ) : null}
                  <SelectGroup>
                    {providerOptions.rest.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowMoreProviders(true)}
              className="mt-4 text-body font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <Trans>More providers</Trans>
            </button>
          )
        ) : null}
        {catalogStatus === "loading" ? (
          <p role="status" className="mt-2 text-body-sm text-muted-foreground">
            {t`Loading model catalog…`}
          </p>
        ) : catalogStatus !== "ready" ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
            <p role="alert">
              {catalogStatus === "failed"
                ? t`Could not load models`
                : t`No model catalog is available.`}
            </p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setShowMoreProviders(true);
                retryCatalog();
              }}
            >
              {t`Try again`}
            </Button>
          </div>
        ) : null}
      </div>
      {provider ? (
        <>
          {isOpenAiCompatible && !endpointPreset ? (
            <CompatibleServerUrl model={model} fieldId={fieldId} />
          ) : null}
          {subscriptionSignIn ? <SubscriptionSignIn model={model} /> : null}
          {needsRouting && acceptsKey ? (
            <div className="mt-4 grid gap-4">
              <label
                htmlFor={`${fieldId}-account-id`}
                className="block text-body font-medium text-foreground"
              >
                {needsProject ? <Trans>Project ID</Trans> : <Trans>Account ID</Trans>}
                <Input
                  id={`${fieldId}-account-id`}
                  value={needsProject ? projectId : accountId}
                  onChange={(event) =>
                    (needsProject ? setProjectId : setAccountId)(event.target.value)
                  }
                  autoComplete="off"
                  spellCheck={false}
                  className="mt-2"
                />
              </label>
              {needsGateway || needsProject ? (
                <label
                  htmlFor={`${fieldId}-gateway-id`}
                  className="block text-body font-medium text-foreground"
                >
                  {needsProject ? <Trans>Region</Trans> : <Trans>Gateway ID</Trans>}
                  <Input
                    id={`${fieldId}-gateway-id`}
                    value={needsProject ? region : gatewayId}
                    onChange={(event) =>
                      (needsProject ? setRegion : setGatewayId)(event.target.value)
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className="mt-2"
                  />
                </label>
              ) : null}
            </div>
          ) : null}
          {acceptsKey ? (
            isOpenAiCompatible ? (
              <CompatibleKeyField
                className="mt-4 block text-body text-muted-foreground"
                keyRequired={compatibleKeyRequired}
              >
                <Input
                  aria-label={t`API key`}
                  aria-describedby={`${fieldId}-key-advice`}
                  value={apiKey}
                  onChange={(e) => updateApiKey(e.target.value)}
                  required={compatibleKeyRequired}
                  placeholder={compatibleKeyRequired ? undefined : t`Optional`}
                  type="password"
                  autoComplete="new-password"
                  className="mt-2"
                />
              </CompatibleKeyField>
            ) : (
              <label
                htmlFor={`${fieldId}-api-key`}
                className="mt-4 block text-body font-medium text-foreground"
              >
                {subscriptionSignIn ? <Trans>Or paste an API key</Trans> : <Trans>API key</Trans>}
                <Input
                  id={`${fieldId}-api-key`}
                  aria-describedby={`${fieldId}-key-advice`}
                  value={apiKey}
                  onChange={(e) => updateApiKey(e.target.value)}
                  placeholder="sk-…"
                  type="password"
                  autoComplete="new-password"
                  className="mt-2"
                />
              </label>
            )
          ) : null}
          {acceptsKey ? (
            <ModelApiKeyAdvice
              id={`${fieldId}-key-advice`}
              show={
                Boolean(apiKey.trim()) ||
                (isOpenAiCompatible ? compatibleKeyRequired : !subscriptionSignIn)
              }
            />
          ) : null}
          {isOpenAiCompatible ? <CompatibleModelSelection model={model} /> : null}
          {!isOpenAiCompatible && acceptsKey && modelItems.length ? (
            <div className="mt-6 block text-body text-foreground">
              <span className="font-medium">
                <Trans>Model</Trans>
              </span>
              <Select
                value={selected?.id ?? modelId}
                onValueChange={(value) => {
                  if (typeof value !== "string" || !value) return;
                  if (value === modelId) return;
                  cancelOAuthAttempt("replaced");
                  setModelId(value);
                  setThinkingLevel(null);
                }}
                items={modelItems}
              >
                <SelectTrigger aria-label={t`Model`} className="mt-2 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {modelsForProvider.map((entry) => (
                      <SelectItem key={`${entry.provider}:${entry.id}`} value={entry.id}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          ) : null}
        </>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-body text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        className="mt-6"
        disabled={!credits && !canSaveModel}
        onClick={() => void (credits ? fundWithCredits() : saveModel())}
      >
        <Trans>Continue</Trans>
      </Button>
      {onSkip ? (
        <Button
          variant="ghost"
          className="ms-2"
          data-testid="onboarding-model-skip"
          onClick={onSkip}
        >
          <Trans>Skip for now</Trans>
        </Button>
      ) : null}
    </div>
  );
}

function CompatibleServerUrl({ model, fieldId }: { model: OnboardingModel; fieldId: string }) {
  const { t } = useLingui();
  return (
    <label
      htmlFor={`${fieldId}-base-url`}
      className="mt-4 block text-body font-medium text-foreground"
    >
      <Trans>Server URL</Trans>
      <Input
        id={`${fieldId}-base-url`}
        value={model.baseUrl}
        onChange={(e) => model.updateBaseUrl(e.target.value)}
        aria-label={t`OpenAI-compatible server URL`}
        placeholder="http://127.0.0.1:8000/v1"
        autoComplete="off"
        className="mt-2"
      />
    </label>
  );
}

function CompatibleModelSelection({ model }: { model: OnboardingModel }) {
  const { t } = useLingui();
  const {
    endpointPreset,
    headerRows,
    manualModelId,
    modelId,
    discoverModels,
    probeError,
    probeLabels,
    probeModels,
    probing,
    resetOpenAiCompatibleProbe,
    setHeaderRows,
    setManualModelId,
    setModelId,
  } = model;

  return (
    <div className="mt-4 block text-body text-foreground">
      <div className="mt-4 block">
        <span className="font-medium">
          <Trans>Model</Trans>
        </span>
        {probeModels.length && !manualModelId ? (
          <FoundModelPicker
            models={probeModels}
            labels={probeLabels}
            value={modelId}
            onChange={(next) => {
              setManualModelId(next === CUSTOM_MODEL_OPTION);
              setModelId(next === CUSTOM_MODEL_OPTION ? "" : next);
            }}
            otherValue={CUSTOM_MODEL_OPTION}
          />
        ) : (
          <Input
            value={modelId}
            onChange={(e) => {
              setManualModelId(true);
              setModelId(e.target.value);
            }}
            aria-label={t`Model id`}
            placeholder="exact-model-id"
            className="mt-2"
          />
        )}
        {probeModels.length && manualModelId ? (
          <Button
            variant="link"
            size="xs"
            className="mt-2 px-0 text-muted-foreground"
            onClick={() => {
              setManualModelId(false);
              setModelId("");
            }}
          >
            <Trans>Use a found model</Trans>
          </Button>
        ) : null}
      </div>
      {isUnlistedCompatibleModel(modelId, probeModels) ? (
        <p className="mt-2 text-muted-foreground" role="status">
          <Trans>The server didn’t list this model.</Trans>
        </p>
      ) : null}
      {probing ? (
        <p className="mt-2 text-muted-foreground" role="status">
          <Trans>Finding…</Trans>
        </p>
      ) : null}
      {probeError ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-destructive" role="status">
            {probeError}
          </p>
          <Button type="button" variant="outline" size="xs" onClick={discoverModels}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      ) : null}
      {endpointPreset ? null : (
        <Disclosure
          className="mt-4 text-body text-muted-foreground"
          summary={t`Advanced`}
          data-testid="model-endpoint-advanced"
        >
          <ModelHeadersEditor
            rows={headerRows}
            onChange={(rows) => {
              setHeaderRows(rows);
              resetOpenAiCompatibleProbe();
            }}
          />
        </Disclosure>
      )}
    </div>
  );
}

/** Signing in with a subscription: the start button, then the code or link to finish. */
function SubscriptionSignIn({ model }: { model: OnboardingModel }) {
  const {
    beginSelectedSubscriptionSignIn,
    cancelOAuthAttempt,
    codeCopied,
    copyOAuthCode,
    reportSignInStep,
    reopenOAuthPage,
    copyOAuthLink,
    oauth,
    oauthPending,
    pasteCode,
    selected,
    setPasteCode,
    signInLabel,
    submitOAuthCode,
  } = model;

  return (
    <div className="mt-4">
      <SubscriptionSignInSteps
        oauth={oauth}
        setup={selected?.signInSetup}
        startLabel={signInLabel}
        starting={oauthPending}
        onStart={() => beginSelectedSubscriptionSignIn()}
        onRestart={() => {
          cancelOAuthAttempt("replaced");
          beginSelectedSubscriptionSignIn();
        }}
        codeCopied={codeCopied}
        onCopyCode={copyOAuthCode}
        pasteCode={pasteCode}
        onPasteCodeChange={setPasteCode}
        onSubmitCode={() => void submitOAuthCode()}
        onReopenPage={reopenOAuthPage}
        onCopyLink={copyOAuthLink}
        onPageOpened={() => reportSignInStep("page_opened")}
      />
    </div>
  );
}
