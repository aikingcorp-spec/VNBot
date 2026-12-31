import {
  GooglePlayBillingProvider,
  googlePlayBillingConfigFromEnv,
} from "./google-play/google-play-billing.js";
import {
  SepayBillingProvider,
  sepayBillingConfigFromEnv,
} from "./sepay/enterprise/sepay-billing.js";
import { StripeBillingProvider, stripeBillingConfigFromEnv } from "./stripe/stripe-billing.js";

export function configuredBillingProviders(
  env: Parameters<typeof stripeBillingConfigFromEnv>[0] &
    Parameters<typeof googlePlayBillingConfigFromEnv>[0] &
    Parameters<typeof sepayBillingConfigFromEnv>[0],
) {
  const store = googlePlayBillingConfigFromEnv(env);
  const prepaid = sepayBillingConfigFromEnv(env);
  const web = prepaid ? undefined : stripeBillingConfigFromEnv(env);
  return {
    store: store && new GooglePlayBillingProvider(store),
    web: prepaid ? new SepayBillingProvider(prepaid) : web && new StripeBillingProvider(web),
  };
}
