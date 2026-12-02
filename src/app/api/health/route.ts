import { NextResponse } from "next/server";

/** Public liveness — proves the Next.js app serves. No internals. */
export async function GET() {
  return NextResponse.json({ status: "ok" });
}
