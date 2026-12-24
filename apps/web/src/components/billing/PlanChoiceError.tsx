import { useEffect, useRef } from "react";
import { PlanMembers } from "./PlanMembers";

/** Why a plan could not be chosen. It sits below every plan, so it brings itself into view. */
export function PlanChoiceError({ error, members }: { error: string; members: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) ref.current?.scrollIntoView?.({ block: "center" });
  }, [error]);
  return (
    <>
      <p ref={ref} role="alert" className="text-body text-destructive">
        {error}
      </p>
      {members ? (
        <div>
          <PlanMembers />
        </div>
      ) : null}
    </>
  );
}
