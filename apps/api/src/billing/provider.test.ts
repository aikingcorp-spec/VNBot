import { expect, it } from "vitest";
import { loadEnv } from "../env.js";
import { billingProviders } from "./provider.js";

const env = loadEnv({
  NODE_ENV: "test",
  DATABASE_URL: "postgres://localhost/test",
  STORE_BILLING_CONFIG: JSON.stringify({
    client_email: "store@example.test",
    private_key: "fixture",
    packageName: "test.example",
    pushAudience: "https://example.test/push",
  }),
});

it("allows a configured store alongside ordinary web billing", () => {
  const { store } = billingProviders(env);
  expect(store?.describe().capabilities.store).toBe("google-play");
});

it("selects prepaid billing without opening a second store checkout", () => {
  const { billingProvider, store } = billingProviders({
    ...env,
    sepayApiKey: "fixture",
    sepayBankCode: "TEST",
    sepayAccountNumber: "00000000",
    sepayAccountHolder: "TEST",
    stripeSecretKey: "fixture",
    stripeWebhookSecret: "fixture",
  });
  expect(billingProvider?.describe().capabilities.prepaid).toBe(true);
  expect(store).toBeUndefined();
});
