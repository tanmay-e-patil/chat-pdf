import { NextResponse } from "next/server";
import { getAuthenticatedUserId, getOwnedChatByFileKey } from "@/lib/authz";
import {
  isLocalStorageEnabled,
  parseByteRange,
  readLocalObject,
  writeLocalObject,
} from "@/lib/local-storage";
import { recordHttpRequest, recordLocalStorageRead } from "@/lib/metrics";

const MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024;

function keyFromParams(segments: string[]): string {
  return segments.map((s) => decodeURIComponent(s)).join("/");
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string[] }> },
) {
  if (!isLocalStorageEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const userId = await getAuthenticatedUserId();
  if (!userId) {
    recordHttpRequest("/api/local-storage", 401);
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const fileKey = keyFromParams((await params).key);
  const owned =
    fileKey.startsWith(`uploads/${userId}/`) ||
    Boolean(await getOwnedChatByFileKey(fileKey, userId));
  if (!owned) {
    recordHttpRequest("/api/local-storage", 404);
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  let data: Buffer | null;
  try {
    data = await readLocalObject(fileKey);
  } catch {
    recordHttpRequest("/api/local-storage", 400);
    return NextResponse.json({ error: "Invalid file key" }, { status: 400 });
  }
  if (!data) {
    recordHttpRequest("/api/local-storage", 404);
    return NextResponse.json({ error: "File not found" }, { status: 404 });
  }

  const total = data.byteLength;
  const range = parseByteRange(request.headers.get("range"), total);
  if (range === "invalid") {
    recordHttpRequest("/api/local-storage", 416);
    return new NextResponse(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${total}`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (range) {
    const slice = data.subarray(range.start, range.end + 1);
    recordLocalStorageRead(206);
    recordHttpRequest("/api/local-storage", 206);
    return new NextResponse(new Uint8Array(slice), {
      status: 206,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Length": String(slice.byteLength),
        "Content-Range": `bytes ${range.start}-${range.end}/${total}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=60",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  recordLocalStorageRead(200);
  recordHttpRequest("/api/local-storage", 200);
  return new NextResponse(new Uint8Array(data), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(total),
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ key: string[] }> },
) {
  if (!isLocalStorageEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const userId = await getAuthenticatedUserId();
  if (!userId) {
    recordHttpRequest("/api/local-storage", 401);
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const fileKey = keyFromParams((await params).key);
  if (!fileKey.startsWith(`uploads/${userId}/`)) {
    recordHttpRequest("/api/local-storage", 403);
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/pdf")) {
    recordHttpRequest("/api/local-storage", 400);
    return NextResponse.json(
      { error: "Only application/pdf uploads are supported" },
      { status: 400 },
    );
  }

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_SIZE_BYTES) {
    recordHttpRequest("/api/local-storage", 400);
    return NextResponse.json(
      { error: "File size must be between 1 byte and 10MB" },
      { status: 400 },
    );
  }

  try {
    await writeLocalObject(fileKey, bytes);
  } catch {
    recordHttpRequest("/api/local-storage", 400);
    return NextResponse.json({ error: "Invalid file key" }, { status: 400 });
  }

  recordHttpRequest("/api/local-storage", 200);
  return NextResponse.json({ ok: true, key: fileKey }, { status: 200 });
}
