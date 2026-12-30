// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { useEffect, useRef } from "react";
import { Notice } from "../../Notice";
import { PlanMembers } from "./PlanMembers";

/** Why a plan could not be chosen. It sits below every plan, so it brings itself into view. */
export function PlanChoiceError({ error, members }: { error: string; members: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) ref.current?.scrollIntoView?.({ block: "center" });
  }, [error]);
  return (
    <div ref={ref} className="space-y-3">
      <Notice tone="error">{error}</Notice>
      {members ? <PlanMembers /> : null}
    </div>
  );
}
