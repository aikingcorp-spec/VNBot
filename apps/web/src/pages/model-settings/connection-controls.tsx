import { ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import type { DesktopCliSignInAction, DesktopCliSignInStatus } from "@rakazo/contracts";
import { daysUntilSignInExpiry } from "@rakazo/core";
import { cliSelfHostSetupAdvice } from "@rakazo/i18n/model-provider";
import { bestEffort } from "@rakazo/logging/best-effort";
import {
  Button,
  Disclosure,
  Field,
  FieldLabel,
  FormActions,
  Input,
  Label,
  OptionSelect,
  Spinner,
  Switch,
} from "@rakazo/ui-web";
import { Check, Copy } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { SubscriptionSignInSteps } from "../../components/models/SubscriptionSignInSteps";
import { Notice } from "../../components/Notice";
import { useCopyText } from "../../lib/copy-text";
import { desktopBridge } from "../../lib/platform/desktop";
import { CompatibleKeyField } from "./compatible-key-field";
import { ModelApiKeyAdvice } from "./ModelApiKeyAdvice";
import { useAntigravitySignIn } from "./use-antigravity-sign-in";

import type { ModelSettingsState } from "./use-model-settings";

export function ConnectionControls({
  acceptsKey,
  accountId,
  apiKey,
  beginSelectedSubscriptionSignIn,
  busy,
  cancelOAuthAttempt,
  routingReady,
  codeCopied,
  connectKey,
  copyOAuthCode,
  reportSignInStep,
  reopenOAuthPage,
  copyOAuthLink,
  credential,
  gatewayId,
  projectId,
  region,
  needsRouting,
  needsGateway,
  needsProject,
  modelId,
  modelsForProvider,
  setModelId,
  setThinkingLevel,
  isCli,
  cliModels,
  cliProbing,
  cliProbeError,
  probeCli,
  isOpenAiCompatible,
  oauth,
  oauthPending,
  pasteCode,
  pending,
  selected,
  selectionRevisionRef,
  setAccountId,
  setGatewayId,
  setProjectId,
  setRegion,
  setPasteCode,
  setZeroDataRetention,
  setDaybreak,
  submitOAuthCode,
  submittingCode,
  subscriptionSignIn,
  updateApiKey,
  zeroDataRetention,
  daybreak,
}: Pick<
  ModelSettingsState,
  | "acceptsKey"
  | "accountId"
  | "apiKey"
  | "beginSelectedSubscriptionSignIn"
  | "busy"
  | "cancelOAuthAttempt"
  | "routingReady"
  | "codeCopied"
  | "connectKey"
  | "copyOAuthCode"
  | "reportSignInStep"
  | "reopenOAuthPage"
  | "copyOAuthLink"
  | "credential"
  | "gatewayId"
  | "projectId"
  | "region"
  | "needsRouting"
  | "needsGateway"
  | "needsProject"
  | "modelId"
  | "modelsForProvider"
  | "setModelId"
  | "setThinkingLevel"
  | "isCli"
  | "cliModels"
  | "cliProbing"
  | "cliProbeError"
  | "probeCli"
  | "isOpenAiCompatible"
  | "oauth"
  | "oauthPending"
  | "pasteCode"
  | "pending"
  | "selected"
  | "selectionRevisionRef"
  | "setAccountId"
  | "setGatewayId"
  | "setProjectId"
  | "setRegion"
  | "setPasteCode"
  | "setZeroDataRetention"
  | "setDaybreak"
  | "submitOAuthCode"
  | "submittingCode"
  | "subscriptionSignIn"
  | "updateApiKey"
  | "zeroDataRetention"
  | "daybreak"
>) {
  const { t, i18n } = useLingui();
  const vi = i18n.locale === "vi";
  const provider = selected?.provider;
  const providerLabel = selected?.label;
  const nativeSetup = selected?.cliSetup?.desktopSignIn ? desktopBridge()?.cliSignIn : undefined;
  const web = useAntigravitySignIn(
    Boolean(
      selected?.cliSetup?.webSignIn &&
        provider === "antigravity-cli" &&
        window.isSecureContext !== false,
    ),
  );
  const [setup, setSetup] = useState<typeof nativeSetup>();
  const [stage, setStage] = useState<"hidden" | "ready" | "waiting" | "code" | "failed">("hidden");
  const pendingSetup = useRef(false);
  const [authCode, setAuthCode] = useState("");
  useEffect(() => {
    let active = true;
    setStage("hidden");
    setAuthCode("");
    let chosen = nativeSetup ?? web.setup;
    if (chosen && provider)
      void bestEffort(
        "check desktop CLI sign-in support",
        chosen(provider, "available").then((status) => {
          if (!active) return;
          if (status === "unavailable" && nativeSetup && web.setup) chosen = web.setup;
          else if (status !== "available") return;
          setSetup(() => chosen);
          setStage("ready");
        }),
      );
    return () => {
      active = false;
      if (pendingSetup.current && chosen && provider)
        void bestEffort("cancel desktop CLI sign-in", chosen(provider, "cancel"));
      pendingSetup.current = false;
    };
  }, [nativeSetup, web.setup, provider]);
  async function signIn(action: Exclude<DesktopCliSignInAction, "available">) {
    if (!setup || !provider) return;
    const revision = selectionRevisionRef.current;
    pendingSetup.current = true;
    setStage("waiting");
    setAuthCode("");
    // The desktop rejects with why an install or sign-in failed; logged, it shows as failed.
    const result: DesktopCliSignInStatus =
      (await bestEffort(
        "desktop CLI sign-in",
        setup(provider, action, action === "submit" ? authCode.trim() : undefined),
      )) ?? "failed";
    if (revision !== selectionRevisionRef.current) return;
    pendingSetup.current = result === "code";
    if (result === "done") {
      setStage("ready");
      await probeCli();
      return;
    }
    setStage(result === "code" ? "code" : result === "cancelled" ? "ready" : "failed");
  }
  const adviceId = useId();
  const [commandCopied, copyCommand] = useCopyText();
  // Signed in with a subscription, a key is an alternative, so it stays folded until asked for.
  const [keyShownFor, setKeyShownFor] = useState<string | null>(null);
  const keyFolded =
    subscriptionSignIn &&
    credential?.authKind === "oauth" &&
    keyShownFor !== (selected?.provider ?? null);
  // Opening the fold swaps the summary for the form, so focus moves to the key field.
  useEffect(() => {
    if (keyShownFor) document.getElementById("model-api-key")?.focus();
  }, [keyShownFor]);
  const expiringDays =
    credential?.signInExpiresAt && !credential.reconnectRequired
      ? daysUntilSignInExpiry(credential.signInExpiresAt)
      : null;
  return !isOpenAiCompatible ? (
    <>
      {subscriptionSignIn &&
      (credential?.authKind !== "oauth" ||
        credential.reconnectRequired ||
        Boolean(credential.signInExpiresAt)) ? (
        <div className="mt-5 first:mt-0">
          {expiringDays !== null && !oauth ? (
            <Notice tone="warning" className="mb-3">
              {expiringDays <= 0
                ? t`Your sign-in ends today.`
                : expiringDays === 1
                  ? t`Your sign-in ends tomorrow.`
                  : t`Your sign-in ends in ${ph({ days: expiringDays })} days.`}
            </Notice>
          ) : null}
          <SubscriptionSignInSteps
            oauth={oauth}
            setup={selected?.signInSetup}
            startLabel={
              credential?.authKind === "oauth" ? (
                <Trans>Sign in again</Trans>
              ) : (
                (selected?.oauthLabel ?? t`Sign in`)
              )
            }
            starting={oauthPending}
            disabled={busy}
            onStart={() => beginSelectedSubscriptionSignIn()}
            onRestart={() => {
              cancelOAuthAttempt("replaced");
              beginSelectedSubscriptionSignIn();
            }}
            codeCopied={codeCopied}
            onCopyCode={copyOAuthCode}
            pasteCode={pasteCode}
            submittingCode={submittingCode}
            onPasteCodeChange={setPasteCode}
            onSubmitCode={() => void submitOAuthCode()}
            onReopenPage={reopenOAuthPage}
            onCopyLink={copyOAuthLink}
            onPageOpened={() => reportSignInStep("page_opened")}
            endAligned
          />
        </div>
      ) : null}

      {credential?.authKind === "oauth" && (credential.daybreakControl || credential.daybreak) ? (
        <div className="mt-5 first:mt-0 flex items-center justify-between gap-3">
          <Label htmlFor="model-daybreak" className="text-body font-normal">
            <Trans>Daybreak</Trans>
          </Label>
          <Switch
            id="model-daybreak"
            checked={daybreak}
            disabled={busy}
            onCheckedChange={setDaybreak}
          />
        </div>
      ) : null}

      {acceptsKey && keyFolded ? (
        // Only the summary shows here; opening it swaps in the key form below.
        <Disclosure
          className="mt-5 text-body-sm leading-[1.5] text-muted-foreground"
          open={false}
          onOpenChange={() => setKeyShownFor(selected?.provider ?? null)}
          summary={<Trans>Or paste an API key</Trans>}
        >
          {null}
        </Disclosure>
      ) : acceptsKey ? (
        <div className="mt-5 first:mt-0">
          {needsRouting ? (
            <>
              <Field>
                <FieldLabel
                  htmlFor="model-account-id"
                  className="font-normal text-muted-foreground"
                >
                  {needsProject ? <Trans>Project ID</Trans> : <Trans>Account ID</Trans>}
                </FieldLabel>
                <Input
                  id="model-account-id"
                  value={needsProject ? projectId : accountId}
                  onChange={(event) =>
                    (needsProject ? setProjectId : setAccountId)(event.target.value)
                  }
                  autoComplete="off"
                  spellCheck={false}
                  size="lg"
                />
              </Field>
              {needsGateway || needsProject ? (
                <Field className="mt-4">
                  <FieldLabel
                    htmlFor="model-gateway-id"
                    className="font-normal text-muted-foreground"
                  >
                    {needsProject ? <Trans>Region</Trans> : <Trans>Gateway ID</Trans>}
                  </FieldLabel>
                  <Input
                    id="model-gateway-id"
                    value={needsProject ? region : gatewayId}
                    onChange={(event) =>
                      (needsProject ? setRegion : setGatewayId)(event.target.value)
                    }
                    autoComplete="off"
                    spellCheck={false}
                    size="lg"
                  />
                </Field>
              ) : null}
            </>
          ) : null}
          {acceptsKey ? (
            <Field className={needsRouting ? "mt-4" : undefined}>
              <FieldLabel htmlFor="model-api-key" className="font-normal text-muted-foreground">
                {credential?.hasKey ? (
                  <Trans>Replace API key</Trans>
                ) : subscriptionSignIn ? (
                  <Trans>Or paste an API key</Trans>
                ) : (
                  <Trans>API key</Trans>
                )}
              </FieldLabel>
              <Input
                id="model-api-key"
                aria-describedby={adviceId}
                value={apiKey}
                onChange={(event) => updateApiKey(event.target.value)}
                placeholder={credential?.hasKey ? t`Paste a replacement key` : "sk-…"}
                type="password"
                autoComplete="new-password"
                size="lg"
              />
              <ModelApiKeyAdvice
                id={adviceId}
                show={!subscriptionSignIn || Boolean(apiKey.trim())}
              />
            </Field>
          ) : null}
          {!credential && acceptsKey && modelsForProvider.length ? (
            <Field className="mt-4">
              <FieldLabel htmlFor="connection-model" className="font-normal text-muted-foreground">
                <Trans>Model</Trans>
              </FieldLabel>
              <OptionSelect
                id="connection-model"
                aria-label={t`Model`}
                options={modelsForProvider.map((entry) => ({
                  value: entry.id,
                  label: entry.label,
                }))}
                value={modelId}
                onValueChange={(value) => {
                  selectionRevisionRef.current += 1;
                  setModelId(value);
                  setThinkingLevel(null);
                }}
                disabled={busy}
                size="lg"
              />
            </Field>
          ) : null}
          {selected?.dataRetentionControl ? (
            <Disclosure
              className="mt-4 text-body text-muted-foreground"
              summary={t`Advanced`}
              data-testid="model-connection-advanced"
            >
              <div className="mt-3 flex items-center justify-between gap-3 text-foreground">
                <Label htmlFor="model-zero-data-retention" className="text-body font-normal">
                  <Trans>Zero data retention</Trans>
                </Label>
                <Switch
                  id="model-zero-data-retention"
                  checked={zeroDataRetention}
                  disabled={busy}
                  onCheckedChange={setZeroDataRetention}
                />
              </div>
            </Disclosure>
          ) : null}
          <FormActions className="mt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || !routingReady || apiKey.trim().length < 8}
              onClick={() => void connectKey()}
            >
              {pending === "connect" ? (
                <Trans>Saving…</Trans>
              ) : credential?.hasKey ? (
                <Trans>Replace API key</Trans>
              ) : (
                <Trans>Connect API key</Trans>
              )}
            </Button>
          </FormActions>
        </div>
      ) : null}

      {isCli ? (
        <div className="mt-5 first:mt-0 space-y-4">
          {cliProbeError && (!setup || stage === "hidden") ? (
            <Notice tone="error">{cliProbeError}</Notice>
          ) : null}
          {setup &&
          stage !== "hidden" &&
          (cliProbeError || stage === "waiting" || stage === "code") ? (
            <div className="space-y-2">
              {stage === "failed" ? (
                <Notice tone="error">
                  <Trans>
                    Installation or sign-in failed. Check your connection and try again.
                  </Trans>
                </Notice>
              ) : null}
              {setup === web.setup ? (
                <p className="text-body-sm">
                  {vi
                    ? "Đăng nhập Google trong trình duyệt này rồi dán mã bên dưới. AGY sẽ được cài nếu cần trên máy chạy bot. Bot trên máy đó có thể dùng hạn mức Google của bạn."
                    : "Sign in to Google in this browser, then paste the code below. AGY will be installed if needed on the bot host. Bots there can use your Google quota."}
                </p>
              ) : null}
              {stage === "code" && setup === web.setup && web.googleUrl ? (
                <a
                  href={web.googleUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="underline"
                >
                  {vi ? "Mở lại trang đăng nhập Google" : "Open Google sign-in again"}
                </a>
              ) : null}
              {stage === "code" ? (
                <>
                  <FieldLabel htmlFor="cli-sign-in-code">
                    <Trans>Paste the sign-in code</Trans>
                  </FieldLabel>
                  <Input
                    id="cli-sign-in-code"
                    type="password"
                    autoComplete="off"
                    value={authCode}
                    onChange={(event) => setAuthCode(event.target.value)}
                  />
                  <Button
                    type="button"
                    disabled={!authCode.trim()}
                    onClick={() => void signIn("submit")}
                  >
                    <Trans>Confirm</Trans>
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => void signIn("cancel")}>
                    <Trans>Cancel</Trans>
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  disabled={busy || cliProbing || stage === "waiting"}
                  onClick={() => void signIn("start")}
                >
                  {stage === "waiting" ? (
                    <Trans>Waiting for sign-in…</Trans>
                  ) : (
                    <Trans>Install and sign in to {providerLabel}</Trans>
                  )}
                </Button>
              )}
            </div>
          ) : cliProbeError && selected?.cliSetup?.signInCommand ? (
            <div className="space-y-2">
              <p className="text-body-sm text-muted-foreground">{cliSelfHostSetupAdvice()}</p>
              <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
                <code className="min-w-0 flex-1 overflow-x-auto text-body-sm text-foreground">
                  {selected.cliSetup.signInCommand}
                </code>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t`Copy command`}
                  onClick={() => void copyCommand(selected.cliSetup!.signInCommand)}
                >
                  {commandCopied ? <Check className="size-4" /> : <Copy className="size-4" />}
                </Button>
              </div>
            </div>
          ) : null}
          {cliProbing && cliModels.length === 0 ? (
            <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
              <Spinner />
              <Trans>Checking local CLI…</Trans>
            </div>
          ) : null}
          {!credential && cliModels.length > 0 ? (
            <Field>
              <FieldLabel htmlFor="connection-model" className="font-normal text-muted-foreground">
                <Trans>Model</Trans>
              </FieldLabel>
              <OptionSelect
                id="connection-model"
                aria-label={t`Model`}
                options={cliModels.map((entry) => ({
                  value: entry.id,
                  label: entry.label,
                }))}
                value={modelId}
                onValueChange={(value) => {
                  selectionRevisionRef.current += 1;
                  setModelId(value);
                  setThinkingLevel(null);
                }}
                disabled={busy || cliProbing}
                size="lg"
              />
            </Field>
          ) : null}
          {cliModels.length > 0 ? (
            <FormActions>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy || cliProbing}
                onClick={() => void probeCli()}
              >
                {cliProbing ? <Trans>Checking…</Trans> : <Trans>Refresh models</Trans>}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy || cliProbing || !modelId}
                onClick={() => void connectKey()}
              >
                {pending === "connect" ? (
                  <Trans>Saving…</Trans>
                ) : credential ? (
                  <Trans>Save</Trans>
                ) : (
                  <Trans>Connect</Trans>
                )}
              </Button>
            </FormActions>
          ) : !cliProbing ? (
            <FormActions>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy || stage === "waiting" || stage === "code"}
                onClick={() => void probeCli()}
              >
                <Trans>Verify</Trans>
              </Button>
            </FormActions>
          ) : null}
        </div>
      ) : null}

      {selected?.auth === "oauth" && !subscriptionSignIn ? (
        <p className="mt-5 text-body-sm leading-[1.5] text-muted-foreground first:mt-0">
          <Trans>
            This subscription sign-in is not available in VNBot yet. Use a deployment credential or
            choose another provider.
          </Trans>
        </p>
      ) : null}
    </>
  ) : null;
}

export function CompatibleKeyInput({
  apiKey,
  credential,
  compatibleKeyRequired,
  updateApiKey,
}: Pick<ModelSettingsState, "apiKey" | "credential" | "compatibleKeyRequired" | "updateApiKey">) {
  const { t } = useLingui();
  const adviceId = useId();
  return (
    <div className="mt-5">
      <CompatibleKeyField
        keyRequired={compatibleKeyRequired}
        className="block text-body text-muted-foreground"
      >
        <Input
          aria-label={t`API key`}
          aria-describedby={adviceId}
          value={apiKey}
          onChange={(event) => updateApiKey(event.target.value)}
          required={compatibleKeyRequired}
          placeholder={
            credential?.hasKey
              ? t`Paste a replacement key`
              : compatibleKeyRequired
                ? undefined
                : t`Optional`
          }
          type="password"
          autoComplete="new-password"
          size="lg"
          className="mt-2 text-foreground"
        />
      </CompatibleKeyField>
      <ModelApiKeyAdvice id={adviceId} show={compatibleKeyRequired || Boolean(apiKey.trim())} />
    </div>
  );
}
