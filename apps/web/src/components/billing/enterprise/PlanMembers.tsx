// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Dialog, DialogContent } from "@rakazo/ui-web";
import { Suspense, useState } from "react";
import { lazyComponent } from "../../../lib/platform/preload-recovery";
import { useBoundSpaceId } from "../../../lib/query/space-rpc";
import { useOrganizations } from "../../../lib/spaces/organizations";

const OrganizationMembersSettings = lazyComponent(() =>
  import("../../spaces/OrganizationMembersSettings").then(
    (module) => module.OrganizationMembersSettings,
  ),
);

/** Opens the members where a plan has too few seats: without a plan, settings are out of reach. */
export function PlanMembers() {
  const { t } = useLingui();
  const [open, setOpen] = useState(false);
  const spaceId = useBoundSpaceId();
  const { organizations, activeOrganizationId } = useOrganizations();
  // The organization this plan is for, even when another tab has since selected a different one.
  const organization = organizations.find(({ id, spaceIds }) =>
    spaceId ? spaceIds.includes(spaceId) : id === activeOrganizationId,
  );
  if (!organization) return null;
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <Trans>Members</Trans>
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-label={t`Members`} className="max-h-[85dvh] overflow-y-auto p-6">
          <Suspense>
            <OrganizationMembersSettings
              organization={organization}
              onBack={() => setOpen(false)}
            />
          </Suspense>
        </DialogContent>
      </Dialog>
    </>
  );
}
