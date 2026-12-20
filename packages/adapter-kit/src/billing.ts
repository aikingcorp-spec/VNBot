import type { BillingCancellationReason, ByokTier } from "@rakazo/contracts";
import type { AdapterDescriptor } from "./types.js";

/** A seat write must fit inside the lease time reserved for each provider attempt. */
export const BILLING_REQUEST_TIMEOUT_MS = 30_000;

/** Provider-neutral subscription state. Vendor-specific states map onto these. */
export type BillingSubscriptionStatus =
  | "trialing"
  | "active"
  | "incomplete"
  /** No access; the subscription resumes from the billing portal, so a new checkout would double-bill. */
  | "past_due"
  | "unpaid"
  | "paused"
  | "canceled";

export interface BillingPrice {
  /** Minor currency units, e.g. cents. */
  amount: number;
  currency: string;
  interval: "day" | "week" | "month" | "year";
  intervalCount: number;
}

export interface BillingCreditPurchase {
  /** Stable provider payment identity, including any subsequent refund adjustment. */
  id: string;
  /** Paid net of refunds and lost disputes; a reduction is final. */
  amountCents: number;
  /** Part of `amountCents` an open payment dispute holds back; it returns if the dispute is won. */
  disputedCents?: number;
  /** Subscription service-period end; absent for non-expiring top-ups. */
  expiresAt?: string;
}

export interface BillingPlanPayment {
  invoiceId: string;
  /** Paid before tax, in the currency's minor units. */
  amountCents: number;
  /** Lowercase ISO 4217 code. */
  currency: string;
  createdAt: Date;
  /** Every payment on it refunded in full, or lost to a dispute. */
  reversed: boolean;
}

export interface BillingInvoiceRefund {
  invoiceId: string;
  /** The number on the customer's receipt; null when the provider gave the invoice none. */
  invoiceNumber: string | null;
  /** When the invoice was created, as an ISO timestamp. */
  createdAt: string;
  /** The id the provider's credit purchases list the invoice's payment under; read on a preview. */
  creditPurchaseId: string;
  amountMinor: number;
  currency: string;
  state: "refundable" | "pending" | "succeeded";
  refundId?: string;
  /** What the refund returns, once there is one; it can be less than the charge. */
  refundedMinor?: number;
}

export interface BillingCreditCheckoutRequest {
  customerId: string;
  amountCents: number;
  monthly: boolean;
  successUrl: string;
  cancelUrl: string;
}

export interface BillingByokCheckoutRequest extends Omit<BillingCreditCheckoutRequest, "monthly"> {
  /** How often `amountCents` bills; monthly when omitted. */
  interval?: "month" | "year";
  /** Standard when omitted. */
  tier?: ByokTier;
  /** Omitted when the customer has already used its trial. */
  trialDays?: number;
}

/** Full subscription state for one billing customer, re-fetched from the provider on every sync. */
export interface BillingSubscriptionSnapshot {
  creditAmountCents?: number;
  subscriptionId: string;
  subscriptionItemId: string;
  priceId: string;
  status: BillingSubscriptionStatus;
  seats: number;
  trialEndsAt: Date | null;
  /** Start of the period being billed, or of the trial while one runs. */
  currentPeriodStartsAt: Date | null;
  currentPeriodEndsAt: Date | null;
  cancelAtPeriodEnd: boolean;
  endedAt: Date | null;
  /**
   * When the latest invoice was settled, if it billed anything: a trial's free invoice is no
   * payment. For a subscription that no longer grants access, its first paid invoice counts too.
   */
  paidAt?: Date;
  /** The flat own-key plan, which grants access without credits. */
  byokPlan?: boolean;
  /** What the own-key plan bills each period, which stays at the price it was bought at. */
  byokPriceCents?: number;
  /** The own-key plan's billing period. */
  byokInterval?: "month" | "year";
  /** The own-key plan's tier, which the provider reports with the plan. */
  byokTier?: ByokTier;
  /** Stable identity of the subscription's card across customers, when the provider has one. */
  cardFingerprint?: string;
  cancellationReason?: BillingCancellationReason;
  cancellationComment?: string;
}

/** One own-key plan: its tier, how often it bills, and what it bills each period. */
export interface BillingByokPlan {
  tier: ByokTier;
  interval: "month" | "year";
  amountCents: number;
}

export interface BillingCheckoutRequest {
  customerId: string;
  seats: number;
  /** Omitted when the customer has already used its trial. */
  trialDays?: number;
  successUrl: string;
  cancelUrl: string;
}

/** Provider-supplied own-key tier pricing in the provider's billing currency (e.g. VND). */
export interface BillingByokCatalog {
  /** Lowercase ISO 4217 currency code, e.g. `"vnd"`. */
  currency: string;
  /** Offered own-key tiers; omitted tiers are hidden from the plan picker. */
  tiers: Partial<Record<ByokTier, { monthlyAmount: number; annualAmount: number | null }>>;
}

/** Input for building a prepaid bank-transfer payment instruction for an order. */
export interface BillingPrepaidPaymentRequest {
  orderId: string;
  /** Unique short reference code the buyer includes in the transfer memo. */
  orderCode: string;
  /** Amount due in the currency's minor unit (đồng for VND). */
  amountMinor: number;
  /** Lowercase ISO 4217 currency code. */
  currency: string;
  tier: ByokTier;
  interval: "month" | "year";
}

/** Provider-neutral prepaid bank-transfer payment instruction shown to the buyer. */
export interface BillingPrepaidPaymentInstruction {
  /** Provider-generated payment QR image URL. */
  qrImageUrl: string;
  /** Short bank code (e.g. `"MB"`, `"VCB"`). */
  bankCode: string;
  /** Human-readable bank name for display. */
  bankName: string;
  /** Recipient bank account number. */
  accountNumber: string;
  /** Recipient bank account holder name. */
  accountHolder: string;
  /** Transfer memo the buyer includes so the transfer matches the order. */
  transferContent: string;
}

/** Authenticated bank-transfer event parsed from a prepaid billing webhook. */
export interface BillingPrepaidTransfer {
  /** Provider-assigned unique transfer id for idempotent deduplication. */
  providerEventId: string;
  /** Matched order code (canonical uppercase), or null when the memo carries none. */
  orderCode: string | null;
  /** Transfer amount in minor currency units (đồng for VND). */
  amountMinor: number;
  /** Lowercase ISO 4217 currency code. */
  currency: string;
  /** Direction reported by the bank webhook (`"in"` credits the merchant account). */
  direction: "in" | "out";
  /** Raw transfer description / memo from the bank. */
  content: string;
  /** Optional bank reference code. */
  referenceCode?: string | null;
  /** Optional gateway / bank label. */
  gateway?: string | null;
  /** Optional destination bank account number. */
  accountNumber?: string | null;
  /** Transaction timestamp when parseable. */
  occurredAt?: Date | null;
}

/** Input for generating a synthetic prepaid webhook in staging admin tooling or tests. */
export interface BillingSyntheticPrepaidWebhookInput {
  orderCode: string;
  amountMinor: number;
  /** Optional provider event id; defaults to a fresh random id. */
  eventId?: number;
  /** Optional transfer content override; defaults to `orderCode`. */
  content?: string;
}

/** A purchase in an app store's own checkout, read back from the store. */
export interface StorePurchase {
  /** The account id the app set when it launched the purchase; null when it set none. */
  accountId: string | null;
  /** The purchase this one replaces, such as the plan before a change. */
  linkedPurchaseToken: string | null;
  /** The store refunds a purchase left unacknowledged for a few days. */
  acknowledged: boolean;
  /** Its own-key plan, with a non-secret subscription id; null for any other product. */
  snapshot: BillingSubscriptionSnapshot | null;
}

/**
 * An app store's subscription billing: the store runs checkout in the app, which sends the
 * purchase token here. Sync is pull-based: a notification only names the purchase to re-read.
 */
export interface StoreBillingProvider {
  describe(): AdapterDescriptor<{ store: "google-play" }>;
  /** Null when the store does not know the token. */
  readPurchase(purchaseToken: string): Promise<StorePurchase | null>;
  /** Keeps the purchase; idempotent. */
  acknowledge(purchaseToken: string): Promise<void>;
  /** Stops renewal; access lasts to the end of the paid period. */
  cancel(purchaseToken: string): Promise<void>;
  /** The store's own page for managing the subscription. */
  manageUrl(): string;
  /**
   * Authenticates a pushed store notification. `null` means it is not authentic; `ignored`
   * means it names no subscription to re-read.
   */
  parseNotification(
    raw: string,
    headers: Headers,
  ): Promise<{ purchaseToken: string } | "ignored" | null>;
}
