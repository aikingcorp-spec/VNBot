import { Trans } from "@lingui/react/macro";
import type { LinkFavicons } from "@rakazo/chat-ui/web";
import { LinkFaviconsContext, RemoteImagesContext } from "@rakazo/chat-ui/web";
import {
  ACCOUNT_EXPORT_PAGE_PATH,
  ACCOUNT_IMPORT_PAGE_PATH,
  API_KEYS_PAGE_PATH,
  BOT_MCP_CONSENT_PATH,
  COMPUTER_SIGN_IN_CALLBACK_PATH,
  mcpOAuthAppReturnUrl,
  PAGE_WEB_APP_SPACE_PARAM,
} from "@rakazo/contracts";
import { analyticsScreen } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import {
  Suspense,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Link,
  matchPath,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { SubscriptionGate, useCloudOffer } from "./components/billing/SubscriptionGate";
import { AiDataConsentPrompt } from "./components/call/AiDataConsentPrompt";
import { CallLayout } from "./components/call/CallLayout";
import { DesktopOnlyPage } from "./components/DesktopOnly";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { LocalRemotePresence } from "./components/LocalRemotePresence";
import { MarkdownLinkPrompt } from "./components/messages/markdown-link-prompt";
import { PageLoading, SignupLoading } from "./components/PageLoading";
import { RemoteFrameBridge } from "./components/RemoteFrameBridge";
import type { AppPlace } from "./lib/app-place";
import { AppPlaceContext, CHOOSE_PLACE_PATH, useAppPlace } from "./lib/app-place";
import { isAddingAccount } from "./lib/auth/account-switching";
import { authClient } from "./lib/auth/auth";
import { fetchAuthCapabilities } from "./lib/auth/auth-capabilities";
import { hasSignedInBefore, rememberSignedIn } from "./lib/auth/returning-user";
import {
  holdAnonymousGate,
  holdUnreachableGate,
  sessionGate,
  showSessionUnavailable,
} from "./lib/auth/session-gate";
import {
  MCP_OAUTH_CALLBACK_PATH,
  newAccountDestination,
  ORGANIZATION_INVITE,
  PAGE_APP_SPACE_ID,
  planDestination,
  remoteEnterDestination,
  SLACK_INSTALL_CALLBACK_PATH,
  signInNext,
} from "./lib/auth/sign-in-next";
import { syncLogOutFailure, useSignOut } from "./lib/auth/sign-out";
import { releaseSsoAutoStart } from "./lib/auth/sso-auto-start";
import { completeSsoCallback, SSO_CALLBACK_PATH } from "./lib/auth/sso-flow";
import { syncWebLogoAvatarIdentity } from "./lib/bots/logo-avatar-activity";
import { syncCallIdentity } from "./lib/calls/call-session";
import { loadRemoteEntry } from "./lib/load-remote-entry";
import { analyticsSurface } from "./lib/platform/desktop";
import { identifyMonitoringUser } from "./lib/platform/monitoring";
import { markAfterPaint, markOnce } from "./lib/platform/performance";
import { lazyComponent } from "./lib/platform/preload-recovery";
import { collectionsRailPreference } from "./lib/preferences/collections-rail-pref";
import { remoteImagesPreference } from "./lib/preferences/remote-images-preference";
import {
  QueryUserProvider,
  setQueryUser,
  useQueryUserId,
  useSpaceQueries,
} from "./lib/query/query";
import { rpc } from "./lib/query/rpc";
import { errorCode } from "./lib/query/user-error";
import { readRememberedCloud, rememberCloud } from "./lib/remembered-computer";
import { machinePath, remoteFramePage, startRemoteEntry } from "./lib/remote-frame";
import { useRemotePortal } from "./lib/remote-portal-capability";
import { useWorkspaceApps } from "./lib/use-lab";
import { subscribeWebAppRefusal, webAppRefused } from "./lib/web-app-access";
import { IntegrationCallbackPage } from "./pages/integrations/IntegrationCallback";
import { AppRailLayout } from "./pages/shell/app-rail";
import { readShellOverlay, shellOverlayAnalyticsScreen } from "./pages/shell/shell-overlay-url";
import { AppFailed, SessionUnavailable } from "./SessionFallbacks";

const ShellPage = lazyComponent(() => import("./pages/Shell").then((module) => module.ShellPage));
const WelcomePage = lazyComponent(() =>
  import("./pages/Welcome").then((module) => module.WelcomePage),
);
const RemoteMachinePage = lazyComponent(() =>
  import("./components/RemoteMachine").then((module) => module.RemoteMachinePage),
);
const DownloadsPage = lazyComponent(() =>
  import("./pages/Downloads").then((module) => module.DownloadsPage),
);
const IntegrationSetupPage = lazyComponent(() =>
  import("./pages/integrations/IntegrationSetup").then((module) => module.IntegrationSetupPage),
);
const McpOAuthCallbackPage = lazyComponent(() =>
  import("./pages/integrations/McpOAuthCallback").then((module) => module.McpOAuthCallbackPage),
);
const SlackInstallCallbackPage = lazyComponent(() =>
  import("./pages/integrations/SlackInstallCallback").then(
    (module) => module.SlackInstallCallbackPage,
  ),
);
const SharedPagePage = lazyComponent(() =>
  import("./pages/SharedPage").then((module) => module.SharedPagePage),
);
const ComputerSignInCallbackPage = lazyComponent(() =>
  import("./pages/settings/ComputerSignInCallback").then(
    (module) => module.ComputerSignInCallbackPage,
  ),
);

const AccountApiKeysPage = lazyComponent(() =>
  import("./pages/settings/AccountApiKeysPage").then((module) => module.default),
);
const AccountDataPage = lazyComponent(() =>
  import("./pages/settings/AccountDataPage").then((module) => module.default),
);
const PageAppPage = lazyComponent(() =>
  import("./pages/PageAppPage").then((module) => module.default),
);
const ConversationAsksPage = lazyComponent(() =>
  import("./pages/ConversationAsksPage").then((module) => module.default),
);
const PageReviewHost = lazyComponent(() =>
  import("./components/pages/PageReviewHost").then((module) => module.default),
);
// Only portal sites list computers, so the app itself does not load the list.
const RemotePortalPage = lazyComponent(() =>
  import("./components/RemotePortal").then((module) => module.RemotePortalPage),
);
const AuthPage = lazyComponent(() => import("./pages/auth/Auth").then((module) => module.AuthPage));
const McpConsentPage = lazyComponent(() =>
  import("./pages/auth/McpConsent").then((module) => module.default),
);
const PasswordResetPage = lazyComponent(() =>
  import("./pages/auth/Auth").then((module) => module.PasswordResetPage),
);
const OnboardingPage = lazyComponent(() =>
  import("./pages/onboarding/Onboarding").then((module) => module.OnboardingPage),
);
const NotFoundPage = lazyComponent(() =>
  import("./pages/NotFound").then((module) => module.NotFoundPage),
);
const ArtifactsPage = lazyComponent(() =>
  import("./pages/space/Artifacts").then((module) => module.ArtifactsPage),
);
const CalendarPage = lazyComponent(() =>
  import("./pages/space/Calendar").then((module) => module.CalendarPage),
);
const CollectionsPage = lazyComponent(() =>
  import("./pages/space/Collections").then((module) => module.CollectionsPage),
);
const MailPage = lazyComponent(() =>
  import("./pages/space/Mail").then((module) => module.MailPage),
);
const AdminDefaultsPage = lazyComponent(() =>
  import("./pages/auth/AdminDefaultsPage").then((module) => module.AdminDefaultsPage),
);
const CloudOperationsPage = lazyComponent(() =>
  import("./pages/auth/cloud-operations/CloudOperationsPage").then(
    (module) => module.CloudOperationsPage,
  ),
);
const AdminPage = lazyComponent(() =>
  import("./pages/auth/AdminPage").then((module) => module.AdminPage),
);
const AdminPluginsPage = lazyComponent(() =>
  import("./pages/plugins/AdminPluginsPage").then((module) => module.AdminPluginsPage),
);
const AdminBotTemplatesPage = lazyComponent(() =>
  import("./pages/bot-templates/AdminBotTemplatesPage").then(
    (module) => module.AdminBotTemplatesPage,
  ),
);
const AdminAccessPage = lazyComponent(() =>
  import("./pages/auth/AdminAccessPage").then((module) => module.AdminAccessPage),
);
const NavLinkPage = lazyComponent(() =>
  import("./pages/NavLinkPage").then((module) => module.NavLinkPage),
);
const RedeemPage = lazyComponent(() =>
  import("./pages/auth/Redeem").then((module) => module.RedeemPage),
);
const InvitePage = lazyComponent(() =>
  import("./pages/auth/Invite").then((module) => module.InvitePage),
);
const JoinOrganizationPage = lazyComponent(() =>
  import("./pages/auth/JoinOrganization").then((module) => module.JoinOrganizationPage),
);
const BotSharePage = lazyComponent(() =>
  import("./pages/bot-share/BotSharePage").then((module) => module.BotSharePage),
);
const PrepaidPaymentPage = lazyComponent(() =>
  import("./pages/billing/PrepaidPaymentPage").then((module) => module.PrepaidPaymentPage),
);

function SsoCallbackPage() {
  useEffect(() => {
    completeSsoCallback();
  }, []);
  return null;
}

const REMOTE_JOIN_KEY = "rakazo-remote-join";

function enterFragment(hash: string): { ticket: string; invite?: string; next?: string } {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!raw.startsWith("ticket=")) return { ticket: raw };
  const params = new URLSearchParams(raw);
  const invite = params.get("invite");
  const next = params.get("next");
  return {
    ticket: params.get("ticket") ?? "",
    ...(invite ? { invite } : {}),
    ...(next && remoteFramePage(next) ? { next } : {}),
  };
}

function RemoteEnterPage() {
  const [{ ticket, invite, next }] = useState(() => enterFragment(window.location.hash));
  const [failed, setFailed] = useState(false);
  const destination = invite ? remoteEnterDestination(invite) : (next ?? "/app");
  const signInDestination =
    destination === "/app" ? "/sign-in" : `/sign-in?next=${encodeURIComponent(destination)}`;
  useEffect(() => {
    const next = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, "", next);
    if (!ticket) {
      setFailed(true);
      return;
    }
    return startRemoteEntry(
      () =>
        fetch("/api/auth/remote-enter", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ticket, ...(invite ? { invite } : {}) }),
        }),
      async (response) => {
        if (!response.ok) return setFailed(true);
        // A new person joined the organization on the way in, so there is nothing left to accept.
        const { joined } = await response.json().catch(() => ({}));
        window.location.assign(joined ? "/app" : destination);
      },
      () => setFailed(true),
    );
  }, []);
  if (!failed) return <PageLoading />;
  return <RemoteAccessFailure signInDestination={signInDestination} />;
}

function RemoteAccessFailure({ signInDestination }: { signInDestination: string }) {
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const { signingOut, logOut } = useSignOut(signInDestination, setLogoutError);
  return (
    <div className="grid h-full place-items-center bg-background px-6 text-center">
      <div className="flex flex-col items-center">
        <p role="alert" className="text-body text-muted-foreground/80">
          <Trans>Something went wrong. Try again.</Trans>
        </p>
        <div className="mt-4 flex items-center gap-2">
          <Button variant="secondary" render={<a href={signInDestination} />}>
            <Trans>Open VNBot</Trans>
          </Button>
          <Button variant="ghost" disabled={signingOut} onClick={() => void logOut()}>
            <Trans>Log out</Trans>
          </Button>
        </div>
        {logoutError ? <p role="alert">{logoutError}</p> : null}
      </div>
    </div>
  );
}

function RemoteJoinPage() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const raw = window.location.hash.startsWith("#")
      ? window.location.hash.slice(1)
      : (sessionStorage.getItem(REMOTE_JOIN_KEY) ?? "");
    window.history.replaceState(null, "", window.location.pathname);
    if (!raw) {
      setFailed(true);
      return;
    }
    sessionStorage.setItem(REMOTE_JOIN_KEY, raw);
    const params = new URLSearchParams(raw);
    const deviceId = params.get("device");
    const invite = params.get("invite");
    if (!deviceId) {
      setFailed(true);
      return;
    }
    return startRemoteEntry(
      () => rpc.remoteHosts.enter({ deviceId }),
      (result) => {
        if (!result.href) {
          setFailed(true);
          return;
        }
        sessionStorage.removeItem(REMOTE_JOIN_KEY);
        window.location.assign(
          `${machinePath(deviceId)}${invite ? `#${new URLSearchParams({ invite })}` : ""}`,
        );
      },
      (error) => {
        if (errorCode(error) === "UNAUTHORIZED")
          window.location.assign(`/sign-in?next=${encodeURIComponent("/remote-join")}`);
        else setFailed(true);
      },
    );
  }, []);
  return failed ? (
    <RemoteAccessFailure signInDestination="/sign-in?next=%2Fremote-join" />
  ) : (
    <PageLoading />
  );
}

/** The address a computer has for people elsewhere; they sign in through the central portal. */
const REMOTE_COMPUTER_HOST = /^h[a-f0-9]{32}\./;

function SignedInJoin() {
  const { invitationId = "" } = useParams();
  return <JoinOrganizationPage invitationId={invitationId} />;
}

function SignedInInvite() {
  const { token = "" } = useParams();
  return token.startsWith(ORGANIZATION_INVITE) ? (
    <JoinOrganizationPage invitationId={token.slice(ORGANIZATION_INVITE.length)} />
  ) : (
    <InvitePage />
  );
}

function UnsignedJoin() {
  const { invitationId = "" } = useParams();
  const page = `/join/${invitationId}`;
  return REMOTE_COMPUTER_HOST.test(window.location.hostname) ? (
    <UnsignedInvite token={`${ORGANIZATION_INVITE}${invitationId}`} page={page} />
  ) : (
    <Navigate to={`/sign-in?next=${encodeURIComponent(page)}`} replace />
  );
}

function UnsignedSpaceInvite() {
  const { token = "" } = useParams();
  return <UnsignedInvite token={token} page={`/invite/${token}`} />;
}

function UnsignedInvite({ token, page }: { token: string; page: string }) {
  const [stay, setStay] = useState(false);
  useEffect(() => {
    let active = true;
    void loadRemoteEntry()
      .then((body) => {
        const deviceId =
          body && typeof body === "object" && "deviceId" in body
            ? Reflect.get(body, "deviceId")
            : "";
        const portalOrigin =
          body && typeof body === "object" && "portalOrigin" in body
            ? Reflect.get(body, "portalOrigin")
            : "";
        if (
          !deviceId ||
          !portalOrigin ||
          typeof deviceId !== "string" ||
          typeof portalOrigin !== "string" ||
          !token
        ) {
          if (active) setStay(true);
          return;
        }
        const hash = new URLSearchParams({ device: deviceId, invite: token }).toString();
        window.location.assign(`${portalOrigin}/remote-join#${hash}`);
      })
      .catch(() => {
        if (active) setStay(true);
      });
    return () => {
      active = false;
    };
  }, [token]);
  if (!stay) return null;
  return <Navigate to={`/sign-in?next=${encodeURIComponent(page)}`} replace />;
}

// Link icons come from our API, which fetches and caches them; the browser never asks the site.
const linkFavicons: LinkFavicons = {
  load: (origin) => rpc.links.favicon({ origin }),
};

/** A page app's own address, whichever of its sign-in steps is showing. */
function pageAppPath(pathname: string): string {
  return pathname.replace(/^(\/page\/[^/]+(?:\/print)?)\/email\/*$/i, "$1");
}

/** Where sign-in returns a page app: its own address, with the Space it is pinned to. */
function pageAppNext(pathname: string, search: string): string {
  const pinned = new URLSearchParams(search).get(PAGE_WEB_APP_SPACE_PARAM);
  // Only a Space id sign-in will hand back, so the redirect never loops on a malformed one.
  const space = pinned && PAGE_APP_SPACE_ID.test(pinned) ? pinned : null;
  return `${pageAppPath(pathname)}${space ? `?${PAGE_WEB_APP_SPACE_PARAM}=${space}` : ""}`;
}

/** The page app's own address with itself as where sign-in returns, keeping its Space. */
function pageAppSignIn(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.set("next", pageAppNext(pathname, search));
  return `${pathname}?${params}`;
}

export function App() {
  const loadRemoteImages = remoteImagesPreference.use();
  return (
    <RemoteImagesContext.Provider value={loadRemoteImages}>
      <LinkFaviconsContext.Provider value={linkFavicons}>
        <ErrorBoundary fallback={<AppFailed />}>
          {window.location.pathname === SSO_CALLBACK_PATH ? (
            <SsoCallbackPage />
          ) : window.location.pathname === "/remote-enter" ? (
            <RemoteEnterPage />
          ) : window.location.pathname === "/remote-join" ? (
            <RemoteJoinPage />
          ) : window.location.pathname === "/integrations/callback" ? (
            <IntegrationCallbackPage />
          ) : (
            <SessionApp />
          )}
        </ErrorBoundary>
      </LinkFaviconsContext.Provider>
    </RemoteImagesContext.Provider>
  );
}

function ShellOrPortal() {
  const place = useAppPlace();
  if (place?.portal && !place.inCloud) return <RemotePortalPage cloud={place.cloud} />;
  return <ShellPage />;
}

const PORTAL_PATHS = ["/app", "/app/g/:groupId", "/app/:botId"];

function preferenceStore() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Signed-in app routes. On a portal deployment the account's computers open without a plan;
 * only the hosted app, offered beside them when the deployment bills, waits on billing.
 * Elsewhere every route waits on billing, as before.
 */
function AppAccessLayout() {
  const portal = useRemotePortal();
  const userId = useQueryUserId();
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  const offer = useCloudOffer(portal === true);
  if (portal === null || offer === null) return <PageLoading />;
  const params = new URLSearchParams(search);
  const choosing = params.get("choose") === "1";
  const origin = window.location.origin;
  const inCloud =
    portal &&
    offer !== false &&
    !choosing &&
    ((pathname === "/app" && params.has("plans") && planDestination(params) !== null) ||
      readRememberedCloud(preferenceStore(), { userId, origin }));
  const place: AppPlace = {
    portal,
    inCloud,
    ...(portal && offer
      ? {
          cloud: {
            ...offer,
            open: () => {
              rememberCloud(preferenceStore(), { userId, origin });
              params.delete("choose");
              void navigate({ pathname, search: params.toString(), hash }, { replace: true });
            },
          },
        }
      : {}),
  };
  const content = (
    <AppPlaceContext.Provider value={place}>
      <Outlet />
    </AppPlaceContext.Provider>
  );
  const onPortalPage = PORTAL_PATHS.some((path) => matchPath(path, pathname));
  if (portal && !inCloud && onPortalPage) return content;
  return (
    <SubscriptionGate
      fallback={<PageLoading />}
      paywallExit={
        portal ? (
          <Button
            variant="ghost"
            className="fixed top-4 left-4 z-10"
            render={<Link to={CHOOSE_PLACE_PATH} />}
          >
            <Trans>Danh sách máy</Trans>
          </Button>
        ) : undefined
      }
    >
      {content}
    </SubscriptionGate>
  );
}

const DESKTOP_ONLY_BYPASS_PATHS = [
  "/share/bot/:token",
  "/invite/:token",
  "/join/:invitationId",
  "/billing/pay/:orderId",
  "/tai-app",
  "/p/:slugToken",
  "/reset-password",
] as const;

export function allowsRefusedWebUserRoute(pathname: string): boolean {
  return DESKTOP_ONLY_BYPASS_PATHS.some((pattern) => matchPath(pattern, pathname) !== null);
}

function WorkspaceAppRailLayout() {
  const { pathname } = useLocation();
  const place = useAppPlace();
  const collectionsRail = collectionsRailPreference.use();
  const spaceQueries = useSpaceQueries();
  const collectionsQuery = useQuery({
    ...spaceQueries.collections.list.queryOptions({ input: {} }),
    enabled: collectionsRail === "auto" && (!place?.portal || place.inCloud),
  });
  const showCollectionsInRail =
    collectionsRail === "show" ||
    (collectionsRail === "auto" &&
      (collectionsQuery.isError ||
        (collectionsQuery.data?.length ?? 0) > 0 ||
        pathname.startsWith("/app/collections")));
  const workspaceApps = useWorkspaceApps(showCollectionsInRail);
  return <AppRailLayout apps={workspaceApps} />;
}

function SessionApp() {
  const [searchParams] = useSearchParams();
  const next = signInNext(searchParams.get("next"));
  const workspaceApps = useWorkspaceApps();
  const mailEnabled = workspaceApps.some((app) => app.id === "mail");
  const calendarEnabled = workspaceApps.some((app) => app.id === "calendar");
  const webAppIsRefused = useSyncExternalStore(subscribeWebAppRefusal, webAppRefused, () => false);
  const session = authClient.useSession();
  const { pathname, search } = useLocation();
  const appDestination =
    signInNext(pathname + search) ?? (pathname === "/app" ? planDestination(searchParams) : null);
  const screen =
    shellOverlayAnalyticsScreen(readShellOverlay(searchParams)) ?? analyticsScreen(pathname);
  const analyticsUserId = session.data?.user.id;
  const sessionCreatedAt = session.data?.session?.createdAt;
  const lastScreen = useRef<string | undefined>(undefined);
  useEffect(() => {
    // A pending session is not a sign-out; startup already tagged the signed-in user.
    if (session.isPending) return;
    void identifyMonitoringUser(Boolean(analyticsUserId));
  }, [analyticsUserId, session.isPending]);
  useEffect(() => {
    if (!analyticsUserId) {
      lastScreen.current = undefined;
      return;
    }
    if (!screen) return;
    const key = `${analyticsUserId}:${screen}`;
    if (lastScreen.current === key) return;
    lastScreen.current = key;
    void Promise.resolve()
      .then(() => rpc.analytics.screen({ screen, surface: analyticsSurface() }))
      .catch(() => undefined);
  }, [analyticsUserId, screen]);
  const gate = sessionGate(session);
  useLayoutEffect(() => {
    if (gate !== "authenticated" && gate !== "anonymous") return;
    syncWebLogoAvatarIdentity(analyticsUserId ?? null);
    syncCallIdentity(analyticsUserId ?? null);
    syncLogOutFailure(gate === "authenticated");
    if (gate === "authenticated") {
      rememberSignedIn();
      if (sessionCreatedAt) releaseSsoAutoStart(new Date(sessionCreatedAt));
    }
  }, [gate, analyticsUserId, sessionCreatedAt]);
  useEffect(() => {
    if (gate === "authenticated" || gate === "anonymous") setQueryUser(analyticsUserId ?? null);
  }, [gate, analyticsUserId]);
  const [holdingUnreachable, setHoldingUnreachable] = useState(false);
  const nextHolding = holdUnreachableGate(gate, holdingUnreachable);
  if (nextHolding !== holdingUnreachable) setHoldingUnreachable(nextHolding);
  const [holdingAnonymous, setHoldingAnonymous] = useState(false);
  const nextHoldingAnonymous = holdAnonymousGate(gate, holdingAnonymous);
  if (nextHoldingAnonymous !== holdingAnonymous) setHoldingAnonymous(nextHoldingAnonymous);

  useLayoutEffect(() => {
    if (session.isPending) return;
    markOnce("rk:renderer:session-committed");
    markAfterPaint("rk:renderer:session-painted");
  }, [session.isPending]);

  if (matchPath("/tai-app", pathname)) {
    return (
      <Suspense fallback={<PageLoading />}>
        <DownloadsPage signedIn={Boolean(session.data?.user)} />
      </Suspense>
    );
  }
  if (showSessionUnavailable(gate, nextHolding)) {
    return <SessionUnavailable refetch={session.refetch} />;
  }
  if (gate === "loading" && !nextHoldingAnonymous) {
    if (matchPath("/sign-up", pathname) || matchPath("/sign-up/email", pathname)) {
      return <SignupLoading search={search} data-rakazo-app-state="session-pending" />;
    }
    return <PageLoading data-rakazo-app-state="session-pending" />;
  }

  const user = session.data?.user;
  if (user && webAppIsRefused && !allowsRefusedWebUserRoute(pathname)) {
    return <DesktopOnlyPage />;
  }
  return (
    <QueryUserProvider value={user?.id ?? null}>
      <RemoteFrameBridge authenticated={Boolean(user)} />
      <AiDataConsentPrompt key={user?.id ?? "anonymous"} />
      <MarkdownLinkPrompt>
        <div className="h-full" data-rakazo-app-state="ready">
          {user ? <LocalRemotePresence /> : null}
          <Suspense fallback={<PageLoading />}>
            <Routes>
              <Route
                path="/"
                element={
                  user ? <Navigate to="/app" replace /> : <DefaultAuthRedirect next={next} />
                }
              />
              {["/sign-in", "/sign-in/email"].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    user && !isAddingAccount(user.id) ? (
                      <Navigate to={next ?? "/app"} replace />
                    ) : (
                      <AuthPage key={path} mode="in" addingAccount={Boolean(user)} />
                    )
                  }
                />
              ))}
              {["/sign-up", "/sign-up/email"].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    user && !isAddingAccount(user.id) ? (
                      <Navigate to={newAccountDestination(next)} replace />
                    ) : (
                      <AuthPage key={path} mode="up" addingAccount={Boolean(user)} />
                    )
                  }
                />
              ))}
              <Route
                path="/forgot-password"
                element={
                  user && !isAddingAccount(user.id) ? (
                    <Navigate to="/app" replace />
                  ) : (
                    <AuthPage key="forgot" mode="forgot" addingAccount={Boolean(user)} />
                  )
                }
              />
              <Route path="/reset-password" element={<PasswordResetPage />} />
              {(
                [
                  ["export", ACCOUNT_EXPORT_PAGE_PATH],
                  ["import", ACCOUNT_IMPORT_PAGE_PATH],
                ] as const
              ).map(([mode, path]) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    user ? (
                      <AccountDataPage email={user.email} mode={mode} />
                    ) : (
                      <Navigate to={`/sign-in?next=${encodeURIComponent(path)}`} replace />
                    )
                  }
                />
              ))}
              <Route
                path={API_KEYS_PAGE_PATH}
                element={
                  user ? (
                    <AccountApiKeysPage email={user.email} />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(API_KEYS_PAGE_PATH)}`}
                      replace
                    />
                  )
                }
              />
              <Route path="/p/:slugToken" element={<SharedPagePage />} />
              {[
                "/page/:pageId",
                "/page/:pageId/email",
                "/page/:pageId/print",
                "/page/:pageId/print/email",
              ].map((path) => (
                <Route
                  key={path}
                  path={path}
                  element={
                    user ? (
                      path.endsWith("/email") ? (
                        <Navigate to={`${pageAppPath(pathname)}${search}`} replace />
                      ) : (
                        <PageAppPage printOnly={path.endsWith("/print")} />
                      )
                    ) : !signInNext(pageAppNext(pathname, search)) ? (
                      // An address sign-in cannot return to is signed in to the ordinary way.
                      <Navigate to="/sign-in" replace />
                    ) : next === pageAppNext(pathname, search) ? (
                      // Signed out, sign-in happens right here: an installed page app's window
                      // keeps only its own page in scope, and the sign-in page is outside it.
                      <AuthPage key="page-app" mode="in" at={pageAppPath(pathname)} />
                    ) : (
                      <Navigate to={pageAppSignIn(pathname, search)} replace />
                    )
                  }
                />
              ))}
              <Route
                path="/review/:pageId?"
                element={
                  user ? (
                    <PageReviewHost />
                  ) : (
                    <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                  )
                }
              />
              <Route
                path={BOT_MCP_CONSENT_PATH}
                element={
                  user ? (
                    <McpConsentPage email={user.email} />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path={MCP_OAUTH_CALLBACK_PATH}
                element={
                  // A native sign-in returns to the app without needing a web session.
                  user || mcpOAuthAppReturnUrl(new URLSearchParams(search)) ? (
                    <McpOAuthCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path={COMPUTER_SIGN_IN_CALLBACK_PATH}
                element={
                  user ? (
                    <ComputerSignInCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path={SLACK_INSTALL_CALLBACK_PATH}
                element={
                  user ? (
                    <SlackInstallCallbackPage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path="/integrations/setup"
                element={
                  user ? (
                    <IntegrationSetupPage />
                  ) : (
                    <Navigate to="/sign-in?next=/integrations/setup" replace />
                  )
                }
              />
              <Route
                path="/admin"
                element={user ? <AdminPage /> : <Navigate to="/sign-in?next=/admin" replace />}
              />
              <Route
                path="/admin/cloud/:section?"
                element={
                  user ? (
                    <CloudOperationsPage />
                  ) : (
                    <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                  )
                }
              />
              <Route
                path="/admin/plugins"
                element={
                  user ? (
                    <AdminPluginsPage />
                  ) : (
                    <Navigate to="/sign-in?next=/admin/plugins" replace />
                  )
                }
              />
              <Route
                path="/invite/:token"
                element={user ? <SignedInInvite /> : <UnsignedSpaceInvite />}
              />
              <Route
                path="/share/bot/:token"
                element={
                  user ? (
                    <BotSharePage />
                  ) : (
                    <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                  )
                }
              />
              {/* Sign-in returns here inside the app; the first load is handled above. */}
              <Route path="/remote-join" element={<RemoteJoinPage />} />
              <Route
                path="/admin/templates"
                element={
                  user ? (
                    <AdminBotTemplatesPage />
                  ) : (
                    <Navigate to="/sign-in?next=/admin/templates" replace />
                  )
                }
              />
              <Route
                path="/join/:invitationId"
                element={user ? <SignedInJoin /> : <UnsignedJoin />}
              />
              <Route
                path="/m/:deviceId/*"
                element={
                  user ? (
                    <RemoteMachinePage />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(pathname + search)}`}
                      replace
                    />
                  )
                }
              />
              <Route
                path="/redeem/:code?"
                element={
                  user ? (
                    <RedeemPage key={pathname} />
                  ) : (
                    <DefaultAuthRedirect next={pathname} keepNextWhenOpen />
                  )
                }
              />
              <Route
                path="/admin/defaults"
                element={
                  user ? (
                    <AdminDefaultsPage />
                  ) : (
                    <Navigate to="/sign-in?next=/admin/defaults" replace />
                  )
                }
              />
              <Route
                path="/admin/access"
                element={
                  user ? <AdminAccessPage /> : <Navigate to="/sign-in?next=/admin/access" replace />
                }
              />
              <Route
                path="/billing/pay/:orderId"
                element={
                  user ? (
                    <PrepaidPaymentPage />
                  ) : (
                    <Navigate to={`/sign-in?next=${encodeURIComponent(pathname)}`} replace />
                  )
                }
              />
              <Route
                element={
                  user ? (
                    <AppAccessLayout />
                  ) : pathname === "/app" && searchParams.has("plans") && appDestination ? (
                    <DefaultAuthRedirect next={appDestination} keepNextWhenOpen />
                  ) : (
                    <Navigate
                      to={`/sign-in?next=${encodeURIComponent(appDestination ?? pathname)}`}
                      replace
                    />
                  )
                }
              >
                <Route element={<WorkspaceAppRailLayout />}>
                  <Route path="/app" element={<ShellOrPortal />} />
                  <Route path="/app/g/:groupId" element={<ShellOrPortal />} />
                  <Route path="/app/:botId" element={<ShellOrPortal />} />
                  {mailEnabled ? (
                    <Route element={<CallLayout />}>
                      <Route path="/app/mail" element={<MailPage />} />
                    </Route>
                  ) : null}
                  {calendarEnabled ? (
                    <Route element={<CallLayout />}>
                      <Route path="/app/calendar" element={<CalendarPage />} />
                    </Route>
                  ) : null}
                  <Route path="/app/board" element={<Navigate to="/app/collections" replace />} />
                  <Route element={<CallLayout />}>
                    <Route path="/app/collections" element={<CollectionsPage />} />
                    <Route path="/app/collections/:collectionId" element={<CollectionsPage />} />
                  </Route>
                </Route>
                <Route element={<CallLayout />}>
                  <Route path="/onboarding/:step?" element={<OnboardingPage />} />
                  <Route path="/app/artifacts" element={<ArtifactsPage />} />
                  <Route path="/app/artifacts/:artifactId" element={<ArtifactsPage />} />
                  <Route path="/app/x/:linkId" element={<NavLinkPage />} />
                  <Route path="/app/c/:conversationId" element={<ConversationAsksPage />} />
                </Route>
              </Route>
              <Route path="/board" element={<Navigate to="/app/collections" replace />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </div>
      </MarkdownLinkPrompt>
    </QueryUserProvider>
  );
}

function DefaultAuthRedirect({
  next,
  keepNextWhenOpen = false,
}: {
  next: string | null;
  keepNextWhenOpen?: boolean;
}) {
  const returning = hasSignedInBefore();
  const [registrationClosed, setRegistrationClosed] = useState<boolean>();
  useEffect(() => {
    if (returning) return;
    let active = true;
    void fetchAuthCapabilities().then(
      (capabilities) => {
        if (active) setRegistrationClosed(capabilities.registrationOpen === false);
      },
      () => {
        // Keep the usual destination so the auth page can retry its capabilities lookup.
        if (active) setRegistrationClosed(false);
      },
    );
    return () => {
      active = false;
    };
  }, [returning]);

  if (!returning && registrationClosed === undefined) return <PageLoading />;
  if (!next && !returning && !registrationClosed) return <WelcomePage />;
  const path = returning || registrationClosed ? "/sign-in" : "/sign-up";
  const query =
    next && (keepNextWhenOpen || registrationClosed) ? `?next=${encodeURIComponent(next)}` : "";
  return <Navigate to={path + query} replace />;
}
