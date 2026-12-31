import { useEffect, useState } from "react";
import { Navigate, useParams } from "react-router-dom";
import { ORGANIZATION_INVITE } from "../../lib/auth/sign-in-next";
import { loadRemoteEntry } from "../../lib/enterprise/load-remote-entry";
import { lazyComponent } from "../../lib/platform/preload-recovery";

const InvitePage = lazyComponent(() => import("./Invite").then((module) => module.InvitePage));
const JoinOrganizationPage = lazyComponent(() =>
  import("./JoinOrganization").then((module) => module.JoinOrganizationPage),
);

/** The address a computer has for people elsewhere; they sign in through the central portal. */
const REMOTE_COMPUTER_HOST = /^h[a-f0-9]{32}\./;

export function SignedInJoin() {
  const { invitationId = "" } = useParams();
  return <JoinOrganizationPage invitationId={invitationId} />;
}

export function SignedInInvite() {
  const { token = "" } = useParams();
  return token.startsWith(ORGANIZATION_INVITE) ? (
    <JoinOrganizationPage invitationId={token.slice(ORGANIZATION_INVITE.length)} />
  ) : (
    <InvitePage />
  );
}

export function UnsignedJoin() {
  const { invitationId = "" } = useParams();
  const page = `/join/${invitationId}`;
  return REMOTE_COMPUTER_HOST.test(window.location.hostname) ? (
    <UnsignedInvite token={`${ORGANIZATION_INVITE}${invitationId}`} page={page} />
  ) : (
    <Navigate to={`/sign-in?next=${encodeURIComponent(page)}`} replace />
  );
}

export function UnsignedSpaceInvite() {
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
