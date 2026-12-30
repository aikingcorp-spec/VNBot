import { expect, it } from "vitest";
import { transferPng, vietQR } from "./vietqr.js";

it("encodes a NAPAS account, whole VND and reference including CRC-16/CCITT-FALSE", async () => {
  const sample = { bank: "Vietcombank", number: "0000000000", holder: "SHOP MAU" } as const;
  const order = { id: "DHDEMO", total: 12345 };
  // Independently checked with binascii.crc_hqx(payload, 0xffff).
  expect(vietQR(sample, order)).toBe(
    "00020101021238540010A00000072701240006970436011000000000000208QRIBFTTA53037045405123455802VN62100806DHDEMO63046412",
  );
  expect((await transferPng(sample, order)).data.subarray(1, 4).toString()).toBe("PNG");
});
