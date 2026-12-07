import { getAuthenticatedUserId, getOwnedChatByFileKey } from "@/lib/authz";
import { envClient } from "@/lib/env/client";
import { deleteLocalObject, isLocalStorageEnabled } from "@/lib/local-storage";
import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { NextResponse } from "next/server";
import { S3 } from "@/lib/s3/S3Client";

export async function DELETE(request: Request) {
  try {
    const userId = await getAuthenticatedUserId();
    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const fileKey = body.key;

    if (!fileKey) {
      return NextResponse.json(
        { error: "Missing or invalid object key" },
        { status: 400 },
      );
    }
    const chat = await getOwnedChatByFileKey(fileKey, userId);
    if (!chat) {
      return NextResponse.json({ error: "File not found" }, { status: 404 });
    }

    if (isLocalStorageEnabled()) {
      await deleteLocalObject(fileKey);
      return NextResponse.json(
        { message: "File deleted successfully" },
        { status: 200 },
      );
    }

    const command = new DeleteObjectCommand({
      Bucket: envClient.NEXT_PUBLIC_S3_BUCKET_NAME,
      Key: fileKey,
    });

    await S3.send(command);
    return NextResponse.json(
      { message: "File deleted successfully" },
      { status: 200 },
    );
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "Missing or invalid object key" },
      { status: 500 },
    );
  }
}
