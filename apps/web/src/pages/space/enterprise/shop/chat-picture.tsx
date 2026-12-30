// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { fetchArtifactBlob } from "../../../../lib/pages/artifact-open";
import { selectedSpaceId } from "../../../../lib/query/rpc";

/** A picture in a customer's chat: theirs, or one the bot made. */
export function ChatPicture({ botId, artifactId }: { botId: string; artifactId: string }) {
  const { t } = useLingui();
  const picture = useQuery({
    queryKey: ["shop-picture", selectedSpaceId(), botId, artifactId],
    queryFn: () => fetchArtifactBlob({ botId }, artifactId),
    staleTime: Number.POSITIVE_INFINITY,
  });
  const { data } = picture;
  const src = useMemo(() => data && URL.createObjectURL(data), [data]);
  useEffect(() => () => void (src && URL.revokeObjectURL(src)), [src]);
  if (picture.isError)
    return (
      <p role="alert" className="text-body-sm text-muted-foreground">
        <Trans>Could not load this picture.</Trans>{" "}
        <Button variant="link" size="xs" onClick={() => void picture.refetch()}>
          <Trans>Retry</Trans>
        </Button>
      </p>
    );
  if (!src)
    return (
      <div className="grid size-40 place-items-center rounded-2xl bg-muted">
        <Spinner className="size-5" aria-label={t`Loading picture…`} />
      </div>
    );
  return (
    <a href={src} target="_blank" rel="noreferrer" className="block w-fit">
      <img
        src={src}
        alt={t`From this chat`}
        className="max-h-72 max-w-full rounded-2xl border border-border object-contain"
      />
    </a>
  );
}
