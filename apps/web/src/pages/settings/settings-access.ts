import { canManageOrganizationMembers } from "@rakazo/core";
import { useQuery } from "@tanstack/react-query";
import { useCloudComputers } from "../../components/computers/CloudComputerSizes";
import {
  userDevicesQuery,
  useThisComputer,
} from "../../components/computers/ComputerDeviceSettings";
import { useDesktopPhoneAccess } from "../../lib/platform/use-desktop-phone-access";
import { useQueryUserId } from "../../lib/query/query";
import { useRemoteEdition } from "../../lib/remote-edition";
import { useOrganizations } from "../../lib/spaces/organizations";

export function useSettingsAccess({
  billingEnabled,
  hasPaidPlan,
  canCreateSpace,
  computerSettingsEnabled,
  isMachineOwner,
}: {
  billingEnabled: boolean;
  hasPaidPlan: boolean;
  canCreateSpace: boolean;
  computerSettingsEnabled: boolean;
  isMachineOwner: boolean;
}) {
  const edition = useRemoteEdition();
  const { organizations, activeOrganizationId } = useOrganizations();
  const organization = organizations.find((candidate) => candidate.id === activeOrganizationId);
  const managesOrganization = Boolean(organization && canManageOrganizationMembers(organization));
  const showOrganization =
    managesOrganization && ((billingEnabled && hasPaidPlan) || edition === "team");
  // Hosted plans already open from any device; this page links machines people run themselves.
  const showConnection =
    canCreateSpace && edition !== "free" && (edition === "team" || !billingEnabled);
  const showActivity = isMachineOwner && edition === "team";
  const cloud = useCloudComputers();
  const devices = useQuery(userDevicesQuery(useQueryUserId()));
  const { thisComputer, plainHttp } = useThisComputer();
  // With computer settings on, the tab always shows, so someone with none can see how to add one.
  const showComputer =
    computerSettingsEnabled ||
    Boolean(cloud.data) ||
    cloud.isError ||
    (devices.data?.devices.length ?? 0) > 0 ||
    (devices.data?.phones.length ?? 0) > 0 ||
    devices.isError ||
    thisComputer !== null ||
    plainHttp;
  // The hosted service is updated for everyone; this page is for installations people run themselves.
  const showUpdates = isMachineOwner && !billingEnabled;
  const { phoneAccess } = useDesktopPhoneAccess();
  const hasPhoneAccess = Boolean(phoneAccess);

  return {
    organization,
    managesOrganization,
    showOrganization,
    showConnection,
    showActivity,
    thisComputer,
    showComputer,
    showUpdates,
    hasPhoneAccess,
  };
}
