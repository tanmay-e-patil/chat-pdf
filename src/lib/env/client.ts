import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const envClient = createEnv({
  clientPrefix: "NEXT_PUBLIC",
  client: {
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().min(1),
    NEXT_PUBLIC_CLERK_SIGN_IN_URL: z.string().min(1),
    NEXT_PUBLIC_CLERK_SIGN_UP_URL: z.string().min(1),
    NEXT_PUBLIC_CLERK_AFTER_SIGN_IN_URL: z.string().min(1),
    NEXT_PUBLIC_CLERK_AFTER_SIGN_UP_URL: z.string().min(1),
    NEXT_PUBLIC_S3_BUCKET_NAME: z.string().min(1),
    NEXT_PUBLIC_OPENPANEL_CLIENT_ID: z.string().min(1).optional(),
    NEXT_PUBLIC_OPENPANEL_API_URL: z.string().url().optional(),
    NEXT_PUBLIC_OPENPANEL_SCRIPT_URL: z.string().url().optional(),
    NEXT_PUBLIC_DEV_AUTH_ENABLED: z.string().optional(),
  },
  runtimeEnv: process.env,
});
