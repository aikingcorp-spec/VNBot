// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Field, FieldLabel, Input, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { ErrorNotice } from "../../../../components/ErrorNotice";
import { useSave, useSpaceQueries } from "../../../../lib/query/query";
import { errorDetails } from "../../../../lib/query/user-error";
import { useEventListener } from "../../../../lib/use-event-listener";

export function useOperationsConfirmation() {
  const query = useQuery({
    ...useSpaceQueries().cloudOperations.passkeyStatus.queryOptions(),
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const expiresAt = query.data?.expiresAt;
  useTimeout(
    () => void query.refetch(),
    expiresAt ? Math.max(0, Date.parse(expiresAt) - Date.now()) : null,
    expiresAt,
  );
  return query;
}

const KEEP_OPEN_EVERY_MS = 60_000;

/** Only what a person does on the page puts off the idle lock; refreshed data does not. */
export function useKeepOpen(confirmed: boolean) {
  const operations = useSpaceQueries().cloudOperations;
  const client = useQueryClient();
  const last = useRef(0);
  const [due, setDue] = useState<number | null>(null);
  const keepOpen = () => {
    setDue(null);
    last.current = Date.now();
    void operations.keepOpen
      .call()
      .then(({ expiresAt }) =>
        client.setQueryData(operations.passkeyStatus.queryKey(), { hasDevice: true, expiresAt }),
      )
      .catch(() => {
        last.current = 0;
        return client.invalidateQueries({ queryKey: operations.passkeyStatus.key() });
      });
  };
  useTimeout(keepOpen, confirmed && due !== null ? Math.max(0, due - Date.now()) : null, due);
  const used = () => {
    const next = last.current + KEEP_OPEN_EVERY_MS;
    if (Date.now() >= next) keepOpen();
    // The last input of a busy minute counts too.
    else setDue(next);
  };
  const target = confirmed ? document : null;
  useEventListener(target, "pointerdown", used);
  useEventListener(target, "keydown", used);
  useEventListener(target, "wheel", used, { passive: true });
}

export function CloudOperationsUnlock({
  hasDevice,
  confirmed = false,
}: {
  hasDevice: boolean;
  confirmed?: boolean;
}) {
  const { t } = useLingui();
  const [code, setCode] = useState("");
  const [showEnroll, setShowEnroll] = useState(!hasDevice || confirmed);
  const operations = useSpaceQueries().cloudOperations;
  const enroll = useSave({
    sensitive: true,
    save: async (entered: string, rpc) => {
      const { startRegistration } = await import("@simplewebauthn/browser");
      const challenge = await rpc.cloudOperations.beginEnrollment(entered ? { code: entered } : {});
      const credential = await startRegistration({ optionsJSON: JSON.parse(challenge.options) });
      return rpc.cloudOperations.finishEnrollment({
        // No extension is asked for, so the server takes none.
        credential: { ...credential, clientExtensionResults: {} },
        challengeId: challenge.challengeId,
      });
    },
    stale: [operations.passkeyStatus.key(), operations.audit.key()],
    onSaved: () => {
      if (!confirmed) setShowEnroll(false);
    },
  });
  const confirm = useSave({
    save: async (_input: undefined, rpc) => {
      const { startAuthentication } = await import("@simplewebauthn/browser");
      const challenge = await rpc.cloudOperations.beginConfirmation();
      const credential = await startAuthentication({ optionsJSON: JSON.parse(challenge.options) });
      return rpc.cloudOperations.finishConfirmation({
        // No extension is asked for, so the server takes none.
        credential: { ...credential, clientExtensionResults: {} },
        challengeId: challenge.challengeId,
      });
    },
    stale: [operations.passkeyStatus.key()],
  });
  const pending = confirm.pending || enroll.pending;
  return (
    <div className="flex min-h-0 flex-col gap-3 rounded-xl border p-4">
      {!confirmed && (
        <SectionHeading>
          <Trans>Unlock Cloud operations</Trans>
        </SectionHeading>
      )}
      {!confirmed && hasDevice && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={pending} onClick={() => confirm.run(undefined)}>
            {confirm.pending && <Spinner />}
            <Trans>Confirm with a passkey</Trans>
          </Button>
          {!showEnroll && (
            <Button variant="outline" disabled={pending} onClick={() => setShowEnroll(true)}>
              <Trans>Enter enrollment code</Trans>
            </Button>
          )}
        </div>
      )}
      {(showEnroll || !hasDevice) && (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            enroll.run(code);
            setCode("");
          }}
        >
          {!confirmed && (
            <p className="text-body text-muted-foreground">
              <Trans>
                Enter the one-time code you were given, then confirm with your fingerprint, face or
                device PIN.
              </Trans>
            </p>
          )}
          {!confirmed && (
            <Field>
              <FieldLabel htmlFor="cloud-enrollment-code">
                <Trans>Enrollment code</Trans>
              </FieldLabel>
              <Input
                id="cloud-enrollment-code"
                type="password"
                value={code}
                maxLength={256}
                required
                autoComplete="off"
                disabled={pending}
                onChange={(event) => setCode(event.target.value)}
              />
            </Field>
          )}
          <Button type="submit" variant={confirmed ? "outline" : "default"} disabled={pending}>
            {enroll.pending && <Spinner />}
            <Trans>Add a device</Trans>
          </Button>
        </form>
      )}
      {(enroll.error || confirm.error) && (
        <ErrorNotice
          error={errorDetails(enroll.error ?? confirm.error, t`Could not verify the passkey`)}
        />
      )}
    </div>
  );
}
