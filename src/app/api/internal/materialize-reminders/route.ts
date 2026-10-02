import { NextResponse } from "next/server";

import { db } from "@/server/db";
import { materializeDueRules } from "@/server/services/recurrent-rules";

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new NextResponse("unauthorized", { status: 401 });
  }

  const created = await materializeDueRules(db, new Date());
  return NextResponse.json({ created });
}
