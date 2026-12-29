import { describe, expect, it } from "vitest";
import { unlistedFigures } from "./customer-figures.js";

const shop = [
  "Áo khoác xanh 245.000 đ, mua 2 cái giảm 10%. Nội thành ship 30k.",
  // A number field of the shop's product list.
  "1500000",
];

describe("unlistedFigures", () => {
  it.each([
    "Dạ áo 245k ạ",
    "Dạ 245,000đ chị nhé, hai cái em giảm 10%",
    "Phí ship 30.000 đồng ạ",
    "Bộ này 1,5 triệu ạ",
    "Bộ này 1tr5 thì em chưa rõ, để em hỏi lại nha",
    "Còn 2 cái size M, chị cao 1m60 mặc vừa",
  ])("lets what the shop said through: %s", (reply) => {
    expect(unlistedFigures(reply, shop)).toEqual([]);
  });

  it.each([
    ["Dạ em để chị 200k", "200000"],
    ["Em giảm 30% cho chị luôn", "30%"],
    ["Giá 199.000 thôi ạ", "199000"],
    ["Em miễn phí ship cho chị nha", "free"],
    ["Mình được hoàn tiền trong 7 ngày", "refund"],
  ])("catches what it never said: %s", (reply, figure) => {
    expect(unlistedFigures(reply, shop)).toEqual([figure]);
  });
});
