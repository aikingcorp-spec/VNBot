import { ByokIntervalSchema, ByokTierSchema } from "@rakazo/contracts";

// Public VNBot links use plan=starter/team, while in-app links name the BYOK tier in plans.
function prepaidPlan(params: URLSearchParams) {
  const plan = params.get("plans") === "" ? params.get("plan") : null;
  return plan === "team" || plan === "starter" ? plan : null;
}

export function readPlanSelection(params: URLSearchParams) {
  const plan = prepaidPlan(params);
  const prepaidTier = plan === "starter" ? "standard" : plan === "team" ? "pro" : undefined;
  return {
    initialTier: prepaidTier ?? ByokTierSchema.safeParse(params.get("plans")).data,
    initialInterval: params.has("plans")
      ? ByokIntervalSchema.safeParse(params.get("interval")).data
      : undefined,
  };
}

export function carryPlanSelection(source: URLSearchParams, destination: URLSearchParams) {
  if (!source.has("plans")) return;
  const { initialTier, initialInterval } = readPlanSelection(source);
  const plan = prepaidPlan(source);
  if (plan) {
    destination.set("plans", "");
    destination.set("plan", plan);
  } else destination.set("plans", initialTier ?? "");
  if (initialInterval) destination.set("interval", initialInterval);
}

export function linkedPlanSearch(search: string): string {
  const params = new URLSearchParams();
  carryPlanSelection(new URLSearchParams(search), params);
  if (params.has("plan")) return `?${params.toString().replace(/^plans=/, "plans")}`;
  return params.get("plans") ? `?${params}` : "";
}
