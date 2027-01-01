import { NextResponse } from "next/server";
import { countUsers } from "@/app/lib/authStore";
import { authSecret } from "@/app/lib/authCrypto";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const users = await countUsers();
    return NextResponse.json({
      ok: true,
      needsSetup: users === 0,
      sessionConfigured: Boolean(authSecret()),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Auth status failed";
    return NextResponse.json({ ok: false, error: message, code: "AUTH_STATUS_FAILED" }, { status: 500 });
  }
}
