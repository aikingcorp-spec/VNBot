import type { ReceivingAccount } from "@rakazo/contracts";
import { SHOP_BANKS } from "@rakazo/contracts";
import { toQR } from "toqr";

type Order = { id: string; total: number };
const field = (tag: string, value: string) => tag + String(value.length).padStart(2, "0") + value;

/** NAPAS domestic account transfer. Only ASCII goes into the byte-length fields. */
export function vietQR(account: ReceivingAccount, order: Order) {
  const beneficiary = field("00", SHOP_BANKS[account.bank]) + field("01", account.number);
  const routing = field("00", "A000000727") + field("01", beneficiary) + field("02", "QRIBFTTA");
  const payload =
    "000201010212" +
    field("38", routing) +
    "5303704" +
    field("54", String(order.total)) +
    "5802VN" +
    field("62", field("08", order.id)) +
    "6304";
  let crc = 0xffff;
  for (const char of payload) {
    crc ^= char.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return payload + crc.toString(16).padStart(4, "0").toUpperCase();
}

export function transferText(account: ReceivingAccount, order: Order) {
  return [
    `Ngân hàng: ${account.bank}`,
    `Số tài khoản: ${account.number}`,
    `Chủ tài khoản: ${account.holder}`,
    `Số tiền: ${order.total.toLocaleString("vi-VN")} đ`,
    `Nội dung: ${order.id}`,
  ].join("\n");
}

export async function transferPng(account: ReceivingAccount, order: Order) {
  const { default: sharp } = await import("sharp");
  const modules = toQR(vietQR(account, order));
  const width = Math.sqrt(modules.length);
  const pixels = Buffer.from(Array.from(modules, (bit) => (bit ? 0 : 255)));
  const data = await sharp(pixels, { raw: { width, height: width, channels: 1 } })
    .resize(width * 8, width * 8, { kernel: "nearest" })
    .extend({ top: 32, bottom: 32, left: 32, right: 32, background: "white" })
    .png()
    .toBuffer();
  return { name: `${order.id}.png`, mimeType: "image/png", data };
}
