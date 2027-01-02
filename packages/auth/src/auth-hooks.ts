import { AnalyticsVisitorId, PartnerClickId, SignupAttribution } from "@rakazo/contracts";
import {
  analyticsVisitorIdFromHeaders,
  displayName,
  isMessagingEmail,
  isRecord,
  partnerClickFromHeaders,
  signupAttributionFromHeaders,
  signupPolicyFromEnv,
} from "@rakazo/core";
import type { PrismaClient, SecurityEventType } from "@rakazo/db";
import { hasAccountSpaceMembership, recordSecurityEvent, runAsSystem } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import type { BetterAuthOptions } from "better-auth";
import {
  APIError,
  addOAuthServerContext,
  createAuthMiddleware,
  getOAuthState,
} from "better-auth/api";
import { parseSetCookieHeader } from "better-auth/cookies";
import {
  allThenThrow,
  deletionProofKey,
  oidcProofKey,
  revokeAccountWideGrants,
  revokeUnprovenCredentials,
  sessionForAuthHook,
} from "./account-security.js";
import type { directoryAdmission } from "./directory.js";
import {
  inviteUnavailable,
  lookupInvite,
  normalizeEmail,
  requireEmailInvite,
  sessionNotInvited,
} from "./email-allowlist.js";
import { IDENTITY_CONFIRMATION_MS } from "./identity-confirmation.js";
import type { AuthEnv } from "./index.js";
import { reserveMailboxAttempt } from "./limits/mailbox-rate-limit.js";
import type { oidcDiscovery } from "./oidc.js";
import { isCurrentOidcAccount } from "./oidc.js";
import type { signupAdmission } from "./signup/admission.js";
import { isBuiltinAuthorizationURL, requestProviderId } from "./social/social.js";
import { googleAuthorizationParams } from "./social/social-sign-in.js";
import type { TokenKey } from "./token-storage.js";
import { openIdToken, sealIdToken } from "./token-storage.js";
import { CODE_SIGN_IN_PATH, SEND_SIGN_IN_CODE_PATH } from "./unproven-address.js";

type AuthSession = Parameters<NonNullable<AuthEnv["afterDeleteSession"]>>[0];
export const CREDENTIAL_PATHS = [
  "/sign-in/email",
  "/sign-up/email",
  "/request-password-reset",
  SEND_SIGN_IN_CODE_PATH,
  CODE_SIGN_IN_PATH,
] as const;

/**
 * The email OTP plugin also exposes OTP email verification, password reset and
 * email change. VNBot uses links for those, so only sign-in codes stay open.
 */
function isUnusedEmailCodePath(path: string, body: { type?: unknown } | undefined): boolean {
  if (path === SEND_SIGN_IN_CODE_PATH) return body?.type !== "sign-in";
  return path.startsWith("/email-otp/") || path === "/forget-password/email-otp";
}

/** Routes that end sessions other than the caller's own sign-out. Recorded per deleted session. */
const REVOCATION_PATHS = new Set([
  "/revoke-session",
  "/revoke-sessions",
  "/revoke-other-sessions",
  "/phone-pairing/revoke",
]);

/**
 * Whether a successful request ends every other sign-in, as someone does after losing a device.
 * Installed page apps hold their own tokens, so those end with it even when no session was left.
 */
function signsOutEverywhere(path: string, body: unknown): boolean {
  if (path === "/revoke-sessions" || path === "/revoke-other-sessions") return true;
  return path === "/change-password" && isRecord(body) && body.revokeOtherSessions === true;
}

/** Successful account changes worth an audit row. Sign-in, sign-up, sign-out and deletion use hooks. */
const ACCOUNT_EVENT_PATHS: Record<string, SecurityEventType> = {
  "/change-password": "auth.password.changed",
  "/set-password": "auth.password.changed",
  "/passkey/verify-registration": "auth.passkey.added",
  "/passkey/update-passkey": "auth.passkey.changed",
  "/passkey/delete-passkey": "auth.passkey.removed",
};

/**
 * Changing the password with revokeOtherSessions deletes every session, then signs the
 * caller in again, so the caller's device stays signed in under a new session.
 */
function replacedSession(
  ctx: { path?: string; context: { session?: { session: AuthSession } | null } } | null,
): AuthSession | undefined {
  return ctx?.path === "/change-password" ? ctx.context.session?.session : undefined;
}

/**
 * A session token is a bearer credential. Session reads describe sessions
 * without handing any of them out; sign-in and sign-up still return the token
 * they just issued. Returns the redacted body, or undefined to keep it.
 */
function withoutSessionTokens(
  path: string,
  returned: unknown,
): Record<string, unknown> | unknown[] | undefined {
  if (path === "/list-sessions" && Array.isArray(returned)) {
    return returned.map(withoutToken);
  }
  if (
    (path === "/get-session" || path === "/update-session") &&
    isRecord(returned) &&
    isRecord(returned.session)
  ) {
    return { ...returned, session: withoutToken(returned.session) };
  }
  return undefined;
}

/**
 * A sign-in body carries the new session's raw token, which the bearer plugin
 * refuses. Swap in the signed value from the session cookie, so a native client
 * that keeps the body token stores a bearer that works.
 */
function withSignedSessionToken(
  context: {
    newSession: { session: { token: string } } | null;
    responseHeaders?: Headers;
    authCookies: { sessionToken: { name: string } };
  },
  returned: unknown,
): Record<string, unknown> | undefined {
  const token = context.newSession?.session.token;
  if (!token || !isRecord(returned)) return undefined;
  const cookie = parseSetCookieHeader(context.responseHeaders?.get("set-cookie") ?? "").get(
    context.authCookies.sessionToken.name,
  );
  if (!cookie?.value || cookie["max-age"] === 0) return undefined;
  const signed = decodeURIComponent(cookie.value);
  if (!signed.startsWith(`${token}.`)) return undefined;
  if (returned.token === token) return { ...returned, token: signed };
  if (isRecord(returned.session) && returned.session.token === token) {
    return { ...returned, session: { ...returned.session, token: signed } };
  }
  return undefined;
}

function withoutToken(session: unknown): unknown {
  if (!isRecord(session)) return session;
  const { token: _token, ...rest } = session;
  return rest;
}

/** Set while the directory has turned the account off. */
function deactivated(user: object): boolean {
  return "deactivatedAt" in user && Boolean(user.deactivatedAt);
}

function isProviderHostedCallback(
  ctx: { path?: string; params?: Record<string, unknown> } | null | undefined,
): boolean {
  return (
    ctx?.path === "/callback/:id" && (ctx.params?.id === "google" || ctx.params?.id === "apple")
  );
}

function isOidcCallback(
  ctx: { path?: string; params?: Record<string, unknown> } | null | undefined,
): boolean {
  return ctx?.path === "/callback/:id" && ctx.params?.id === "oidc";
}

export function authHooks({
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
}: ReturnType<typeof signupAdmission> &
  Pick<ReturnType<typeof directoryAdmission>, "provisioned" | "setupWorkspace"> & {
    prisma: PrismaClient;
    env: AuthEnv;
    tokenKey: () => Promise<TokenKey>;
    otpAdmission: ReturnType<typeof signupAdmission>["admission"];
    discovery: ReturnType<typeof oidcDiscovery> | undefined;
    inviteOnly: boolean;
    requireVerifiedMailbox: boolean;
  }) {
  return {
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        const providerId = requestProviderId(ctx);
        if (
          (ctx.path === "/sign-in/social" || ctx.path === "/link-social") &&
          ctx.body?.idToken &&
          (providerId === "google" || providerId === "apple")
        )
          throw new APIError("FORBIDDEN", { message: "Browser sign-in required" });

        if (ctx.path === "/sign-in/social") {
          await addOAuthServerContext({
            signupAttribution: signupAttributionFromHeaders(ctx.headers),
            partnerClickId: partnerClickFromHeaders(ctx.headers),
            analyticsVisitorId: analyticsVisitorIdFromHeaders(ctx.headers),
          });
        }
        if (
          ctx.path === "/sign-in/social" &&
          typeof providerId === "string" &&
          ctx.body?.additionalData?.reauthenticate === true
        ) {
          if (
            providerId !== "oidc" &&
            !(
              providerId === "google" &&
              env.social?.providers.some((provider) => provider.id === "google")
            )
          )
            throw new APIError("FORBIDDEN");
          const session = await sessionForAuthHook(ctx);
          if (!session || isMessagingEmail(session.user.email)) throw new APIError("UNAUTHORIZED");
          const accounts = await ctx.context.internalAdapter.findAccounts(session.user.id);
          const current = await Promise.all(
            accounts.map((account) =>
              providerId === "google"
                ? account.providerId === "google"
                : isCurrentOidcAccount(account, env.oidc?.issuer, ctx.context.secretConfig),
            ),
          );
          const accountIds = accounts
            .filter((_, index) => current[index])
            .map((account) => account.accountId);
          if (!accountIds.length || ctx.body.idToken) throw new APIError("FORBIDDEN");
          await addOAuthServerContext({
            reauthProviderId: providerId,
            reauthUserId: session.user.id,
            reauthSessionToken: session.session.token,
            reauthAccountIds: accountIds,
            reauthStartedAt: Math.floor(Date.now() / 1_000),
          });
        }
        if (ctx.path === "/expo-authorization-proxy") {
          const authorizationURL = String(ctx.query?.authorizationURL ?? "");
          const builtin =
            env.social?.providers.some((provider) =>
              isBuiltinAuthorizationURL(provider.id, authorizationURL),
            ) ?? false;
          if (!(builtin || (await discovery?.isAuthorizationURL(authorizationURL)))) {
            throw new APIError("BAD_REQUEST", { message: "Invalid authorizationURL" });
          }
        }
        for (const value of [ctx.body?.email, ctx.body?.newEmail]) {
          if (typeof value === "string" && isMessagingEmail(value)) {
            throw new APIError("BAD_REQUEST", { message: "Email is not available" });
          }
        }
        if (
          env.passwordAuth === false &&
          !(
            env.emailCodeOnly &&
            (ctx.path === SEND_SIGN_IN_CODE_PATH || ctx.path === CODE_SIGN_IN_PATH)
          ) &&
          [...CREDENTIAL_PATHS, "/reset-password", "/change-password", "/set-password"].includes(
            ctx.path,
          )
        ) {
          throw new APIError("FORBIDDEN", {
            code: "PASSWORD_AUTH_DISABLED",
            message: "Password authentication is disabled",
          });
        }
        if (ctx.path === "/reset-password") {
          // A reset proves the mailbox, not the logins someone added before it. Clean up
          // first, so a failure leaves the token unused for another try.
          const token = ctx.body?.token ?? ctx.query?.token;
          const reset =
            typeof token === "string"
              ? await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`)
              : null;
          const user =
            reset && reset.expiresAt > new Date()
              ? await ctx.context.internalAdapter.findUserById(reset.value)
              : null;
          if (user && !user.emailVerified) await revokeUnprovenCredentials(prisma, user.id);
        }
        if (isUnusedEmailCodePath(ctx.path, ctx.body)) throw new APIError("NOT_FOUND");
        if (inviteOnly && (ctx.path === "/sign-in/email" || ctx.path === "/sign-up/email")) {
          await requireEmailInvite(prisma, ctx.body?.email);
        }
        if (inviteOnly && (ctx.path === "/identity/issue" || ctx.path === "/remote-device")) {
          const issuing = await sessionForAuthHook(ctx, { disableRefresh: true });
          if (issuing) {
            const lookup = await lookupInvite(prisma, issuing.user.email);
            if (lookup === "unavailable") throw inviteUnavailable();
            if (lookup === "absent") {
              await ctx.context.internalAdapter.deleteUserSessions(issuing.user.id);
              throw sessionNotInvited();
            }
          }
        }
        const invitedOtp =
          inviteOnly && (ctx.path === SEND_SIGN_IN_CODE_PATH || ctx.path === CODE_SIGN_IN_PATH);
        if (ctx.path === SEND_SIGN_IN_CODE_PATH || ctx.path === CODE_SIGN_IN_PATH) {
          // A code for an unknown address creates an account, so it passes the
          // same registration policy as password signup. A refused address is
          // answered like any other so replies do not reveal which accounts exist.
          // With the invite list on, that list is the admission gate and it runs first.
          const email = invitedOtp
            ? normalizeEmail(ctx.body?.email)
            : String(ctx.body?.email ?? "")
                .trim()
                .toLowerCase();
          if (invitedOtp) await requireEmailInvite(prisma, email);
          if (!(await reserveMailboxAttempt(ctx.context.internalAdapter, email, ctx.path))) {
            throw new APIError("TOO_MANY_REQUESTS", {
              code: "TOO_MANY_REQUESTS",
              message: "Too many attempts. Try again later.",
            });
          }
          if (!invitedOtp && !(await ctx.context.internalAdapter.findUserByEmail(email))) {
            const policy = otpAdmission(ctx.headers);
            if (!policy.enabled || !signupEmailAllowed(email, policy.allowlist)) {
              if (ctx.path === SEND_SIGN_IN_CODE_PATH) return ctx.json({ success: true });
              throw new APIError("BAD_REQUEST", { code: "INVALID_OTP", message: "Invalid OTP" });
            }
          }
        }
        let policy =
          ctx.path === "/sign-up/email"
            ? admission(ctx.headers)
            : ctx.path === "/sign-in/email"
              ? signupPolicyFromEnv(env)
              : undefined;
        let requireEmailVerification = requireVerifiedMailbox;
        if (ctx.path === "/sign-up/email") {
          if (!inviteOnly && !policy?.enabled) {
            throw new APIError("BAD_REQUEST", {
              code: "REGISTRATION_CLOSED",
              message: "Registration is closed",
            });
          }
          const email = String(ctx.body?.email ?? "");
          if (!inviteOnly && policy && !signupEmailAllowed(email, policy.allowlist)) {
            throw new APIError("BAD_REQUEST", {
              code: "EMAIL_NOT_ALLOWED",
              message: "Email is not allowed to register",
            });
          }
          if (
            (requireEmailVerification || (!inviteOnly && (policy?.allowlist.length ?? 0) > 0)) &&
            !env.email
          ) {
            throw new APIError("BAD_REQUEST", {
              message: "Registration requires email delivery",
            });
          }
          if (!inviteOnly) requireEmailVerification ||= (policy?.allowlist.length ?? 0) > 0;
        } else if (policy && !inviteOnly) {
          requireEmailVerification ||= policy.allowlist.length > 0;
        }
        const { findSession, updateUser } = ctx.context.internalAdapter;
        // An SSO sign-in may find an account the directory made; validateUserInfo decides.
        const directoryClaim = Boolean(env.directoryProvisioning) && isOidcCallback(ctx);
        const normalizedOtpEmail =
          invitedOtp && typeof ctx.body?.email === "string"
            ? normalizeEmail(ctx.body.email)
            : undefined;
        // Google and Apple mark an email verified only for mailboxes they host, which proves
        // current control, so their sign-in may join a verified account with that address.
        const providerHostedClaim = isProviderHostedCallback(ctx);
        // Return a request-local override; mutating the shared auth options
        // would leak a concurrent request's policy into another signup.
        return {
          context: {
            ...(ctx.path === "/sign-in/social" &&
              providerId === "google" && {
                body: {
                  ...ctx.body,
                  additionalParams: googleAuthorizationParams(
                    ctx.body.additionalParams,
                    ctx.body.additionalData?.reauthenticate === true,
                  ),
                },
              }),
            ...(normalizedOtpEmail !== undefined
              ? { body: { ...ctx.body, email: normalizedOtpEmail } }
              : {}),
            context: {
              ...(ctx.path === SEND_SIGN_IN_CODE_PATH && env.identityExchange?.kind !== "local"
                ? {
                    // The OTP plugin normally logs delivery rejections and still returns 200.
                    // This endpoint must wait for the delivery result for this request.
                    runInBackgroundOrAwait: async (delivery: Promise<unknown>) => {
                      await delivery;
                    },
                  }
                : {}),
              ...(policy || directoryClaim || providerHostedClaim
                ? {
                    options: {
                      ...(policy ? { emailAndPassword: { requireEmailVerification } } : {}),
                      ...(directoryClaim
                        ? {
                            account: {
                              accountLinking: {
                                disableImplicitLinking: false,
                                requireLocalEmailVerified: false,
                              },
                            },
                          }
                        : {}),
                      ...(providerHostedClaim
                        ? { account: { accountLinking: { disableImplicitLinking: false } } }
                        : {}),
                    },
                  }
                : {}),
              internalAdapter: {
                ...ctx.context.internalAdapter,
                // Better Auth drops an unverified account's logins and sessions when a
                // code proves the mailbox; credentials VNBot stores elsewhere go too.
                ...(ctx.path === CODE_SIGN_IN_PATH
                  ? {
                      updateUser: async (...args: Parameters<typeof updateUser>) => {
                        if (args[1].emailVerified === true)
                          await revokeUnprovenCredentials(prisma, args[0]);
                        return updateUser(...args);
                      },
                    }
                  : {}),
                // Authorize at lookup: bearer conversion happens after before
                // hooks, and auth mutations also read sessions through here.
                findSession: async (token: string) => {
                  const session = await findSession(token);
                  if (!session || isMessagingEmail(session.user.email)) return null;
                  if (deactivated(session.user)) return null;
                  if (inviteOnly) {
                    const lookup = await lookupInvite(prisma, session.user.email);
                    if (lookup !== "listed") {
                      if (lookup === "absent")
                        await ctx.context.internalAdapter.deleteUserSessions(session.user.id);
                      if (ctx.request)
                        throw lookup === "unavailable" ? inviteUnavailable() : sessionNotInvited();
                      return null;
                    }
                  }
                  if (session.user.emailVerified) return session;
                  if (requireVerifiedMailbox) return null;
                  if (env.oidc?.allowSignupBypass) {
                    const accounts = await ctx.context.internalAdapter.findAccounts(
                      session.user.id,
                    );
                    if (accounts.some((account) => account.providerId === "oidc")) return session;
                  }
                  policy ??= signupPolicyFromEnv(env);
                  return policy.allowlist.length === 0 ? session : null;
                },
              },
            },
          },
        };
      }),
      after: createAuthMiddleware(async (ctx) => {
        const accountEvent = ACCOUNT_EVENT_PATHS[ctx.path];
        if (accountEvent && !(ctx.context.returned instanceof APIError)) {
          await recordSecurityEvent({
            type: accountEvent,
            userId: ctx.context.session?.user.id,
            metadata: { via: ctx.path },
          });
        }
        const signedIn = ctx.context.session?.user.id;
        if (
          signedIn &&
          signsOutEverywhere(ctx.path, ctx.body) &&
          !(ctx.context.returned instanceof APIError)
        )
          await revokeAccountWideGrants(prisma, signedIn);
        const returned = ctx.context.returned;
        // These routes fall back to the stored ID token, which is sealed at rest.
        if (
          (ctx.path === "/get-access-token" || ctx.path === "/refresh-token") &&
          isRecord(returned) &&
          typeof returned.idToken === "string"
        ) {
          const idToken = await openIdToken(ctx.context.secretConfig, returned.idToken);
          return ctx.json({ ...returned, idToken: idToken ?? undefined });
        }
        const redacted = withoutSessionTokens(ctx.path, returned);
        if (redacted) return ctx.json(redacted);
        const signed = withSignedSessionToken(ctx.context, returned);
        if (signed) return ctx.json(signed);
      }),
    },
    databaseHooks: {
      account: {
        create: {
          before: async (account) => ({
            data: { ...account, idToken: await sealIdToken(await tokenKey(), account.idToken) },
          }),
        },
        update: {
          before: async (account) =>
            account.idToken === undefined
              ? undefined
              : {
                  data: {
                    ...account,
                    idToken: await sealIdToken(await tokenKey(), account.idToken),
                  },
                },
        },
      },
      session: {
        create: {
          before: async (session, ctx) => {
            // The auth adapter can still be inside the signup transaction.
            const user = await ctx?.context.internalAdapter.findUserById(session.userId);
            const policy =
              ctx?.path === CODE_SIGN_IN_PATH && user?.emailVerified
                ? otpAdmission(ctx.headers)
                : admission(ctx?.headers);
            const oidcSignIn = isOidcCallback(ctx);
            const bypassAllowlist = oidcSignIn && env.oidc?.allowSignupBypass;
            if (!user || isMessagingEmail(user.email)) {
              throw new APIError("FORBIDDEN", {
                code: "EMAIL_VERIFICATION_REQUIRED",
                message: "Email verification required",
              });
            }
            if (deactivated(user)) {
              throw new APIError("FORBIDDEN", {
                code: "ACCOUNT_DEACTIVATED",
                message: "This account is deactivated",
              });
            }
            if (inviteOnly) await requireEmailInvite(prisma, user.email);
            if (
              !user.emailVerified &&
              (requireVerifiedMailbox ||
                (!inviteOnly && policy.allowlist.length > 0 && !bypassAllowlist))
            ) {
              throw new APIError("FORBIDDEN", {
                code: "EMAIL_VERIFICATION_REQUIRED",
                message: "Email verification required",
              });
            }
            // Only admitted sessions provision a workspace; never assign administration.
            const membership = await hasAccountSpaceMembership(prisma, user.id);
            if (!membership) {
              // The host may have revoked membership since it accepted the ticket.
              if (ctx?.path === "/remote-enter") throw new APIError("UNAUTHORIZED");
              if (
                !inviteOnly &&
                (!policy.enabled ||
                  (!bypassAllowlist && !signupEmailAllowed(user.email, policy.allowlist))) &&
                !(await provisioned(user.id))
              ) {
                throw new APIError("FORBIDDEN", {
                  code: "REGISTRATION_CLOSED",
                  message: "Registration is closed",
                });
              }
              await setupWorkspace(user, oidcSignIn && Boolean(env.oidc), env.enrollMember);
            }
          },
          after: async (session, ctx) => {
            await env.afterSignIn?.(session.userId, ctx?.headers);
            env.analytics?.capture(
              session.userId,
              { name: "signed_in" },
              { id: session.id, at: session.createdAt },
            );
            if (!replacedSession(ctx)) {
              await recordSecurityEvent({
                type: "auth.sign_in",
                userId: session.userId,
                ip: session.ipAddress,
                userAgent: session.userAgent,
                metadata: { via: ctx?.path ?? null, providerId: requestProviderId(ctx) },
              });
            }
            const context =
              ctx && ctx.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext
                : undefined;
            const deletionExpiry =
              ctx?.path === "/sign-in/email" || ctx?.path === CODE_SIGN_IN_PATH
                ? session.createdAt.getTime() + IDENTITY_CONFIRMATION_MS
                : requestProviderId(ctx) === "google"
                  ? context?.googleAuthExpiresAt
                  : undefined;
            if (ctx && typeof deletionExpiry === "number" && deletionExpiry > Date.now()) {
              await ctx.context.internalAdapter.createVerificationValue({
                identifier: deletionProofKey(session.id),
                value: session.userId,
                expiresAt: new Date(deletionExpiry),
              });
            }
            // Set only after ID-token verification and exact linked-account binding.
            if (
              ctx &&
              context?.reauthProviderId === "oidc" &&
              context.reauthUserId === session.userId &&
              typeof context.reauthExpiresAt === "number" &&
              context.reauthExpiresAt > Date.now()
            ) {
              await ctx.context.internalAdapter.createVerificationValue({
                identifier: oidcProofKey(session.id),
                value: session.userId,
                expiresAt: new Date(context.reauthExpiresAt),
              });
              await recordSecurityEvent({
                type: "auth.identity.confirmed",
                userId: session.userId,
                metadata: {
                  method: "sso",
                  providerId: "oidc",
                },
              });
            }
            const previous = replacedSession(ctx);
            if (previous) {
              await allThenThrow([
                runAsSystem("move page apps to the replacing sign-in", () =>
                  prisma.pageApp.updateMany({
                    where: { sessionId: previous.id },
                    data: { sessionId: session.id },
                  }),
                ),
                env.afterReplaceSession?.(previous, session),
              ]);
            }
          },
        },
        delete: {
          after: async (session, ctx) => {
            if (ctx?.path === "/sign-out") {
              await recordSecurityEvent({ type: "auth.sign_out", userId: session.userId });
            } else if (ctx?.path && REVOCATION_PATHS.has(ctx.path)) {
              await recordSecurityEvent({
                type: "auth.session.revoked",
                userId: session.userId,
                metadata: { via: ctx.path },
              });
            }
            if (replacedSession(ctx)?.id !== session.id) {
              // A page app ends with the sign-in it was installed through, as a paired computer does.
              await allThenThrow([
                runAsSystem("end page apps with their sign-in", () =>
                  prisma.pageApp.deleteMany({ where: { sessionId: session.id } }),
                ),
                env.afterDeleteSession?.(session),
              ]);
            }
          },
        },
      },
      user: {
        create: {
          after: async (user, ctx) => {
            const attribution = SignupAttribution.safeParse({
              surface: user.signupSurface ?? undefined,
              utmSource: user.signupUtmSource ?? undefined,
              utmMedium: user.signupUtmMedium ?? undefined,
              utmCampaign: user.signupUtmCampaign ?? undefined,
              utmContent: user.signupUtmContent ?? undefined,
              utmTerm: user.signupUtmTerm ?? undefined,
              referringDomain: user.signupReferringDomain ?? undefined,
            });
            env.analytics?.capture(
              user.id,
              { name: "account_created", ...(attribution.success ? attribution.data : {}) },
              { id: user.id, at: user.createdAt },
            );
            const callbackVisitor = AnalyticsVisitorId.safeParse(
              ctx?.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext?.analyticsVisitorId
                : undefined,
            );
            const analyticsVisitorId = callbackVisitor.success
              ? callbackVisitor.data
              : analyticsVisitorIdFromHeaders(ctx?.headers);
            if (analyticsVisitorId) env.analytics?.aliasVisitor?.(user.id, analyticsVisitorId);
            await recordSecurityEvent({
              type: "auth.sign_up",
              userId: user.id,
              metadata: { via: ctx?.path ?? null },
            });
            // Never holds up the signup it reports.
            const partnerClick = PartnerClickId.safeParse(user.signupPartnerClickId);
            if (env.partnerProgram && partnerClick.success)
              void bestEffort(
                "partner program signup",
                env.partnerProgram.trackSignup({
                  clickId: partnerClick.data,
                  customerId: user.id,
                  name: user.name,
                  email: user.email,
                }),
              );
          },
          before: async (user, ctx = null) => {
            if (isMessagingEmail(user.email)) {
              throw new APIError("BAD_REQUEST", { message: "Email is not available" });
            }
            if (inviteOnly) await requireEmailInvite(prisma, user.email);
            const callbackAttribution = SignupAttribution.safeParse(
              ctx?.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext?.signupAttribution
                : undefined,
            );
            const attribution = callbackAttribution.success
              ? callbackAttribution.data
              : signupAttributionFromHeaders(ctx?.headers);
            const callbackClick = PartnerClickId.safeParse(
              ctx?.path === "/callback/:id"
                ? (await getOAuthState())?.serverContext?.partnerClickId
                : undefined,
            );
            const partnerClickId = callbackClick.success
              ? callbackClick.data
              : partnerClickFromHeaders(ctx?.headers);
            return {
              data: {
                ...user,
                signupSurface: attribution.surface,
                signupUtmSource: attribution.utmSource,
                signupUtmMedium: attribution.utmMedium,
                signupUtmCampaign: attribution.utmCampaign,
                signupUtmContent: attribution.utmContent,
                signupUtmTerm: attribution.utmTerm,
                signupReferringDomain: attribution.referringDomain,
                signupPartnerClickId: partnerClickId,
                guidedOnboarding: true,
                ...(user.name !== undefined ? { name: displayName(user.name, "") } : {}),
              },
            };
          },
        },
        update: {
          after: async (user, ctx) => {
            if (ctx?.path === "/update-user" && typeof ctx.body?.name === "string")
              await env.afterNameChange?.(user.id);
          },
          before: async (user) => {
            if (user.email && isMessagingEmail(user.email)) {
              throw new APIError("BAD_REQUEST", { message: "Email is not available" });
            }
            return {
              data: {
                ...user,
                ...(user.name !== undefined ? { name: displayName(user.name, "") } : {}),
              },
            };
          },
        },
      },
    },
  } satisfies Pick<BetterAuthOptions, "hooks" | "databaseHooks">;
}
