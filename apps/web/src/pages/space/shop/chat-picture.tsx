import { useLingui } from "@lingui/react/macro";
import { Spinner } from "@rakazo/ui-web";
import { useArtifactImage } from "../../../lib/pages/use-artifact-image";

/** A picture in a customer's chat: theirs, or one the bot made. */
export function ChatPicture({ botId, artifactId }: { botId: string; artifactId: string }) {
  const { t } = useLingui();
  const src = useArtifactImage({ botId }, artifactId);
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
