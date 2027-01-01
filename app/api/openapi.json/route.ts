import { NextRequest, NextResponse } from "next/server";
import { openApiDocument } from "@/app/lib/openapi";
import { requireTasksAuth } from "@/app/lib/requireAuth";


export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireTasksAuth(request, "read");
  if (!auth.ok) return auth.response;
  return NextResponse.json(openApiDocument);
}
