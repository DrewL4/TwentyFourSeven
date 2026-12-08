import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

/** GET /api/admin/setup-status: whether this is a brand-new install (no users yet). Nothing else. */
export async function GET() {
  try {
    const needsSetup = (await prisma.user.count()) === 0;
    return NextResponse.json({ needsSetup });
  } catch (error) {
    console.error("Setup status check failed:", error instanceof Error ? error.message : "error");
    return NextResponse.json({ error: "Failed to check setup status" }, { status: 500 });
  }
}
