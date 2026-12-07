import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  DEV_AUTH_COOKIE,
  createDevSessionToken,
  getDevCredentials,
  verifyDevCredentials,
  verifyDevSessionToken,
} from "@/lib/dev-auth";
import { isDevAuthEnabled } from "@/lib/dev-mode";
import { recordAuthLogin, recordHttpRequest } from "@/lib/metrics";

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export async function GET() {
  if (!isDevAuthEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const cookieStore = await cookies();
  const userId = verifyDevSessionToken(cookieStore.get(DEV_AUTH_COOKIE)?.value);
  const creds = getDevCredentials();
  recordHttpRequest("/api/dev-auth", 200);
  return NextResponse.json({
    authenticated: Boolean(userId),
    userId,
    email: userId ? creds.email : null,
  });
}

export async function POST(request: Request) {
  if (!isDevAuthEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const parsed = loginSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    recordHttpRequest("/api/dev-auth", 400);
    return NextResponse.json(
      { error: "Email and password are required" },
      { status: 400 },
    );
  }
  const matched = verifyDevCredentials(parsed.data.email, parsed.data.password);
  if (!matched) {
    recordHttpRequest("/api/dev-auth", 401);
    return NextResponse.json(
      { error: "Invalid dev credentials" },
      { status: 401 },
    );
  }

  const token = createDevSessionToken(matched.userId);
  const response = NextResponse.json({
    ok: true,
    userId: matched.userId,
    email: matched.email,
  });
  response.cookies.set(DEV_AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  recordAuthLogin();
  recordHttpRequest("/api/dev-auth", 200);
  return response;
}

export async function DELETE() {
  if (!isDevAuthEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const response = NextResponse.json({ ok: true });
  response.cookies.set(DEV_AUTH_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  recordHttpRequest("/api/dev-auth", 200);
  return response;
}
