// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { botShareDestination } from "../../auth/sign-in-next";
import { selectedSpaceId } from "../../query/rpc";
import { useBoundSpaceId } from "../../query/space-rpc";

/**
 * Where an order is paid, naming the Space that created it: the payment page opens outside the
 * app shell, so it cannot rely on which Space this browser last selected.
 */
export function paymentPath(
  orderId: string,
  spaceId: string | null | undefined,
  next?: string | null,
): string {
  const path = `/billing/pay/${encodeURIComponent(orderId)}`;
  const params = new URLSearchParams();
  if (spaceId) params.set("space", spaceId);
  const destination = botShareDestination(next ?? null);
  if (destination) params.set("next", destination);
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** `paymentPath` for orders of the Space this part of the screen acts on. */
export function usePaymentPath() {
  const bound = useBoundSpaceId();
  return (orderId: string, next?: string | null) =>
    paymentPath(orderId, bound === undefined ? selectedSpaceId() : bound, next);
}

const SPACE_ID = /^[A-Za-z0-9_-]{1,200}$/;

/** The Space a payment address names, or undefined when it names none and follows this browser's. */
export function paymentSpaceId(params: URLSearchParams): string | undefined {
  const space = params.get("space");
  return space && SPACE_ID.test(space) ? space : undefined;
}
