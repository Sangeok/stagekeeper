import { handleAdmin } from "@/server/admin/api.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const POST = handleAdmin;
export const GET = handleAdmin;
