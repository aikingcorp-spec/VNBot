import { expect, it } from "vitest";
import { emailAddressListIssue, parseOptionalEmailAddressList } from "./outgoing-draft.js";

it("identifies an invalid email within a field without rejecting valid comma-separated addresses", () => {
  expect(emailAddressListIssue("one@example.test, bad@", true)).toEqual({
    kind: "address",
    address: "bad@",
  });
  for (const value of ["one@example.test, ", "one@example.test; two@example.test"]) {
    expect(emailAddressListIssue(value, true)).toEqual({ kind: "separator" });
    expect(parseOptionalEmailAddressList(value)).toBeUndefined();
  }
  expect(emailAddressListIssue("one@example.test, two@example.test", true)).toBeUndefined();
  expect(emailAddressListIssue("", true)).toBeUndefined();
  expect(emailAddressListIssue("")).toEqual({ kind: "required" });
});
