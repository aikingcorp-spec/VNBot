import { describe, expect, it } from "vitest";
import {
  normalizeSignupSourceChannel,
  resolveSignupWalkthroughStep,
  SIGNUP_SOURCE_CHANNELS,
  SIGNUP_SURVEY_TEAM_SIZE_CHOICES,
  signupSurveyAnalyticsText,
  signupSurveyAnswers,
  signupSurveyPersonProperties,
  signupSurveySourceValue,
  signupWalkthrough,
  validateFirstDayUrl,
} from "./signup-survey.js";

describe("signup survey answers", () => {
  it("sends an empty survey when everything is blank", () => {
    expect(signupSurveyAnswers({ reason: "  ", source: "" })).toEqual({});
  });

  it("trims answers and keeps team size for work", () => {
    expect(
      signupSurveyAnswers({
        reason: "  Triage support email ",
        use: "work",
        teamSize: "11-50",
        source: " A friend ",
      }),
    ).toEqual({
      reason: "Triage support email",
      use: "work",
      teamSize: "11-50",
      source: "A friend",
    });
  });

  it("keeps team size for both", () => {
    expect(signupSurveyAnswers({ reason: "", use: "both", teamSize: "2-10", source: "" })).toEqual({
      use: "both",
      teamSize: "2-10",
    });
  });

  it("drops a team size picked before switching to personal", () => {
    expect(
      signupSurveyAnswers({ reason: "", use: "personal", teamSize: "2-10", source: "" }),
    ).toEqual({ use: "personal" });
  });

  it("labels team sizes with en dashes and 200+", () => {
    expect(SIGNUP_SURVEY_TEAM_SIZE_CHOICES.map((choice) => choice.label)).toEqual([
      "1",
      "2–10",
      "11–50",
      "51–200",
      "200+",
    ]);
  });

  it("maps an orphaned team-size step back to use when work/both is not selected", () => {
    expect(resolveSignupWalkthroughStep("team-size", undefined)).toBe("use");
    expect(resolveSignupWalkthroughStep("team-size", "personal")).toBe("use");
    expect(resolveSignupWalkthroughStep("team-size", "work")).toBe("team-size");
    expect(signupWalkthrough("team-size", "personal").nextStep).toBe("source");
    expect(signupWalkthrough("source", "personal").prevStep).toBe("use");
    expect(signupWalkthrough("source", "work").prevStep).toBe("team-size");
  });

  it("resolves preset and custom other source answers", () => {
    expect(signupSurveySourceValue(undefined, "Podcast")).toBe("");
    expect(signupSurveySourceValue("youtube", "Podcast")).toBe("youtube");
    expect(signupSurveySourceValue("other", "  A podcast  ")).toBe("A podcast");
    expect(signupSurveySourceValue("other", "   ")).toBe("other");
  });
});

describe("signup source channel grouping", () => {
  it("groups known channels case-insensitively and collapses free text into Khác", () => {
    expect(SIGNUP_SOURCE_CHANNELS).toContain("Bạn bè giới thiệu");
    expect(normalizeSignupSourceChannel("facebook")).toBe("Facebook");
    expect(normalizeSignupSourceChannel("  ZALO ")).toBe("Zalo");
    expect(normalizeSignupSourceChannel("TikTok")).toBe("TikTok");
    expect(normalizeSignupSourceChannel("YOUTUBE")).toBe("YouTube");
    expect(normalizeSignupSourceChannel("google")).toBe("Google");
    expect(normalizeSignupSourceChannel("bạn bè giới thiệu")).toBe("Bạn bè giới thiệu");
    expect(normalizeSignupSourceChannel("Nghe từ hội thảo quận 1")).toBe("Khác");
    expect(normalizeSignupSourceChannel("   ")).toBeNull();
    expect(normalizeSignupSourceChannel(null)).toBeNull();
  });
});

describe("validateFirstDayUrl", () => {
  it("accepts public http and https links", () => {
    expect(validateFirstDayUrl("https://shop.example.com/menu")).toEqual({
      ok: true,
      url: "https://shop.example.com/menu",
    });
    expect(validateFirstDayUrl(" http://example.org ")).toEqual({
      ok: true,
      url: "http://example.org/",
    });
  });

  it("rejects non-http(s) protocols, credentials, and invalid URLs", () => {
    expect(validateFirstDayUrl("javascript:alert(1)")).toEqual({ ok: false, code: "protocol" });
    expect(validateFirstDayUrl("file:///etc/passwd")).toEqual({ ok: false, code: "protocol" });
    expect(validateFirstDayUrl("ftp://example.com")).toEqual({ ok: false, code: "protocol" });
    expect(validateFirstDayUrl("not a url")).toEqual({ ok: false, code: "invalid" });
    expect(validateFirstDayUrl("https://user:pass@example.com")).toEqual({
      ok: false,
      code: "invalid",
    });
  });

  it("rejects loopback, private, link-local, metadata, and internal addresses", () => {
    for (const url of [
      "http://localhost:3000",
      "http://app.localhost",
      "http://127.0.0.1",
      "http://10.0.0.1",
      "http://172.16.0.5",
      "http://192.168.1.10",
      "http://169.254.169.254/latest/meta-data",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://metadata.google.internal",
      "http://printer.local",
      "http://service.internal",
      "http://intranet",
      "http://0.0.0.0",
    ]) {
      expect(validateFirstDayUrl(url), url).toEqual({ ok: false, code: "private" });
    }
  });

  it("keeps businessUrl and businessNote out of analytics helpers", () => {
    expect(signupSurveyAnalyticsText({ reason: "help", source: "Facebook" })).toEqual({
      reason: "help",
      surveySource: "Facebook",
    });
    expect(signupSurveyPersonProperties({ reason: "help", source: "Facebook" })).toEqual({
      signupSurveyReason: "help",
      signupSurveySource: "Facebook",
    });
  });
});
