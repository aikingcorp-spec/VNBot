import { useLingui } from "@lingui/react/macro";

export function PrepaidCloudTerms() {
  const { t, i18n } = useLingui();
  return i18n.locale === "vi"
    ? "VNBot Cloud chạy bot bằng AI bạn kết nối. Gói Cloud không kèm mô hình AI. Khi bạn tắt máy, bot không dùng được tệp, ứng dụng hoặc phiên đăng nhập chỉ có trên máy đó."
    : t`VNBot Cloud runs bots using the AI you connect. The plan does not include an AI model. When your computer is off, bots cannot use files, apps or signed-in sessions available only on that computer.`;
}
