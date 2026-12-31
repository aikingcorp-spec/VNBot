import type { Me } from "@rakazo/contracts";
import type { Dispatch, SetStateAction } from "react";
import { ComputerUpdateProgress } from "../../../components/computers/ComputerUpdateProgress";
import type { SpaceQueries } from "../../../lib/query/query";
import { queryClient } from "../../../lib/query/query";
import { LazyHostComputerPrompt } from "../lazy-host-computer-prompt";
import { TimezonePrompt, withSavedTimezone } from "../timezone-prompt";

export function ShellPrompts({
  userId,
  bootstrapMe,
  me,
  queries,
  setBootstrapMe,
  onCompleted,
}: {
  userId: string | undefined;
  bootstrapMe: Me | null | undefined;
  me: Me | null | undefined;
  queries: SpaceQueries;
  setBootstrapMe: Dispatch<SetStateAction<Me | null | undefined>>;
  onCompleted: () => void;
}) {
  return (
    <>
      <ComputerUpdateProgress onCompleted={onCompleted} />
      {bootstrapMe !== undefined ? (
        <LazyHostComputerPrompt
          initialMe={me ?? bootstrapMe ?? undefined}
          onMeUpdated={(update) => {
            setBootstrapMe(update);
            queryClient.setQueryData<Me | null>(queries.me.queryOptions().queryKey, update);
          }}
        />
      ) : null}
      {userId && bootstrapMe ? (
        <TimezonePrompt
          key={userId}
          userId={userId}
          timezone={bootstrapMe.timezone}
          onSaved={(me, adopted) => setBootstrapMe((prev) => withSavedTimezone(prev, me, adopted))}
        />
      ) : null}
    </>
  );
}
