import type { TransactionalEmailProvider } from "@rakazo/adapter-kit";
import { EmailRecipientRejectedError } from "@rakazo/adapter-kit";
import { requestDeadline, withAbort } from "@rakazo/core";
import { getLogger } from "@rakazo/logging";
import {
  ResendDeliveryFailed,
  ResendEmailProvider,
} from "../providers/email/resend/resend-email.js";
import { SmtpEmailProvider, smtpDeliveryFailed } from "../providers/email/smtp/smtp-email.js";

const ALL_FAILED = "All configured account email providers failed";

/** Whether a failed send certainly never handed the mail over, rather than ending unconfirmed. */
export function emailNeverSent(error: unknown): boolean {
  return (
    error instanceof ResendDeliveryFailed ||
    error instanceof EmailRecipientRejectedError ||
    smtpDeliveryFailed(error) ||
    (error instanceof Error && error.message === ALL_FAILED)
  );
}

export type EmailProviderConfig = {
  provider?: string;
  apiKey?: string;
  from?: string;
  replyTo?: string;
  smtpUrl?: string;
  fallbackResendApiKey?: string;
  fallbackSmtpUrl?: string;
};

/** The EMAIL_* and SMTP_URL settings, trimmed, with a blank value unset. */
export function emailProviderConfigFromEnv(
  source: Record<string, string | undefined>,
): EmailProviderConfig {
  // Each setting is named in full so the deployment's environment allowlist check can find it.
  const value = (setting: string | undefined) => setting?.trim() || undefined;
  return {
    provider: value(source.EMAIL_PROVIDER),
    apiKey: value(source.EMAIL_API_KEY),
    from: value(source.EMAIL_FROM),
    replyTo: value(source.EMAIL_REPLY_TO),
    smtpUrl: value(source.SMTP_URL),
    fallbackResendApiKey: value(source.EMAIL_FALLBACK_RESEND_API_KEY),
    fallbackSmtpUrl: value(source.EMAIL_FALLBACK_SMTP_URL),
  };
}

/** The configured outbound email provider, in the API and the worker alike; undefined when none. */
export function configuredEmailProvider(
  config: EmailProviderConfig,
): TransactionalEmailProvider | undefined {
  // Preserve existing SMTP deployments when no provider is selected explicitly.
  const provider = config.provider ?? (config.smtpUrl ? "smtp" : "none");
  switch (provider) {
    case "none":
      return undefined;
    case "smtp":
      if (config.fallbackResendApiKey || config.fallbackSmtpUrl) return accountFailover(config);
      return new SmtpEmailProvider({
        url: config.smtpUrl ?? "",
        from: config.from ?? "",
        replyTo: config.replyTo,
      });
    case "resend":
      return new ResendEmailProvider({
        apiKey: config.apiKey ?? "",
        from: config.from ?? "",
        replyTo: config.replyTo,
      });
    default:
      throw new Error("EMAIL_PROVIDER must be none, smtp, or resend");
  }
}

function accountFailover(config: EmailProviderConfig): TransactionalEmailProvider {
  const sender = { from: config.from ?? "", replyTo: config.replyTo };
  const smtp = (url: string) =>
    new SmtpEmailProvider({ ...sender, url, failover: true }, { retryDelaysMs: [] });
  const primary = smtp(config.smtpUrl ?? "");
  const providers: (SmtpEmailProvider | ResendEmailProvider)[] = [primary];
  if (config.fallbackResendApiKey)
    providers.push(
      new ResendEmailProvider(
        { ...sender, apiKey: config.fallbackResendApiKey },
        { retryDelaysMs: [], timeoutMs: 5_000 },
      ),
    );
  if (config.fallbackSmtpUrl) providers.push(smtp(config.fallbackSmtpUrl));
  return {
    describe: () => ({ ...primary.describe(), id: "account-failover" }),
    async send(message, key, signal) {
      // Reserve three seconds of the sign-in relay's 15 seconds for the rest of sign-in.
      const deadline = Date.now() + 12_000;
      for (const [index, provider] of providers.entries()) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error("Account email delivery could not be confirmed");
        const attempt = requestDeadline(
          Math.min(6_000, remaining),
          "Account email timed out",
          signal,
        );
        try {
          await withAbort(provider.send(message, key, attempt.signal), attempt.signal);
        } catch (error) {
          if (error instanceof EmailRecipientRejectedError)
            throw new EmailRecipientRejectedError("Account email recipient rejected");
          // A lost acknowledgement can mean successful delivery. Only retry a known failure.
          if (
            attempt.signal.aborted ||
            (!(error instanceof ResendDeliveryFailed) && !smtpDeliveryFailed(error))
          )
            throw new Error("Account email delivery could not be confirmed");
          continue;
        } finally {
          attempt.dispose();
        }
        getLogger().info("account.email.accepted", {
          "email.provider": provider.describe().id,
          "email.attempt": index + 1,
        });
        return;
      }
      throw new Error(ALL_FAILED);
    },
    async drain() {
      // Keep the next provider open until the previous one finishes handing off mail.
      for (const provider of providers) await provider.drain?.();
    },
  };
}

/** Bot mail has its own SMTP connection and never falls back to account-email credentials. */
export function configuredBotEmailProvider(config: {
  smtpUrl?: string;
  domain?: string;
}): TransactionalEmailProvider | undefined {
  if (!config.smtpUrl) return undefined;
  if (!config.domain) throw new Error("BOT_EMAIL_SMTP_URL requires INBOUND_EMAIL_DOMAIN");
  try {
    return new SmtpEmailProvider({ url: config.smtpUrl, from: `bot@${config.domain}` });
  } catch (cause) {
    throw new Error("BOT_EMAIL_SMTP_URL could not be configured", { cause });
  }
}
