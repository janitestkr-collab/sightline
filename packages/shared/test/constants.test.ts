import { describe, expect, it } from "vitest";
import {
  ACCOUNT_LIMITS,
  BYOK_HEADER_NAME,
  BYOK_KEY_REGEX,
  CREDIT_VALUE_USD,
  DEMO_BUDGET_POLICY,
  LANGUAGE_TAG_REGEX,
  OFFICIAL_CREDIT_RATES_PER_MIN,
  SIGN_SPEAK_API_BASE,
  SIGN_SPEAK_AVATARS,
  SIGN_SPEAK_BETA_HEADERS,
  SIGN_SPEAK_MODELS,
  SUPPORTED_TRANSLATION_LANGUAGES,
} from "../src/constants.js";

describe("Sign-Speak & Sightline constants", () => {
  it("defines official Sign-Speak API base, models, avatars, and beta headers", () => {
    expect(SIGN_SPEAK_API_BASE).toBe("https://api.sign-speak.com/v1");
    expect(SIGN_SPEAK_MODELS.SLR_GLIMPSE).toBe("iris.5.glimpse");
    expect(SIGN_SPEAK_MODELS.SLR_GLANCE).toBe("iris.5.glance");
    expect(SIGN_SPEAK_MODELS.SLR_VIEW).toBe("iris.5.view");
    expect(SIGN_SPEAK_MODELS.SLR_GAZE).toBe("iris.5.gaze");
    expect(SIGN_SPEAK_MODELS.SLG_DEFAULT).toBe("slg.3.md");
    expect(SIGN_SPEAK_MODELS.ASR_DEFAULT).toBe("asr.1");
    expect(SIGN_SPEAK_AVATARS).toEqual(["v2-subject-1", "v2-subject-2", "v2-subject-3"]);
    expect(SIGN_SPEAK_BETA_HEADERS.SLR_CONTINUOUS).toBe("slr-continuous");
    expect(SIGN_SPEAK_BETA_HEADERS.SIGN_ACTIVITY_DETECTION).toBe("sign-activity-detection");
    expect(SUPPORTED_TRANSLATION_LANGUAGES).toEqual(["en", "es", "ko", "fr", "zh"]);
  });

  it("matches official Sign-Speak credit rates verbatim", () => {
    expect(CREDIT_VALUE_USD).toBe(0.25);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.batch["iris.5.glimpse"]).toBe(0.2);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.batch["iris.5.glance"]).toBe(0.5);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.batch["iris.5.view"]).toBe(0.8);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.batch["iris.5.gaze"]).toBe(1.2);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.realtime["iris.5.glimpse"]).toBe(0.3);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.realtime["iris.5.glance"]).toBe(1.0);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.realtime["iris.5.view"]).toBe(1.6);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slr.realtime["iris.5.gaze"]).toBe(2.4);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slg.batch).toBe(1.6);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slg.realtime).toBe(2.4);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.asr).toBe(0.04);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.tts).toBe(0.12);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.slrContinuous).toBe(0);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.signActivityDetection).toBe(0.02);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.textTranslation).toBe(0);
    expect(OFFICIAL_CREDIT_RATES_PER_MIN.feedback).toBe(0);
  });

  it("locks 400-credit, 36,000s rolling cap, 2-session ceiling, and $80 judging reserve", () => {
    expect(ACCOUNT_LIMITS.HACKATHON_GRANT_USD).toBe(100);
    expect(ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS).toBe(400);
    expect(ACCOUNT_LIMITS.ROLLING_30D_INPUT_SECONDS_CAP).toBe(36_000);
    expect(ACCOUNT_LIMITS.MAX_REALTIME_SESSIONS).toBe(2);

    expect(DEMO_BUDGET_POLICY.DEV_MAX_CREDITS).toBe(80);
    expect(DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS).toBe(320);
    expect(
      DEMO_BUDGET_POLICY.DEV_MAX_CREDITS + DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS,
    ).toBe(ACCOUNT_LIMITS.HACKATHON_GRANT_CREDITS);
    expect(DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP).toBe(64);
    expect(DEMO_BUDGET_POLICY.JUDGING_DAILY_CREDITS_CAP * 5).toBe(
      DEMO_BUDGET_POLICY.JUDGING_RESERVE_CREDITS,
    );
    expect(DEMO_BUDGET_POLICY.IP_DAILY_CREDITS_CAP).toBe(10);
    expect(DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_GLOBAL).toBe(2);
    expect(DEMO_BUDGET_POLICY.MAX_LIVE_SESSIONS_PER_IP).toBe(1);
    expect(DEMO_BUDGET_POLICY.SESSION_MAX_DURATION_SEC).toBe(120);
    expect(DEMO_BUDGET_POLICY.SESSION_IDLE_TIMEOUT_SEC).toBe(60);
    expect(DEMO_BUDGET_POLICY.SERVER_KILL_ALARM_DELAY_SEC).toBe(125);
    expect(DEMO_BUDGET_POLICY.SLG_SOLID_BACKDROP_HEX).toBe("#11151e");
    expect(DEMO_BUDGET_POLICY.SLG_THEATER_BACKDROP_HEX).toBe("#000000");
  });

  it("validates BYOK keys and language tags accurately", () => {
    expect(BYOK_HEADER_NAME).toBe("X-User-Sign-Speak-Key");
    expect(BYOK_KEY_REGEX.test("s8k_sk_live12345678")).toBe(true);
    expect(BYOK_KEY_REGEX.test("s8k_pk_pub_key_9999")).toBe(true);
    expect(BYOK_KEY_REGEX.test("s8k_admin_12345678")).toBe(false);
    expect(BYOK_KEY_REGEX.test("s8k_cs_12345678")).toBe(false);
    expect(BYOK_KEY_REGEX.test("s8k_sk_short")).toBe(false);
    expect(BYOK_KEY_REGEX.test("bearer s8k_sk_12345678")).toBe(false);

    expect(LANGUAGE_TAG_REGEX.test("en")).toBe(true);
    expect(LANGUAGE_TAG_REGEX.test("es-MX")).toBe(true);
    expect(LANGUAGE_TAG_REGEX.test("ko")).toBe(true);
    expect(LANGUAGE_TAG_REGEX.test("a")).toBe(false);
    expect(LANGUAGE_TAG_REGEX.test("english-too-long")).toBe(false);
  });
});
