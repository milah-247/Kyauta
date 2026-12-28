import { after } from "next/server";
import { loadActivity, refreshStatuses } from "../../../lib/live";

export const dynamic = "force-dynamic";

/** The live feed and totals, polled by the home page. */
export async function GET(): Promise<Response> {
  try {
    after(refreshStatuses);
    return Response.json(loadActivity(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("GET /api/activity failed:", error);
    return Response.json({ error: "Something went wrong on the server." }, { status: 500 });
  }
}
