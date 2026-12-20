import { ClientError, MAX_ORGANIZATION_ALLOWED_DOMAINS } from "@rakazo/core";
export class InvalidOrganizationDomainError extends ClientError {
  constructor(tooMany = false) {
    super(
      "BAD_REQUEST",
      tooMany
        ? `Add at most ${MAX_ORGANIZATION_ALLOWED_DOMAINS} allowed domains`
        : "Enter a domain such as example.com",
      "INVALID_ALLOWED_DOMAIN",
    );
    this.name = "InvalidOrganizationDomainError";
  }
}

/**
 * An address outside the organization's allowed domains. Whoever was invited never learns which
 * domains those are; only the people who manage the organization see the list.
 */
export class OrganizationDomainNotAllowedError extends ClientError {
  constructor(audience: "invitee" | "manager") {
    super(
      "FORBIDDEN",
      audience === "invitee"
        ? "Your email domain is not allowed to join this organization"
        : "Only email addresses on this organization's allowed domains can be invited",
      "EMAIL_DOMAIN_NOT_ALLOWED",
    );
    this.name = "OrganizationDomainNotAllowedError";
  }
}

export class GuestsDisabledError extends ClientError {
  constructor() {
    super("FORBIDDEN", "Only organization members can join this Space");
    this.name = "GuestsDisabledError";
  }
}
