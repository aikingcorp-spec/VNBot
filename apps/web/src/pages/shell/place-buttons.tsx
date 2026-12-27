import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { ArrowUpRight } from "lucide-react";
import { use } from "react";
import { knownPlace, matchPlaces } from "../settings/places/place-match";
import { usePlaces } from "../settings/places/use-places";
import { ShowMeContext } from "./show-me";

type Props = { topic?: string; fallback?: string; serverId?: string };
export function PlaceButtons(props: Props) {
  const nav = use(ShowMeContext);
  if (!nav) return props.fallback ?? null;
  return <Buttons {...props} nav={nav} />;
}
function Buttons({
  topic,
  serverId,
  nav,
}: Props & { nav: NonNullable<React.ContextType<typeof ShowMeContext>> }) {
  const { t } = useLingui();
  const places = usePlaces(nav.scope);
  if (!places.length) return null;
  const matches = serverId
    ? places.filter((p) => p.id === "mcp")
    : matchPlaces(places, topic ?? "");
  if (!matches.length) return <Trans>I couldn't find that in VNBot.</Trans>;
  const available = matches.filter((place) => place.allowed);
  if (!available.length) return <Trans>Ask your administrator for help with this setting.</Trans>;
  return (
    <span className="flex flex-wrap items-center gap-2">
      {available.length > 1 ? t`Which one?` : null}
      {available.map(({ id, label }) => (
        <Button
          key={id}
          size="sm"
          variant="outline"
          className="h-auto min-h-9 max-w-full whitespace-normal"
          onClick={() => {
            const place = knownPlace(places, id);
            if (place) nav.open({ place, serverId });
          }}
        >
          {!serverId ? (
            <span className="sr-only">
              <Trans>Open</Trans>
            </span>
          ) : null}
          {serverId ? t`Review and enter a key` : label}
          <ArrowUpRight aria-hidden />
        </Button>
      ))}
    </span>
  );
}
