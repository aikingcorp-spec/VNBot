import { expo } from "@better-auth/expo";
import type {
  PartnerProgram,
  ProductAnalytics,
  TransactionalEmailProvider,
} from "@rakazo/adapter-kit";
import {
  EMAIL_NOT_INVITED,
  EXACT_SIGN_IN_CALLBACK_URL,
  LAST_SIGN_IN_COOKIE,
} from "@rakazo/contracts";
import {
  ClientError,
  isMessagingEmail,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  parseEnvFlag,
} from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { clearAccountIdentity, recordSecurityEvent } from "@rakazo/db";
import type { BetterAuthOptions } from "better-auth";
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { APIError, getOAuthState } from "better-auth/api";
import { emailOTP, lastLoginMethod, organization } from "better-auth/plugins";
import {
  ACCOUNT_EXPORT_TOKEN_PREFIX,
  BOTS_EXPORT_TOKEN_PREFIX,
  consumeAccountExportToken,
  issueAccountExportToken,
  readAccountExportToken,
  spendAccountExportToken,
} from "./account-export-token.js";
import { accountSecurity, sessionForAuthHook, signedBearer } from "./account-security.js";
import { accountSwitching } from "./account-switching.js";
import { apiKeyMethods, apiKeys, syncApiKeyRateLimit } from "./api-keys.js";
import { createAppleClientSecretCache } from "./apple-client-secret.js";
import { authHooks, CREDENTIAL_PATHS, revokePageApps } from "./auth-hooks.js";
import { breachedPasswordCheck } from "./breached-password.js";
import type { DirectoryEnrollment } from "./directory.js";
import { DEACTIVATED_AT_FIELD, directoryAdmission } from "./directory.js";
import type { EmailLocaleOf } from "./email.js";
import {
  emailLocale,
  passwordResetEmail,
  signInCodeAssetBase,
  signInCodeEmail,
  signInCodeLocale,
  verificationEmail,
} from "./email.js";
import { lookupInvite, requireEmailInvite } from "./email-allowlist.js";
import { EXACT_SIGN_IN_CODE_PREFIX, exactSignIn } from "./exact-sign-in.js";
import { hasRecentIdentityConfirmation, identityConfirmation } from "./identity-confirmation.js";
import type { IdentityExchangeConfig, RemoteDeviceEnrollment } from "./identity-exchange.js";
import { identityCodeRelay, identityExchange } from "./identity-exchange.js";
import type { mcpOAuthPlugins } from "./mcp-oauth.js";
import { MOBILE_PASSKEY_CODE_PREFIX, mobilePasskeySignIn } from "./mobile-passkey.js";
import type { OidcConfig } from "./oidc.js";
import { oidcDiscovery } from "./oidc.js";
import { passkeyRelyingParty, passkeySignIn } from "./passkey.js";
import { PHONE_PAIRING_CODE_PREFIX, phonePairing } from "./phone-pairing.js";
import { signupAdmission } from "./signup/admission.js";
import { GUIDED_ONBOARDING_FIELD, SIGNUP_ATTRIBUTION_FIELDS } from "./signup/user-fields.js";
import type { AppleProviderConfig, GoogleProviderConfig, SocialAuthConfig } from "./social.js";
import {
  appleUserInfo,
  googleEmailVerified,
  socialLinkRefusal,
  socialTrustedOrigins,
} from "./social.js";
import { socialCallbackProtection } from "./social-callback-protection.js";
import type { TokenKey } from "./token-storage.js";
import { encryptStoredOAuthTokens } from "./token-storage.js";
import { CODE_SIGN_IN_PATH, SEND_SIGN_IN_CODE_PATH, unprovenAddress } from "./unproven-address.js";

export { hashPassword, verifyPassword } from "better-auth/crypto";
export { agentImportEmail } from "./agent-import-email.js";
export type { VerifiedApiKey } from "./api-keys.js";
export { API_KEY_PREFIX, API_KEY_RATE_LIMIT } from "./api-keys.js";
export { checkBreachedPassword } from "./breached-password.js";
export type { DirectoryAccountChange } from "./directory.js";
export { createDirectory } from "./directory.js";
export {
  emailLocale,
  passwordResetEmail,
  signInCodeEmail,
  verificationEmail,
} from "./email.js";
export type { Edition, InviteLookup } from "./email-allowlist.js";
export {
  ALLOWLIST_USAGE,
  addAllowlistEmail,
  authEmailAllowlistMode,
  EDITIONS,
  EMAIL_NOT_INVITED_MESSAGE,
  emailEdition,
  FREE_FOR_EVERYONE,
  isAllowlistEmail,
  lookupEdition,
  lookupInvite,
  normalizeEmail,
  parseEmailAllowlistArgs,
  removeAllowlistEmail,
  runEmailAllowlist,
} from "./email-allowlist.js";
export { emailCopyAvailable } from "./email-copy/deployment-copy.js";
export type { HomeDeletionReason } from "./home-deletion-email.js";
export { homeDeletionEmail } from "./home-deletion-email.js";
export type { IdentityExchangeConfig } from "./identity-exchange.js";
export { parseIdentityExchangeConfig } from "./identity-exchange.js";
export { MOBILE_PASSKEY_SIGN_IN_PATH } from "./mobile-passkey.js";
export { modelCreditEmail } from "./model-connection-email.js";
export type { OidcConfig } from "./oidc.js";
export { oidcAuthorizationParams } from "./oidc.js";
export {
  organizationInvitationEmail,
  spaceInvitationEmail,
} from "./organization-invitation-email.js";
export { passkeyRelyingParty } from "./passkey.js";
export type { PlanExpiryEmailOptions } from "./plan-expiry-email.js";
export { planExpiryEmail, planExpiryRenewUrl } from "./plan-expiry-email.js";
export {
  integrationClaimConfirmEmail,
  pluginSubmissionAdminEmail,
  pluginSubmissionReceivedEmail,
  pluginSubmissionReviewedEmail,
} from "./plugin-submission-email.js";
export { referralEmail } from "./referral-email.js";
export {
  createRemoteDeviceKey,
  remoteDevicePublicKey,
  remoteDeviceSignature,
  remoteDeviceSignatureMatches,
} from "./remote-device-key.js";
export { issueRemoteEnterTicket } from "./remote-enter-ticket.js";
export type { SocialAuthConfig } from "./social.js";
export { publicSignInProviders, socialAuthFromFields } from "./social.js";
export { unprovenAddressRecord } from "./unproven-address.js";
export { welcomeEmail } from "./welcome-email.js";

export interface AuthEnv extends RemoteDeviceEnrollment {
  mcpOAuthPlugins?: ReturnType<typeof mcpOAuthPlugins>;
  analytics?: ProductAnalytics;
  partnerProgram?: PartnerProgram;
  passwordAuth?: boolean;
  emailCodeOnly?: boolean;
  /** Opt-in: rejects new passwords found in Have I Been Pwned. Calls an outside service. */
  breachedPasswordCheck?: boolean;
  oidc?: OidcConfig;
  identityExchange?: IdentityExchangeConfig;
  /** Google and Apple, each present only when its credentials are set. */
  social?: SocialAuthConfig;
  socialSignInOwnerId?: string;
  secret: string;
  baseURL: string;
  webOrigin: string;
  signupsEnabled: string | undefined;
  signupAllowlist: string | undefined;
  /** Invite-only admission (true), or the issuer's tunnel entitlement list ("team"). */
  emailAllowlist?: boolean | "team";
  /** Require mailbox proof independently of optional signup admission restrictions. */
  requireVerifiedEmail?: boolean;
  blockDisposableEmails?: boolean;
  /** When set, only a request it accepts may create an account, whatever the signup policy. */
  admitsSignup?: (headers: Headers | undefined) => boolean;
  /** False on desktop `This computer` stacks while phone access is turned off. */
  phonePairingEnabled?: boolean;
  extraOrigins?: string[];
  /** SHA-256 signing certificate fingerprints of Android apps allowed to use this server's passkeys. */
  androidAppCertFingerprints?: string[];
  email?: TransactionalEmailProvider;
  logger?: BetterAuthOptions["logger"];
  onEmailError?: (error: unknown) => void;
  beforeDeleteUser?: (userId: string) => Promise<void>;
  /** Runs once the account is gone. */
  afterDeleteUser?: (userId: string) => Promise<void>;
  /** Runs when a session row is deleted. Delivery also drops a token whose session is missing or expired. */
  afterDeleteSession?: (session: AuthSession) => Promise<void>;
  /** Runs when a password change replaces the caller's own session instead of ending it. */
  afterReplaceSession?: (previous: AuthSession, session: AuthSession) => Promise<void>;
  /** Runs after each sign-in, with the headers of the request that signed in. */
  afterSignIn?: (userId: string, headers?: Headers) => Promise<void>;
  /** The operator provisions accounts from a directory over SCIM (see `createDirectory`). */
  directoryProvisioning?: boolean;
  /** Setting a per-minute limit enables the bot API key plugin. */
  enrollMember?: DirectoryEnrollment;
  /** Requests one API key may make per minute; defaults to `API_KEY_RATE_LIMIT.maxRequests`. */
  apiKeyRequestsPerMinute?: number;
}

type AuthSession = { id: string; userId: string };

/** Sign-in codes are short-lived, single use and hashed at rest. */
export const SIGN_IN_CODE_EXPIRES_IN_SECONDS = 10 * 60;

/**
 * The only header Better Auth reads a client IP from. The API sets it from the socket peer and its
 * trusted proxies and drops any client-supplied copy, so a caller cannot choose its own address.
 */
export const CLIENT_IP_HEADER = "x-rakazo-client-ip";

/**
 * Shared across API processes. Off outside production so tests can sign in freely, unless
 * `AUTH_RATE_LIMIT_ENABLED` says otherwise.
 */
export function authRateLimitOptions(
  nodeEnv = process.env.NODE_ENV,
  override = process.env.AUTH_RATE_LIMIT_ENABLED,
) {
  const rule = { window: 15 * 60, max: 10 };
  return {
    enabled: parseEnvFlag("AUTH_RATE_LIMIT_ENABLED", override, nodeEnv === "production"),
    storage: "database" as const,
    customRules: {
      ...Object.fromEntries(CREDENTIAL_PATHS.map((path) => [path, rule])),
      // Mailbox reservations below enforce the strict limit without exhausting a shared NAT.
      [SEND_SIGN_IN_CODE_PATH]: { window: 15 * 60, max: 1000 },
      [CODE_SIGN_IN_PATH]: { window: 15 * 60, max: 1000 },
      "/request-account-deletion": { window: 600, max: 3 },
      "/request-identity-code": { window: 600, max: 3 },
      "/confirm-identity": rule,
      "/passkey/verify-authentication": rule,
      "/passkey/verify-registration": rule,
      // Sign-in pages request a challenge on load for passkey autofill.
      "/passkey/generate-authenticate-options": { window: 60, max: 30 },
      "/mobile-passkey/start": { window: 60, max: 30 },
      "/mobile-passkey/exchange": rule,
      "/phone-pairing/create": { window: 600, max: 10 },
      "/phone-pairing/exchange": rule,
    },
  };
}

export function createAuth(prisma: PrismaClient, env: AuthEnv) {
  if (
    env.emailCodeOnly &&
    (env.passwordAuth !== false ||
      !env.email ||
      env.oidc ||
      env.identityExchange ||
      env.social?.providers.length)
  )
    throw new Error("Email-code-only sign-in requires mail delivery and no other sign-in provider");
  if (
    env.passwordAuth === false &&
    !env.oidc &&
    !env.emailCodeOnly &&
    !env.social?.providers.length
  )
    throw new Error(
      "Disabling password auth requires OIDC, social sign-in or email-code-only configuration",
    );
  // A failed lookup still sends the email, in the asking browser's language.
  const emailLocaleOf: EmailLocaleOf = async (account, headers) => {
    try {
      const saved = await prisma.user.findUnique({ where: account, select: { locale: true } });
      return emailLocale(saved?.locale, headers);
    } catch {
      return emailLocale(null, headers);
    }
  };
  const discovery = env.oidc ? oidcDiscovery(env.oidc) : undefined;
  const inviteOnly = env.emailAllowlist === true;
  const publicIssuerOtp = env.emailAllowlist === "team" && env.identityExchange?.kind === "issuer";
  const requireVerifiedMailbox = env.requireVerifiedEmail === true || publicIssuerOtp;
  const { admission, signupEmailAllowed } = signupAdmission(env);
  const otpAdmission = (headers: Headers | undefined) =>
    publicIssuerOtp && (!env.admitsSignup || env.admitsSignup(headers))
      ? { enabled: true, allowlist: [] }
      : admission(headers);
  const { provisioned, claimable, setupWorkspace } = directoryAdmission(
    prisma,
    env.directoryProvisioning,
  );
  // SSO-only deployments keep every email credential closed, codes included.
  const emailCodeSignIn =
    env.emailCodeOnly === true ||
    ((Boolean(env.email) || env.identityExchange?.kind === "local") && env.passwordAuth !== false);
  const relyingParty =
    env.passwordAuth === false
      ? null
      : passkeyRelyingParty(env.webOrigin, env.androidAppCertFingerprints);
  const google = env.social?.providers.find(
    (provider): provider is GoogleProviderConfig => provider.id === "google",
  );
  const apple = env.social?.providers.find(
    (provider): provider is AppleProviderConfig => provider.id === "apple",
  );
  const appleSecret = apple ? createAppleClientSecretCache(apple) : undefined;
  // Better Auth's own token key, so every stored token shares one cipher and key.
  let authContext: Promise<{ secretConfig: TokenKey }> | undefined;
  const tokenKey = async () => (await authContext!).secretConfig;
  const auth = betterAuth({
    appName: "VNBot",
    logger: env.logger,
    secret: env.secret,
    baseURL: env.baseURL,
    disabledPaths: ["/token"],
    trustedOrigins: (request) => [
      ...buildTrustedOrigins({
        origins: [env.webOrigin, env.baseURL],
        extraOrigins: env.extraOrigins,
      }),
      APP_CALLBACK_ORIGIN,
      EXACT_SCHEME_ORIGIN,
      ...socialTrustedOrigins(env.social, request),
    ],
    account: {
      accountLinking: { enabled: true, disableImplicitLinking: true, trustedProviders: [] },
      encryptOAuthTokens: true,
    },
    // Store only a hash of identifiers that carry an emailed token. Other
    // identifiers hold no secret and stay readable.
    verification: {
      storeIdentifier: {
        default: "plain",
        overrides: {
          "reset-password:": "hashed",
          "delete-account-": "hashed",
          [ACCOUNT_EXPORT_TOKEN_PREFIX]: "hashed",
          [BOTS_EXPORT_TOKEN_PREFIX]: "hashed",
          [EXACT_SIGN_IN_CODE_PREFIX]: "hashed",
          [MOBILE_PASSKEY_CODE_PREFIX]: "hashed",
          [PHONE_PAIRING_CODE_PREFIX]: "hashed",
        },
      },
    },
    rateLimit: authRateLimitOptions(),
    advanced: { ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] } },
    socialProviders: {
      ...(google
        ? {
            google: {
              clientId: google.clientId,
              clientSecret: google.clientSecret,
              mapProfileToUser: async (profile) => ({
                // An explicit link already proves control of the local account through
                // signed OAuth state; historical mailbox proof alone never admits signup.
                emailVerified:
                  googleEmailVerified(profile) ||
                  (profile.email_verified === true && Boolean((await getOAuthState())?.link)),
              }),
            },
          }
        : {}),
      ...(apple && appleSecret
        ? {
            apple: {
              clientId: apple.clientId,
              get clientSecret() {
                return appleSecret.current();
              },
              getUserInfo: async (token: Parameters<typeof appleUserInfo>[1]) =>
                appleUserInfo(prisma, token, Boolean((await getOAuthState())?.link)),
            },
          }
        : {}),
    },
    database: prismaAdapter(prisma, {
      provider: "postgresql",
      transaction: env.identityExchange?.kind === "local",
    }),
    emailAndPassword: {
      enabled: env.passwordAuth !== false,
      // Signup policy is mutable deployment state, so the request hook below
      // enforces it instead of freezing an environment value at process start.
      disableSignUp: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        await revokePageApps(prisma, user.id);
        await recordSecurityEvent({
          type: "auth.password.changed",
          userId: user.id,
          metadata: { via: "/reset-password" },
        });
      },
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: env.email
        ? async ({ user, url }, request) => {
            if (inviteOnly && (await lookupInvite(prisma, user.email)) !== "listed") return;
            // Keep the response timing generic. Production providers track and retry the promise,
            // while the composition root drains accepted delivery during graceful shutdown.
            void emailLocaleOf({ id: user.id }, request?.headers)
              .then(async (locale) => env.email?.send(await passwordResetEmail(user, url, locale)))
              .catch((error) => env.onEmailError?.(error));
          }
        : undefined,
    },
    emailVerification: {
      // Open signups get a session at once; the link only marks the address verified.
      sendOnSignUp: Boolean(env.email),
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      sendVerificationEmail: env.email
        ? async ({ user, url }, request) => {
            if (inviteOnly && (await lookupInvite(prisma, user.email)) !== "listed") return;
            const verificationUrl = new URL(url);
            verificationUrl.searchParams.set(
              "callbackURL",
              new URL("/sign-in", env.webOrigin).href,
            );
            const locale = await emailLocaleOf({ id: user.id }, request?.headers);
            await env.email!.send(
              await verificationEmail(user.email, verificationUrl.href, locale),
            );
          }
        : undefined,
    },
    user: {
      // Set by the directory; read with every session so a deactivated account is refused.
      additionalFields: {
        ...DEACTIVATED_AT_FIELD,
        labs: { type: "string[]", required: false, input: false, returned: true },
        guidedOnboarding: GUIDED_ONBOARDING_FIELD,
        ...SIGNUP_ATTRIBUTION_FIELDS,
      },
      validateUserInfo: async ({ user, source }, ctx) => {
        if (source.method !== "oauth") return;
        const providerId = source.oauth?.providerId;
        const reauthentication = (await getOAuthState())?.serverContext;
        const expectedUser = reauthentication?.reauthUserId;
        if (
          typeof expectedUser === "string" &&
          (source.action !== "sign-in" || user.id !== expectedUser)
        )
          return { error: "REAUTHENTICATION_REQUIRED" };
        if (typeof expectedUser === "string") {
          const current = await sessionForAuthHook(ctx);
          if (current && current.session.token !== reauthentication?.reauthSessionToken)
            return { error: "REAUTHENTICATION_REQUIRED" };
        }
        const builtinSocial = providerId === "google" || providerId === "apple";
        if (!builtinSocial && providerId !== "oidc") return;
        if (
          builtinSocial &&
          env.socialSignInOwnerId &&
          (source.action !== "sign-in" || user.id !== env.socialSignInOwnerId)
        )
          return { error: "account_not_linked" };
        const verified = user.emailVerified === true;
        const email = String(user.email ?? "").toLowerCase();
        if (isMessagingEmail(email)) return { error: "EMAIL_NOT_AVAILABLE" };
        if (source.action === "create-user") {
          if (inviteOnly) {
            if ((await lookupInvite(prisma, email)) !== "listed")
              return { error: EMAIL_NOT_INVITED };
            if (!verified && (builtinSocial || requireVerifiedMailbox))
              return { error: "EMAIL_VERIFICATION_REQUIRED" };
            return;
          }
          const policy = admission(ctx?.headers);
          const bypassAllowlist = providerId === "oidc" && env.oidc?.allowSignupBypass;
          if (!policy.enabled) return { error: "REGISTRATION_CLOSED" };
          if (!signupEmailAllowed(email, bypassAllowlist ? [] : policy.allowlist))
            return { error: "EMAIL_NOT_ALLOWED" };
          if (
            !verified &&
            (builtinSocial || publicIssuerOtp || (!bypassAllowlist && policy.allowlist.length > 0))
          )
            return { error: "EMAIL_VERIFICATION_REQUIRED" };
          return;
        }
        if (builtinSocial) {
          if (
            inviteOnly &&
            source.action === "sign-in" &&
            (await lookupInvite(prisma, email)) !== "listed"
          ) {
            return { error: EMAIL_NOT_INVITED };
          }
          if (source.action !== "link-account") return;
          const requested = Boolean((await getOAuthState())?.link);
          return socialLinkRefusal(prisma, String(user.id), { email, verified, requested });
        }
        if (source.action === "link-account") {
          if (!verified) return { error: "unable_to_link_account" };
          // Without a link request, this is sign-in finding an account with the same email.
          // Sign-in never links by email, except to claim an account the directory made.
          if (!(await getOAuthState())?.link)
            return (await claimable(String(user.id))) ? undefined : { error: "account_not_linked" };
          // Anyone can register an address, so linking waits for verification. Without email
          // nothing can verify; then only the account's own browser may link, since the
          // native authorization proxy can plant a link state in any other.
          const target = await ctx.context.internalAdapter.findUserById(String(user.id));
          if (
            !target ||
            (!target.emailVerified &&
              (env.email || (await sessionForAuthHook(ctx))?.user.id !== target.id))
          )
            return { error: "unable_to_link_account" };
          return;
        }
        if (source.action === "sign-in" && user.id) {
          if (inviteOnly && (await lookupInvite(prisma, email)) !== "listed")
            return { error: EMAIL_NOT_INVITED };
          const collision = await ctx.context.internalAdapter.findUserByEmail(email);
          if (collision && collision.user.id !== user.id) return { error: "account_not_linked" };
          const stored = await ctx.context.internalAdapter.findUserById(user.id);
          const credential = await ctx.context.internalAdapter.findCredentialAccount(user.id);
          if (credential?.password && stored?.email.toLowerCase() !== email)
            return { error: "email_does_not_match" };
          // A previous verified claim must not mask a later false/missing claim, and an
          // unverified claim must not move the account onto an address nobody proved.
          await ctx.context.internalAdapter.updateUser(
            user.id,
            verified || stored?.email.toLowerCase() === email
              ? { email, emailVerified: verified }
              : { emailVerified: false },
          );
        }
      },
      deleteUser: {
        enabled: true,
        beforeDelete: async (user) => {
          try {
            await env.beforeDeleteUser?.(user.id);
          } catch (error) {
            if (error instanceof ClientError && error.kind === "CONFLICT")
              throw new APIError("CONFLICT", { message: error.message });
            throw error;
          }
          await prisma.$transaction((tx) => clearAccountIdentity(tx, user.id));
        },
        afterDelete: async (user) => {
          await recordSecurityEvent({ type: "auth.account.deleted", userId: user.id });
          await env.afterDeleteUser?.(user.id);
        },
      },
    },
    plugins: [
      ...(env.mcpOAuthPlugins ?? []),
      socialCallbackProtection(),
      unprovenAddress(),
      signedBearer,
      ...(env.identityExchange
        ? [
            identityExchange(env.identityExchange, {
              enrollRemoteDevice: env.enrollRemoteDevice,
              resolveRemoteEnter: env.resolveRemoteEnter,
              legacyAccountsClaimable: env.legacyAccountsClaimable,
            }),
          ]
        : []),
      expo(),
      // SSO-only deployments keep the identity provider as the only way in.
      ...(env.passwordAuth !== false
        ? [phonePairing(prisma, { enabled: env.phonePairingEnabled === true })]
        : []),
      accountSwitching(),
      // After account switching, so an app's return carries the cookies it changed as well.
      exactSignIn(),
      accountSecurity(
        env.email,
        emailLocaleOf,
        env.oidc?.name,
        env.oidc?.issuer,
        env.passwordAuth !== false,
        env.identityExchange?.kind === "local",
      ),
      identityConfirmation(
        env.email,
        emailLocaleOf,
        env.identityExchange?.kind === "local"
          ? identityCodeRelay(env.identityExchange)
          : undefined,
      ),
      ...(discovery ? [discovery.plugin] : []),
      ...(emailCodeSignIn && env.identityExchange?.kind !== "local"
        ? [
            emailOTP({
              otpLength: 6,
              expiresIn: SIGN_IN_CODE_EXPIRES_IN_SECONDS,
              allowedAttempts: 3,
              storeOTP: "hashed",
              sendVerificationOTP: async ({ email, otp }, ctx) => {
                if (inviteOnly) await requireEmailInvite(prisma, email);
                const locale = signInCodeLocale(localeFromAuthContext(ctx));
                try {
                  const message = await signInCodeEmail(email, otp, {
                    locale,
                    assetBase: signInCodeAssetBase(env.webOrigin),
                  });
                  await env.email?.send(message);
                } catch (error) {
                  env.onEmailError?.(error);
                  throw new APIError("SERVICE_UNAVAILABLE", {
                    code: "EMAIL_DELIVERY_UNAVAILABLE",
                    message:
                      "Could not send the sign-in code. Try again shortly. If it still fails, ask your VNBot administrator to check email delivery.",
                  });
                }
              },
            }),
          ]
        : []),
      ...(env.breachedPasswordCheck ? [breachedPasswordCheck()] : []),
      // Registration keeps the plugin default: a fresh session of the signed-in user.
      // Sign-in creates its session through the session hooks below like every other method.
      ...(relyingParty ? [passkeySignIn(relyingParty), mobilePasskeySignIn(env.webOrigin)] : []),
      ...(env.apiKeyRequestsPerMinute === undefined ? [] : [apiKeys(env.apiKeyRequestsPerMinute)]),
      // Marks the method on the sign-in page; written only alongside a new session cookie.
      lastLoginMethod({ cookieName: LAST_SIGN_IN_COOKIE }),
      organization({
        allowUserToCreateOrganization: false,
        disableOrganizationDeletion: true,
        creatorRole: "owner",
      }),
    ],
    ...authHooks({
      prisma,
      env,
      tokenKey,
      admission,
      signupEmailAllowed,
      otpAdmission,
      discovery,
      inviteOnly,
      requireVerifiedMailbox,
      provisioned,
      setupWorkspace,
    }),
  });
  authContext = auth.$context;
  return Object.assign(auth, {
    emailCodeSignIn,
    registrationOpen: (headers: Headers) => admission(headers).enabled,
    /** Encrypts OAuth tokens stored before encryption was enabled. Safe to rerun. */
    encryptStoredOAuthTokens: async () => encryptStoredOAuthTokens(prisma, await tokenKey()),
    ssoAvailability: () => discovery?.availability(),
    passkeyRpId: relyingParty?.rpID ?? null,
    hasRecentIdentityConfirmation: async (session: { sessionId: string; userId: string }) =>
      hasRecentIdentityConfirmation((await auth.$context).internalAdapter, session),
    issueAccountExportToken: async (userId: string) =>
      issueAccountExportToken((await auth.$context).internalAdapter, userId),
    readAccountExportToken: async (token: string) =>
      readAccountExportToken((await auth.$context).internalAdapter, token),
    spendAccountExportToken: async (token: string) =>
      spendAccountExportToken((await auth.$context).internalAdapter, token),
    /** For a download of chosen bots, holding whose and which as text. */
    issueBotsExportToken: async (grant: string) =>
      issueAccountExportToken(
        (await auth.$context).internalAdapter,
        grant,
        BOTS_EXPORT_TOKEN_PREFIX,
      ),
    consumeBotsExportToken: async (token: string) =>
      consumeAccountExportToken(
        (await auth.$context).internalAdapter,
        token,
        BOTS_EXPORT_TOKEN_PREFIX,
      ),
    apiKeys:
      env.apiKeyRequestsPerMinute === undefined
        ? undefined
        : {
            ...apiKeyMethods(auth.api),
            syncApiKeyRateLimit: () => syncApiKeyRateLimit(prisma, env.apiKeyRequestsPerMinute),
          },
    disposeOidcDiscovery: () => {
      discovery?.dispose();
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

export interface TrustedOriginsInput {
  /** Trusted along with their localhost↔127.0.0.1 twins. */
  origins: string[];
  /** Trusted exactly as given. */
  extraOrigins?: string[];
  /**
   * For matching a request's Origin header: also trust each origin's normalized form and its
   * [::1] twin, and leave out empty values and the app scheme, which that check accepts first.
   */
  requestOrigins?: boolean;
}

/** The one trusted-origin list, for Better Auth and the API's request origin check. */
export function buildTrustedOrigins({
  origins,
  extraOrigins = [],
  requestOrigins = false,
}: TrustedOriginsInput): string[] {
  const listed = requestOrigins
    ? origins.filter((origin) => origin && origin !== APP_SCHEME_ORIGIN)
    : origins;
  const variants = listed.flatMap(requestOrigins ? requestOriginVariants : loopbackTwinOrigins);
  return [...new Set([...listed, ...extraOrigins, ...variants])];
}

// The native HTTP Origin is a wire identifier shared with installed clients.
// OS callbacks must use the scheme registered by the VNBot app.
const APP_SCHEME_ORIGIN = "rakazo://";
const APP_CALLBACK_ORIGIN = "vnbot://";
const EXACT_SCHEME_ORIGIN = `${new URL(EXACT_SIGN_IN_CALLBACK_URL).protocol}//`;

function requestOriginVariants(origin: string): string[] {
  const variants = loopbackTwinOrigins(origin);
  try {
    const url = new URL(origin);
    if (url.protocol === "http:" || url.protocol === "https:") {
      variants.push(url.origin);
    }
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      const v6 = new URL(origin);
      v6.hostname = "[::1]";
      variants.push(v6.origin);
    }
  } catch {
    return variants;
  }
  return variants;
}

function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

/** Same-scheme/port localhost and 127.0.0.1 variants when `origin` is loopback. */
function loopbackTwinOrigins(origin: string): string[] {
  try {
    const url = new URL(origin);
    if (!isLoopbackHost(url.hostname)) return [];
    const twins: string[] = [];
    for (const host of ["localhost", "127.0.0.1"] as const) {
      if (host === url.hostname) continue;
      const twin = new URL(origin);
      twin.hostname = host;
      twins.push(twin.origin);
    }
    return twins;
  } catch {
    return [];
  }
}

/**
 * Spaces are Better Auth organizations, but their lifecycle belongs to the
 * product RPCs. No client calls the organization plugin over HTTP, so every
 * route under it stays closed, including ones a future plugin version adds.
 */
export function isBlockedAuthPath(path: string): boolean {
  // API keys are managed through the app's procedures, which ask the person to confirm it's them.
  return (
    path.startsWith("/organization") || path.startsWith("/api-key") || path === "/oauth2/consent"
  );
}

/** VNBot 0.3.9: the sign-in screen names its language on this header; the body has no field for it. */
function localeFromAuthContext(ctx: unknown): string | undefined {
  if (!ctx || typeof ctx !== "object") return undefined;
  const record = ctx as { headers?: Headers; request?: Request };
  return (
    record.headers?.get("x-rakazo-locale") ??
    record.request?.headers.get("x-rakazo-locale") ??
    undefined
  );
}
