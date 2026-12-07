import { describe, expect, test } from "bun:test";
import {
  getLocalStorageDir,
  isDevAuthEnabled,
  isDevProfilerEnabled,
  isDevRuntimeAllowed,
  isLocalAiEnabled,
  isProductionEnvironment,
} from "./dev-mode";
import {
  createDevSessionToken,
  verifyDevCredentials,
  verifyDevSessionToken,
} from "./dev-auth";

describe("dev-mode production guards", () => {
  test("hard-disables all dev features when NODE_ENV=production and APP_ENV is unset", () => {
    const prodEnv = {
      NODE_ENV: "production",
      ENABLE_DEV_PROFILER: "1",
      DEV_AUTH_ENABLED: "1",
      LOCAL_AI_MODE: "1",
      LOCAL_STORAGE_DIR: "/tmp/storage",
    };

    expect(isProductionEnvironment(prodEnv)).toBe(true);
    expect(isDevRuntimeAllowed(prodEnv)).toBe(false);
    expect(isDevProfilerEnabled(prodEnv)).toBe(false);
    expect(isDevAuthEnabled(prodEnv)).toBe(false);
    expect(isLocalAiEnabled(prodEnv)).toBe(false);
    expect(getLocalStorageDir(prodEnv)).toBeNull();
  });

  test("hard-disables all dev features when APP_ENV=production or VERCEL_ENV=production", () => {
    for (const envMap of [
      {
        NODE_ENV: "development",
        APP_ENV: "production",
        ENABLE_DEV_PROFILER: "1",
        DEV_AUTH_ENABLED: "1",
        LOCAL_AI_MODE: "1",
        LOCAL_STORAGE_DIR: "/tmp/storage",
      },
      {
        NODE_ENV: "development",
        APP_ENV: "development",
        VERCEL_ENV: "production",
        ENABLE_DEV_PROFILER: "1",
        DEV_AUTH_ENABLED: "1",
      },
    ]) {
      expect(isProductionEnvironment(envMap)).toBe(true);
      expect(isDevProfilerEnabled(envMap)).toBe(false);
      expect(isDevAuthEnabled(envMap)).toBe(false);
    }
  });

  test("allows explicit dev flags in local preview (NODE_ENV=production + APP_ENV=development)", () => {
    const previewEnv = {
      NODE_ENV: "production",
      APP_ENV: "development",
      ENABLE_DEV_PROFILER: "1",
      DEV_AUTH_ENABLED: "1",
      LOCAL_AI_MODE: "1",
      LOCAL_STORAGE_DIR: ".local-preview/storage",
    };

    expect(isProductionEnvironment(previewEnv)).toBe(false);
    expect(isDevProfilerEnabled(previewEnv)).toBe(true);
    expect(isDevAuthEnabled(previewEnv)).toBe(true);
    expect(isLocalAiEnabled(previewEnv)).toBe(true);
    expect(getLocalStorageDir(previewEnv)).toBe(".local-preview/storage");
  });

  test("profiler remains disabled in development unless ENABLE_DEV_PROFILER=1", () => {
    expect(isDevProfilerEnabled({ NODE_ENV: "development" })).toBe(false);
    expect(
      isDevProfilerEnabled({
        NODE_ENV: "development",
        ENABLE_DEV_PROFILER: "true",
      }),
    ).toBe(false);
  });
});

describe("dev-auth tokens and credentials", () => {
  const devEnv = {
    NODE_ENV: "development",
    APP_ENV: "development",
    DEV_AUTH_ENABLED: "1",
    DEV_AUTH_EMAIL: "dev@chatpdf.local",
    DEV_AUTH_PASSWORD: "secret-dev-password",
    DEV_AUTH_USER_ID: "user_dev_test",
  };

  test("verifies valid credentials and rejects wrong password or prod mode", () => {
    expect(
      verifyDevCredentials("DEV@chatpdf.local", "secret-dev-password", devEnv)
        ?.userId,
    ).toBe("user_dev_test");
    expect(
      verifyDevCredentials("dev@chatpdf.local", "wrong", devEnv),
    ).toBeNull();
    expect(
      verifyDevCredentials("dev@chatpdf.local", "secret-dev-password", {
        ...devEnv,
        APP_ENV: "production",
      }),
    ).toBeNull();
  });

  test("signs and verifies session tokens and rejects tampering", () => {
    const token = createDevSessionToken("user_dev_test", devEnv);
    expect(verifyDevSessionToken(token, devEnv)).toBe("user_dev_test");
    expect(verifyDevSessionToken(`${token}x`, devEnv)).toBeNull();
    expect(
      verifyDevSessionToken(token, { ...devEnv, APP_ENV: "production" }),
    ).toBeNull();
  });
});
