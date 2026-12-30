// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { describe, expect, it } from "vitest";
import { unlistedContacts, unlistedFigures } from "./customer-figures.js";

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
    "Dạ shop không có khuyến mãi ạ",
    "Áo hai trăm bốn mươi lăm nghìn ạ",
    "Shop không miễn phí giao hàng ạ",
    "Còn 2 cái size M, chị cao 1m60 mặc vừa",
    "Bộ này một triệu năm trăm nghìn ạ",
    "Bộ này một triệu rưỡi ạ",
    "Dạ bên em không hỗ trợ miễn phí ship ạ",
    "Mua 2 cái em giảm giá 10% ạ",
    "Chị lấy 38 ạ, size 38 còn 2 đôi",
    "Chai này dung tích 1.500ml ạ",
    "Hotline 18001000 ạ",
    "1. 245.000đ cho áo khoác xanh ạ",
    "Size 38 245k còn hàng ạ",
    "Tấm này đúng vibe hip-hop Y2K anh dặn luôn",
    "Áo 245 000 đ, tổng 1.500.000,00 đ ạ",
  ])("lets what the shop said through: %s", (reply) => {
    expect(unlistedFigures(reply, shop)).toEqual([]);
  });

  it.each([
    ["Dạ em để chị 200k", "200000"],
    ["Em giảm 30% cho chị luôn", "30%"],
    ["Không sao em giảm giá cho chị", "discount"],
    ["Dạ hai trăm nghìn thôi ạ", "200000"],
    ["Để chị hai trăm nha", "200000"],
    ["Để chị 200 nha", "200000"],
    ["Giá 250000 nha", "250000"],
    ["Cả bộ 1250000 ạ", "1250000"],
    ["Em giảm mười lăm phần trăm", "15%"],
    ["Mua 2 tặng 1 nha chị", "2+1"],
    ["Giá 199.000 thôi ạ", "199000"],
    ["Em miễn phí ship cho chị nha", "free"],
    ["Mình được hoàn tiền trong 7 ngày", "refund"],
    ["Dạ áo ba trăm rưỡi ạ", "350000"],
    ["Mẫu này một triệu hai nha chị", "1200000"],
    ["Đơn này 1 triệu 50 nghìn ạ", "1050000"],
    ["Đơn này 1 triệu 50.000 ạ", "1050000"],
    ["Mua 2 áo khoác tặng 1 khăn nha chị", "2+1"],
    ["Em tặng ngay chị móc khóa ạ", "gift"],
    ["Cả bộ 199500 ạ", "199500"],
    ["Dạ giá 150 cho chị nhé", "150000"],
    ["Em giảm nửa giá cho chị ạ", "50%"],
  ])("catches what it never said: %s", (reply, figure) => {
    expect(unlistedFigures(reply, shop)).toEqual([figure]);
  });

  it("reads the price after a size or a model number, not both as one", () => {
    expect(unlistedFigures("Dạ mẫu 1 giá 150k ạ", ["Mẫu 1 150.000đ"])).toEqual([]);
    expect(unlistedFigures("Dạ 1.200đ ạ", ["Mẫu 1 200.000đ"])).toEqual(["1200"]);
  });

  it("does not take a chain of refusals for an offer", () => {
    const refusal = ["Shop không bao giờ giảm giá hay miễn phí ship"];
    expect(unlistedFigures("Em miễn phí ship ạ", refusal)).toEqual(["free"]);
  });

  it("does not take a shop's refusal for an offer", () => {
    expect(unlistedFigures("Em giảm giá cho chị", ["Bên mình không bao giờ giảm giá."])).toEqual([
      "discount",
    ]);
  });
});

describe("unlistedContacts", () => {
  const known = ["Gọi 0901 234 567, xem https://www.shop-mau.vn/ao"];

  it.each([
    "Dạ 0901.234.567 hoặc shop-mau.vn/ao ạ",
    "Túi 10.000.000đ, giao trước 31.12.2026",
    "Còn size 38 39 40 41 42 ạ",
    "Dạ áo 245k.Em gửi ảnh menu.png nha",
  ])("lets through: %s", (reply) => {
    expect(unlistedContacts(reply, known)).toEqual([]);
  });

  it.each([
    ["Chuyển khoản STK 1903 4567 8901 23 giúp em", "19034567890123"],
    ["Gọi hotline 091.234.5678 nha", "0912345678"],
    ["Vào https://thanh-toan.example/pay nha", "thanh-toan.example/pay"],
    ["Vào shop-gia.com nha", "shop-gia.com"],
  ])("catches where money could go: %s", (reply, contact) => {
    expect(unlistedContacts(reply, known)).toEqual([contact]);
  });
});
