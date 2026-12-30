import type {
  BillingByokCatalog,
  BillingByokCheckoutRequest,
  BillingByokPlan,
  BillingCheckoutRequest,
  BillingCreditCheckoutRequest,
  BillingCreditPurchase,
  BillingInvoiceRefund,
  BillingPlanPayment,
  BillingPrepaidPaymentInstruction,
  BillingPrepaidPaymentRequest,
  BillingPrepaidTransfer,
  BillingPrice,
  BillingSubscriptionSnapshot,
  BillingSyntheticPrepaidWebhookInput,
} from "../../billing.js";
import type { AdapterDescriptor } from "../../types.js";

/**
 * Seat-based subscription and prepaid own-key billing. Product code owns access rules and
 * prepaid order ledgers; adapters own vendor APIs, payment instructions, and webhook parsing.
 */
export interface BillingProvider {
  /** A deployment-configured feed. Commit its opaque cursor only after every transfer settles. */
  readonly incomingTransfers?: {
    key: string;
    read(
      input: { cursor: string | null; since: Date; signal: AbortSignal },
      consume: (transfer: BillingPrepaidTransfer) => Promise<void>,
    ): Promise<string | null>;
  };
  /** Optional prepaid model usage capabilities; product code owns the balance ledger. */
  createCreditCheckout?(input: BillingCreditCheckoutRequest): Promise<{ id: string; url: string }>;
  listCreditPurchases?(customerId: string): Promise<BillingCreditPurchase[]>;
  /**
   * Paid own-key plan invoices created since `since`, the payments a referring partner earns on.
   * Credits never count.
   */
  listPlanPayments?(customerId: string, since: Date): Promise<BillingPlanPayment[]>;
  /**
   * Inspects or refunds the card payment for a customer-owned paid invoice, named by its number
   * or id; without one, the newest paid invoice. Refunds `amountMinor`, or the whole charge.
   */
  refundInvoice?(
    customerId: string,
    invoice: string | undefined,
    confirm: boolean,
    amountMinor?: number,
  ): Promise<BillingInvoiceRefund | null>;
  setMonthlyCredits?(customerId: string, amountCents: number): Promise<void>;
  /** Flat monthly own-key plan: access without credits. */
  createByokCheckout?(input: BillingByokCheckoutRequest): Promise<{ id: string; url: string }>;
  /** Ends the customer's running trial now and bills the first period; a no-op without one. */
  endTrial?(customerId: string): Promise<void>;
  /**
   * Moves the customer's own-key subscription `subscriptionId` from plan `from` to plan `to`,
   * billing the prorated difference now: a change of interval restarts the period today, crediting
   * its unused part. A failed payment leaves the plan unchanged. Returns false without charging
   * when that subscription is no longer an active or trialing `from` plan, is set to cancel, or
   * monthly credits have started. With `resume` it instead takes only a trial that is set to
   * cancel, and keeps it: the trial runs on and `to` is billed when it ends.
   */
  changeByokPlan?(
    customerId: string,
    subscriptionId: string,
    change: { from: BillingByokPlan; to: BillingByokPlan; resume?: boolean },
  ): Promise<boolean>;
  /** Ends every live own-key plan at its period end. */
  endByokPlans?(customerId: string): Promise<void>;
  /**
   * Credits the customer's account; future invoices draw it down before charging. Idempotent per
   * `referenceId`, so a retry after an unknown outcome never credits twice.
   */
  grantBalanceCredit?(customerId: string, amountCents: number, referenceId: string): Promise<void>;
  /** Optional provider-specific own-key catalog (currency and per-tier prices in minor units). */
  getByokCatalog?(): Promise<BillingByokCatalog>;
  /** The prefix inbound transfers are matched by; every prepaid order code must start with it. */
  readonly prepaidOrderCodePrefix?: string;
  /** Builds bank-transfer QR and account details for a prepaid order. */
  createPrepaidPayment?(
    input: BillingPrepaidPaymentRequest,
  ): Promise<BillingPrepaidPaymentInstruction>;
  /** Builds an authenticated synthetic webhook request for staging admin testing and unit tests. */
  buildSyntheticPrepaidWebhook?(input: BillingSyntheticPrepaidWebhookInput): {
    rawBody: string;
    headers: Headers;
  };
  describe(): AdapterDescriptor<{
    trials: boolean;
    portal: boolean;
    modelCredits?: boolean;
    prepaid?: boolean;
    currency?: string;
  }>;
  getPrice(): Promise<BillingPrice>;
  createCustomer(input: { email: string; organizationId: string }): Promise<{ customerId: string }>;
  createCheckout(input: BillingCheckoutRequest): Promise<{ id: string; url: string }>;
  /** Expires every open checkout session of the customer; resolves once none can be paid. */
  expireOpenCheckouts(customerId: string): Promise<void>;
  /** Expires checkout session `id` so it cannot be paid; a no-op once it is no longer open. */
  expireCheckout(id: string): Promise<void>;
  createPortal(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Current subscription for the customer, preferring one that grants access. */
  getCustomerSubscription(customerId: string): Promise<BillingSubscriptionSnapshot | null>;
  /** The earliest positive paid invoice, for providers whose snapshot may show a later charge. */
  firstPaymentAt?(subscriptionId: string): Promise<Date | null>;
  /** Sets seats on the customer's subscription; a no-op when none can still take updates. */
  updateSeats(customerId: string, seats: number, beforeWrite?: () => Promise<void>): Promise<void>;
  cancelCustomerSubscriptions(customerId: string): Promise<void>;
  /**
   * Verifies the signature or API key. `null` means the request is not authentic. An event about
   * a payment rather than a customer names the payment for `customerForPayment`; a prepaid bank
   * transfer returns `prepaidTransfer` so the service settles the matching order directly.
   */
  parseWebhook(
    rawBody: string,
    headers: Headers,
  ):
    | { customerId: string }
    | { paymentId: string }
    | { prepaidTransfer: BillingPrepaidTransfer }
    | "ignored"
    | null;
  /** The customer a payment named by `parseWebhook` belongs to, or null when it has none. */
  customerForPayment(paymentId: string): Promise<string | null>;
}
