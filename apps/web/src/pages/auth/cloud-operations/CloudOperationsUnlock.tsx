import { Trans, useLingui } from "@lingui/react/macro";
import { useTimeout } from "@rakazo/chat-ui/hooks";
import { Button, Field, FieldLabel, Input, SectionHeading, Spinner } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ErrorNotice } from "../../../components/ErrorNotice";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorDetails } from "../../../lib/query/user-error";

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
        credential,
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
        credential,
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
