import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetch-all-rows";
import { authenticateRequest, verifyOrgAccess, apiError, serverError } from "@/lib/api-auth";

// GET /api/inbox/unread?org_id=xxx
// Returns count of conversations where the last message is from 'user' (needs attention)
export async function GET(req: NextRequest) {
    try {
        const result = await authenticateRequest("inbox-unread:GET");
        if ("error" in result) return result.error;
        const { auth } = result;

        const orgId = req.nextUrl.searchParams.get("org_id");
        if (!orgId) return apiError("org_id required", 400, "MISSING_PARAM");

        const orgCheck = verifyOrgAccess(auth, orgId);
        if (orgCheck) return orgCheck;

        const sb = getSupabaseAdmin();

        // Mensajes de todos los leads de la org, del más nuevo al más viejo.
        // Filtro por JOIN (no `.in("lead_id", ids)`, que revienta la URL con
        // muchos leads) y paginado (PostgREST corta en 1000 filas).
        let messages: { lead_id: string; role: string }[];
        try {
            messages = await fetchAllRows((from, to) =>
                sb
                    .from("lead_messages")
                    .select("lead_id, role, created_at, leads!inner(organization_id)", {
                        count: "exact",
                    })
                    .eq("leads.organization_id", orgId)
                    .order("created_at", { ascending: false })
                    .order("id", { ascending: false })
                    .range(from, to)
            );
        } catch (err) {
            console.error("[API:inbox-unread:GET]", err);
            return NextResponse.json({ count: 0 });
        }

        let pendingCount = 0;

        // Group by lead_id and get the latest message role
        const latestByLead = new Map<string, string>();
        for (const msg of messages) {
            if (!latestByLead.has(msg.lead_id)) {
                latestByLead.set(msg.lead_id, msg.role);
            }
        }

        // Count leads where latest message is from 'user' (customer waiting for response)
        for (const [, role] of latestByLead) {
            if (role === "user") {
                pendingCount++;
            }
        }

        return NextResponse.json({ count: pendingCount });
    } catch (err) {
        return serverError(err, "inbox-unread:GET");
    }
}
