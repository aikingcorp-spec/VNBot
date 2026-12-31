// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { oc } from "@orpc/contract";
import * as z from "zod";
import { hasNoNulByte, IsoDate } from "../../ids.js";

export const CloudOperationsGrantRoleSchema = z.enum(["accounting", "viewer"]);
export const CloudOperationsRoleSchema = z.enum([
  "admin",
  ...CloudOperationsGrantRoleSchema.options,
]);
export type CloudOperationsRole = z.infer<typeof CloudOperationsRoleSchema>;
export type CloudOperationsGrantRole = z.infer<typeof CloudOperationsGrantRoleSchema>;

export const CloudOperationsActionSchema = z.enum([
  "roleAdded",
  "roleChanged",
  "roleRemoved",
  "invoiceIssued",
  "passkeyEnrolled",
  "passkeyFailed",
  "operationsClosed",
]);

const text = z.string().max(254).refine(hasNoNulByte);
const credential = z.object({
  id: z.string().min(1).max(2048),
  rawId: z.string().min(1).max(2048),
  type: z.literal("public-key"),
  clientExtensionResults: z.object({}),
});
const proof = z.object({ challengeId: z.string().uuid() });
const challenge = z.object({ challengeId: z.string().uuid(), options: z.string() });
const codeResult = z.object({ code: z.string().nullable() });

const page = z.object({ after: text.optional() });
const email = z.string().trim().max(254).email();
const timestamp = IsoDate.nullable();
const buyer = z.object({
  buyerName: z.string().nullable(),
  companyName: z.string().nullable(),
  taxId: z.string().nullable(),
  address: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
});

function results<Row extends z.ZodType>(row: Row) {
  return z.object({ rows: z.array(row), next: z.string().nullable() });
}

export const cloudOperationsRpc = {
  cloudOperations: {
    passkeyStatus: oc.output(
      z.object({
        hasDevice: z.boolean(),
        expiresAt: IsoDate.nullable(),
      }),
    ),
    /** A person used the page. Nothing else keeps a confirmation from ending when idle. */
    keepOpen: oc.output(z.object({ expiresAt: IsoDate })),
    beginEnrollment: oc
      .input(z.object({ code: z.string().trim().max(256).optional() }))
      .output(challenge),
    finishEnrollment: oc
      .input(
        proof.extend({
          credential: credential.extend({
            response: z.object({
              clientDataJSON: z.string().max(16_384),
              attestationObject: z.string().max(65_536),
            }),
          }),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
    beginConfirmation: oc.output(challenge),
    finishConfirmation: oc
      .input(
        proof.extend({
          credential: credential.extend({
            response: z.object({
              clientDataJSON: z.string().max(16_384),
              authenticatorData: z.string().max(16_384),
              signature: z.string().max(16_384),
              userHandle: z.string().max(256).optional(),
            }),
          }),
        }),
      )
      .output(z.object({ ok: z.literal(true) })),
    renewEnrollment: oc.input(z.object({ email })).output(codeResult),
    summary: oc.output(
      z.object({
        newTrials: z.number(),
        /** Absent when the deployment sets no daily limit, so nothing counts them. */
        phoneCodes: z.object({ used: z.number(), limit: z.number() }).nullable(),
        runningComputers: z.number(),
        machineCostMicros: z.number(),
        waitingInvoices: z.number(),
      }),
    ),
    /** Counts only: known channels and "Khác", never raw free-text answers. */
    signupSources: oc.output(
      z.object({
        channels: z.array(
          z.object({ label: z.string(), last30Days: z.number(), allTime: z.number() }),
        ),
        referringDomains: z.array(
          z.object({ label: z.string(), last30Days: z.number(), allTime: z.number() }),
        ),
        utmSources: z.array(
          z.object({ label: z.string(), last30Days: z.number(), allTime: z.number() }),
        ),
      }),
    ),
    customers: oc.input(page.extend({ search: text.optional() })).output(
      results(
        z.object({
          id: z.string(),
          email: z.string(),
          name: z.string(),
          phone: z.string().nullable(),
          plan: z.string().nullable(),
          status: z.string().nullable(),
          endsAt: timestamp,
          planCredits: z.number().nullable(),
          giftCredits: z.number().nullable(),
          boughtCredits: z.number().nullable(),
          invitedFriends: z.number(),
          computer: z.object({ state: z.string(), size: z.string() }).nullable(),
          lastActivityAt: timestamp,
        }),
      ),
    ),
    orders: oc.input(page.extend({ waiting: z.boolean().optional() })).output(
      results(
        z.object({
          code: z.string(),
          status: z.enum(["pending", "underpaid", "paid", "refunded", "expired"]),
          amountMinor: z.number(),
          currency: z.string(),
          vatRatePercent: z.number().nullable(),
          paidAt: timestamp,
          issuedAt: timestamp,
          erasedAt: timestamp,
          hasBuyer: z.boolean(),
        }),
      ),
    ),
    buyer: oc.input(z.object({ code: text })).output(
      z.object({
        buyer: buyer.nullable(),
        erasedAt: timestamp,
      }),
    ),
    issueInvoice: oc.input(z.object({ code: text })).output(z.object({ ok: z.literal(true) })),
    computers: oc.input(page).output(
      results(
        z.object({
          id: z.string(),
          name: z.string().nullable(),
          email: z.string().nullable(),
          size: z.string(),
          runningSince: timestamp,
          creditsUsed: z.number().nullable(),
        }),
      ),
    ),
    grants: oc.input(page).output(
      results(
        z.object({
          email: z.string(),
          role: CloudOperationsGrantRoleSchema,
        }),
      ),
    ),
    setGrant: oc
      .input(z.object({ email, role: CloudOperationsGrantRoleSchema.nullable() }))
      .output(codeResult),
    audit: oc.input(page).output(
      results(
        z.object({
          id: z.string(),
          action: CloudOperationsActionSchema,
          actorEmail: z.string(),
          target: z.string(),
          role: CloudOperationsGrantRoleSchema.nullable(),
          createdAt: IsoDate,
        }),
      ),
    ),
  },
};
