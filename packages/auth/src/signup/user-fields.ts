export const GUIDED_ONBOARDING_FIELD = {
  type: "boolean",
  required: false,
  input: false,
  returned: false,
} as const;

const attributionField = {
  type: "string",
  required: false,
  input: false,
  returned: false,
} as const;

export const SIGNUP_ATTRIBUTION_FIELDS = {
  signupSurface: attributionField,
  signupUtmSource: attributionField,
  signupUtmMedium: attributionField,
  signupUtmCampaign: attributionField,
  signupUtmContent: attributionField,
  signupUtmTerm: attributionField,
  signupReferringDomain: attributionField,
  signupPartnerClickId: attributionField,
} as const;
