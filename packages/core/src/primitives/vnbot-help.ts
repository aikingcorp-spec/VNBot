type HelpTarget = "https://vnbot.run/help/" | `https://vnbot.run/help/${string}/#${string}`;

export const VNBOT_HELP = {
  index: "https://vnbot.run/help/",
  firstAccount: "https://vnbot.run/help/tai-khoan-may-chu/#lay-lien-ket",
  serverAdmin: "https://vnbot.run/help/tai-khoan-may-chu/#cap-quyen-quan-tri",
  passwordResetEmail: "https://vnbot.run/help/tai-khoan-may-chu/#gui-email",
  selfHost: "https://vnbot.run/help/nang-cap/#tu-van-hanh",
  moveFromCloud: "https://vnbot.run/help/nang-cap/#chuyen-tu-cloud",
  serverUpgrade: "https://vnbot.run/help/nang-cap/#may-chu",
  serverMessaging: "https://vnbot.run/help/chat-may-chu/#telegram-va-slack",
  mcpRedirect: "https://vnbot.run/help/oauth-mcp/#loi-dia-chi-chuyen-huong",
  mcpOAuthClient: "https://vnbot.run/help/oauth-mcp/#tao-oauth-client",
  pluginImport: "https://vnbot.run/help/plugin-va-ky-nang/#nhap-plugin",
  skillsCreate: "https://vnbot.run/help/plugin-va-ky-nang/#tao-ky-nang",
  skillsImport: "https://vnbot.run/help/plugin-va-ky-nang/#nhap-ky-nang",
  pluginSubmit: "https://vnbot.run/help/gui-plugin/#gui-xet-duyet",
  pluginReview: "https://vnbot.run/help/gui-plugin/#xet-duyet",
  meetingProvider: "https://vnbot.run/help/cuoc-hop/#noi-nha-cung-cap",
  meetingSpace: "https://vnbot.run/help/cuoc-hop/#bat-cho-space",
  meetingCalendar: "https://vnbot.run/help/cuoc-hop/#noi-lich",
  whatsNew: "https://vnbot.run/help/co-gi-moi/#v0-7-0",
  dockerComputer: "https://vnbot.run/help/may-tinh-docker/#cai-docker",
} as const satisfies Readonly<Record<string, HelpTarget>>;
