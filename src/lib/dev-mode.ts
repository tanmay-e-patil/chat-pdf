export type EnvMap = Readonly<Record<string, string | undefined>>;

/**
 * Production guard for dev-only capabilities (profiler, dev auth, local storage, local AI).
 * Returns true in any production environment, including Next.js production builds where
 * NODE_ENV="production" unless APP_ENV is explicitly set to "development" or "test".
 */
export function isProductionEnvironment(envMap: EnvMap = process.env): boolean {
  const appEnv = envMap.APP_ENV?.toLowerCase();
  const vercelEnv = envMap.VERCEL_ENV?.toLowerCase();
  const nodeEnv = envMap.NODE_ENV?.toLowerCase();

  if (appEnv === "production" || vercelEnv === "production") {
    return true;
  }
  if (
    nodeEnv === "production" &&
    appEnv !== "development" &&
    appEnv !== "test"
  ) {
    return true;
  }
  return false;
}

export function isDevRuntimeAllowed(envMap: EnvMap = process.env): boolean {
  return !isProductionEnvironment(envMap);
}

export function isDevProfilerEnabled(envMap: EnvMap = process.env): boolean {
  return isDevRuntimeAllowed(envMap) && envMap.ENABLE_DEV_PROFILER === "1";
}

export function isDevAuthEnabled(envMap: EnvMap = process.env): boolean {
  return isDevRuntimeAllowed(envMap) && envMap.DEV_AUTH_ENABLED === "1";
}

export function isLocalAiEnabled(envMap: EnvMap = process.env): boolean {
  return isDevRuntimeAllowed(envMap) && envMap.LOCAL_AI_MODE === "1";
}

export function getLocalStorageDir(
  envMap: EnvMap = process.env,
): string | null {
  if (!isDevRuntimeAllowed(envMap)) {
    return null;
  }
  const dir = envMap.LOCAL_STORAGE_DIR?.trim();
  return dir ? dir : null;
}
