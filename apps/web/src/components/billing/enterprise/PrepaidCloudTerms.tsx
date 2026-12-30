// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { useLingui } from "@lingui/react/macro";

export function PrepaidCloudTerms() {
  const { t } = useLingui();
  return [
    t`VNBot Cloud runs bots using the AI you connect.`,
    t`The plan does not include an AI model. When your computer is off, bots cannot use files, apps or signed-in sessions available only on that computer.`,
  ].join(" ");
}
