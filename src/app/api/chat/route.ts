import { getAuthenticatedUserId } from "@/lib/authz";
import { db } from "@/lib/db";
import { chats } from "@/lib/db/schema";
import { ensureIndexed } from "@/lib/document-index";
import { recordHttpRequest } from "@/lib/metrics";
import { getS3Url } from "@/lib/s3";
import { checkSubscription } from "@/lib/subscriptions";
import { count, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

const createChatSchema = z.object({
  file_key: z.string().min(1),
  file_name: z.string().min(1),
});

export async function POST(req: Request) {
  const userId = await getAuthenticatedUserId();

  if (!userId) {
    recordHttpRequest("/api/chat", 401);
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const isPro = await checkSubscription(userId);

  if (!isPro) {
    const numChats = await db
      .select({
        count: count(),
      })
      .from(chats)
      .where(eq(chats.userId, userId))
      .execute();
    if (numChats[0].count >= 1) {
      return NextResponse.json(
        { error: "You need a Pro subscription to create more chats" },
        { status: 403 },
      );
    }
  }
  try {
    const parsed = createChatSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 },
      );
    }

    const { file_key, file_name } = parsed.data;
    if (!file_key.startsWith(`uploads/${userId}/`)) {
      return NextResponse.json({ error: "Invalid file key" }, { status: 400 });
    }

    const [chat] = await db
      .insert(chats)
      .values({
        fileKey: file_key,
        pdfName: file_name,
        pdfUrl: getS3Url(file_key),
        userId: userId,
      })
      .returning();

    await ensureIndexed(chat, "upload");

    recordHttpRequest("/api/chat", 200);
    return NextResponse.json({ chat_id: chat.id }, { status: 200 });
  } catch (e) {
    console.error(e);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 },
    );
  }
}
