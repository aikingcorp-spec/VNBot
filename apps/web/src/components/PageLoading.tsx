import { Trans, useLingui } from "@lingui/react/macro";
import { Spinner } from "@rakazo/ui-web";

export function SignupLoading({
  search,
  ...props
}: React.ComponentPropsWithoutRef<"div"> & { search: string }) {
  return (
    <div
      className="grid h-full place-content-center justify-items-center gap-4 bg-background"
      {...props}
    >
      <PageLoading />
      <a href={`/sign-in${search}`} className="text-body text-foreground underline">
        <Trans>Back to sign in</Trans>
      </a>
    </div>
  );
}

/** A whole-page wait. The spinner fades in late, so a quick load paints nothing in between. */
export function PageLoading(props: React.ComponentPropsWithoutRef<"div">) {
  const { t } = useLingui();
  return (
    <div className="grid h-full place-items-center bg-background" {...props}>
      <span className="animate-in fade-in-0 fill-mode-both delay-500 duration-300 motion-reduce:animate-none">
        <Spinner
          className="size-5 text-muted-foreground motion-reduce:animate-none"
          aria-label={t`Loading…`}
        />
      </span>
    </div>
  );
}
