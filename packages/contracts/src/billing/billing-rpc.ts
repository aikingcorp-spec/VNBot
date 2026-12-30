import { oc } from "@orpc/contract";
import * as z from "zod";
import { AnalyticsAppVersion, AnalyticsSurface } from "../account/analytics.js";
import { Id } from "../ids.js";
import {
  AccessGrantInputSchema,
  AccessGrantSchema,
  CreditCodeSummarySchema,
} from "./access-grants.js";
import {
  BillingClientSchema,
  BillingInvoiceSchema,
  BillingOrderSchema,
  BillingStatusSchema,
  ByokIntervalSchema,
  ByokPlanQuoteSchema,
  ByokTierSchema,
  HeldCreditAmountSchema,
  ModelCreditAmountSchema,
} from "./billing.js";
import {
  CommerceBenefitsSchema,
  DemoQuoteInputSchema,
  DemoQuoteSchema,
} from "./enterprise/commerce.js";
import { CompanyInvoiceRequestSchema } from "./enterprise/invoice-details.js";
import {
  PaymentWalletStatusSchema,
  SpendingLimitSchema,
  SpendingPaymentSchema,
  SpendingStatusSchema,
} from "./payments.js";
import {
  PlanLimitsInputSchema,
  PlanLimitsSchema,
  UsageBreakdownInputSchema,
  UsageBreakdownSchema,
  UsageRecordSchema,
  UsageSummarySchema,
} from "./usage.js";

// A malformed optional device signal should have the same effect as an absent one.
const TrialDeviceEvent = z.string().max(128).optional().catch(undefined);

export const billingRpc = {
  billing: {
    createDemoOrder: oc
      .input(DemoQuoteInputSchema.extend({ expectedTotalVnd: z.number().int().positive() }))
      .output(z.object({ code: z.string(), totalVnd: z.number().int().positive() })),
    demoQuote: oc.input(DemoQuoteInputSchema).output(DemoQuoteSchema),
    benefits: oc.output(CommerceBenefitsSchema),
    /** Claims an invite code first when one is sent, so the status already reflects it. */
    status: oc
      .input(z.object({ referralCode: z.string().min(1).max(64).optional() }).optional())
      .output(BillingStatusSchema),
    storageUsage: oc.output(
      z.object({
        computerBytes: z.number().nonnegative(),
        fileBytes: z.number().nonnegative(),
        usedBytes: z.number().nonnegative(),
        limitBytes: z.number().positive().nullable(),
        usedPercent: z.number().nonnegative().nullable().optional(),
      }),
    ),
    computerUsage: oc.output(
      z.object({
        computers: z.array(
          z.object({
            id: z.string(),
            scope: z.enum(["team", "dedicated"]),
            botName: z.string().nullable(),
            hours: z.number().nonnegative(),
          }),
        ),
        otherHours: z.number().nonnegative(),
      }),
    ),
    /** Re-reads the subscription from the provider, e.g. right after a mobile checkout. */
    refresh: oc.output(BillingStatusSchema),
    selectFunding: oc
      .input(
        z.object({
          funding: z.enum(["byok", "credits"]),
          client: BillingClientSchema,
          surface: AnalyticsSurface.optional(),
          appVersion: AnalyticsAppVersion.optional(),
          /** Billing period of the own-key plan's checkout; monthly when omitted. */
          interval: ByokIntervalSchema.optional(),
          /** The own-key plan's tier; Standard when omitted. */
          tier: ByokTierSchema.optional(),
        }),
      )
      /** `url` is the checkout to pay for the own-key plan before it has access. */
      .output(z.object({ ok: z.literal(true), url: z.string().url().optional() })),
    purchaseCredits: oc
      .input(
        z.object({
          amountCents: ModelCreditAmountSchema,
          monthly: z.boolean(),
          client: BillingClientSchema,
        }),
      )
      .output(z.object({ url: z.string().url() })),
    setMonthlyCredits: oc
      .input(
        z.object({
          amountCents: ModelCreditAmountSchema,
          expectedAmountCents: HeldCreditAmountSchema.optional(),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
    checkout: oc
      .input(
        z
          .object({
            client: BillingClientSchema,
            interval: ByokIntervalSchema.optional(),
            /** The own-key plan's tier; Standard when omitted. */
            tier: ByokTierSchema.optional(),
          })
          .optional(),
      )
      .output(z.object({ url: z.string().url() })),
    portal: oc
      .input(z.object({ client: BillingClientSchema }).optional())
      .output(z.object({ url: z.string().url() })),
    /** Owners only: the account id an app store purchase must carry, after checking none conflicts. */
    startStorePurchase: oc.output(z.object({ accountId: z.string() })),
    /** Owners only: records an app store purchase of the own-key plan made with that account id. */
    verifyStorePurchase: oc
      .input(z.object({ purchaseToken: z.string().min(1).max(4096) }))
      .output(BillingStatusSchema),
    /** Owners only: ends the running trial and bills the first period now. */
    endTrial: oc.output(BillingStatusSchema),
    /** Owners only: moves a monthly own-key plan to yearly, charging the difference now. */
    switchToYearly: oc
      .input(z.object({ quote: ByokPlanQuoteSchema.optional() }).optional())
      .output(BillingStatusSchema),
    /** Owners only: moves the own-key plan to another tier at the same interval, billing the difference now. */
    changeTier: oc
      .input(z.object({ tier: ByokTierSchema, quote: ByokPlanQuoteSchema.optional() }))
      .output(BillingStatusSchema),
    /** Owners only: keeps a trial that was set to cancel, on the chosen own-key plan, billed when the trial ends. */
    renewTrial: oc
      .input(
        z.object({
          tier: ByokTierSchema,
          interval: ByokIntervalSchema,
          quote: ByokPlanQuoteSchema.optional(),
        }),
      )
      .output(BillingStatusSchema),
    /** Records who invited this organization; ignored once it has subscribed. */
    claimReferral: oc.input(z.object({ code: z.string().min(1).max(64) })).output(
      z.object({
        ok: z.literal(true),
        /** Whether this organization's invite is now the one the code belongs to. */
        claimed: z.boolean().optional(),
      }),
    ),
    /** Owners and admins can create a prepaid bank-transfer order and returns payment instructions. */
    createOrder: oc
      .input(z.object({ tier: ByokTierSchema, interval: ByokIntervalSchema }))
      .output(BillingOrderSchema),
    /** Owners and admins buy computer credits on their own, beside the running plan. */
    createTopUpOrder: oc
      .input(z.object({ credits: z.number().int().positive() }))
      .output(BillingOrderSchema),
    /** Saves the VAT invoice details of this organization’s prepaid order until it is issued. */
    requestCompanyInvoice: oc
      .input(z.object({ orderId: Id, details: CompanyInvoiceRequestSchema }))
      .output(z.object({ ok: z.literal(true) })),
    /** Erases the invoice details kept to fill in the next order; open invoice requests keep theirs. */
    eraseInvoiceDetails: oc.output(z.object({ ok: z.literal(true) })),
    getOrder: oc.input(z.object({ orderId: Id })).output(BillingOrderSchema),
    /** Lists prepaid orders/invoices for the caller's organization, newest first. */
    listInvoices: oc.output(z.array(BillingInvoiceSchema)),
    /** What the free trial's phone step loads to recognize this device; null when it loads nothing. */
    trialDeviceCheck: oc.output(z.object({ script: z.string().nullable() })),
    /** Owners only: sends a one-time phone verification code to unlock the cardless trial. */
    requestTrialCode: oc
      .input(
        z.object({
          phone: z.string().min(1).max(32),
          /** From the device check's script. */
          deviceEvent: TrialDeviceEvent,
        }),
      )
      .output(
        z.object({
          ok: z.literal(true),
          expiresInSeconds: z.number().int().positive(),
          resendAfterSeconds: z.number().int().nonnegative(),
        }),
      ),
    /** Owners only: verifies the one-time phone code and grants the cardless free trial. */
    verifyTrialCode: oc
      .input(
        z.object({
          phone: z.string().min(1).max(32),
          code: z.string().min(4).max(16),
          deviceEvent: TrialDeviceEvent,
        }),
      )
      .output(BillingStatusSchema),
    /** Owners only: adds a credit code's credits to the organization, once per account. */
    redeemCreditCode: oc
      .input(z.object({ code: z.string().trim().min(1).max(64) }))
      .output(z.object({ creditCents: z.number().int().positive() })),
  },
  /** Admins only, on deployments that sell model credits. */
  accessGrants: {
    list: oc.output(z.array(AccessGrantSchema)),
    codes: oc.output(z.array(CreditCodeSummarySchema)),
    create: oc.input(AccessGrantInputSchema).output(AccessGrantSchema),
    revoke: oc.input(z.object({ id: Id })).output(AccessGrantSchema),
  },
  usage: {
    list: oc.output(z.array(UsageRecordSchema)),
    summary: oc.output(UsageSummarySchema),
    breakdown: oc.input(UsageBreakdownInputSchema).output(UsageBreakdownSchema),
    /** Eligible subscription sign-ins and their allowance status; pass `refresh` to re-check. */
    limits: oc.input(PlanLimitsInputSchema).output(z.array(PlanLimitsSchema)),
  },
  /** The account's spending limit for payments its bots make. */
  spendingLimit: {
    get: oc.output(SpendingStatusSchema),
    /** `null` removes the limit. */
    set: oc
      .input(z.object({ limit: SpendingLimitSchema.nullable() }).strict())
      .output(SpendingStatusSchema),
    /** The latest payments that count, newest first. */
    payments: oc.output(z.array(SpendingPaymentSchema)),
  },
  /** The signed-in user's wallet; absent when the deployment offers none. */
  paymentWallet: {
    status: oc.output(PaymentWalletStatusSchema),
    /** Starts a sign-in the user finishes with the provider; `status` then reports it. */
    connect: oc.output(PaymentWalletStatusSchema),
    disconnect: oc.output(PaymentWalletStatusSchema),
  },
};
