import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export const env = createEnv({
  server: {
    NEXT_BASE_URL: z.string().url().optional(),
    DATABASE_URL: z.string().url(),
    NEXT_PUBLIC_S3_BUCKET_NAME: z.string().min(1),
    CLERK_SECRET_KEY: z.string().min(1).optional(),
    AWS_REGION: z.string().min(1),
    S3_BUCKET_REGION: z.string().optional(),
    AWS_ACCESS_KEY_ID: z.string().optional(),
    AWS_SECRET_ACCESS_KEY: z.string().optional(),
    AWS_SESSION_TOKEN: z.string().optional(),
    BEDROCK_EMBEDDING_MODEL_ID: z
      .string()
      .default("amazon.titan-embed-text-v1"),
    BEDROCK_CHAT_MODEL_ID: z.string().default("us.amazon.nova-lite-v1:0"),
    AWS_INGESTION_LAMBDA_NAME: z.string().optional(),
    PINECONE_API_KEY: z.string().min(1),
    PINECONE_INDEX_NAME: z.string().default("chat-pdf-aws"),
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
    APP_ENV: z.enum(["development", "test", "production"]).optional(),
    DB_DRIVER: z.enum(["neon", "pg"]).optional(),
    DEV_AUTH_ENABLED: z.string().optional(),
    DEV_AUTH_EMAIL: z.string().email().optional(),
    DEV_AUTH_PASSWORD: z.string().min(1).optional(),
    DEV_AUTH_USER_ID: z.string().min(1).optional(),
    LOCAL_STORAGE_DIR: z.string().optional(),
    LOCAL_AI_MODE: z.string().optional(),
    ENABLE_DEV_PROFILER: z.string().optional(),
  },
  runtimeEnv: process.env,
});
