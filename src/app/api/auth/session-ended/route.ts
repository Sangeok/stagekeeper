import { signOut } from "@/server/auth/index";

export const runtime = "nodejs";

export async function GET(): Promise<Response> {
  await signOut({ redirectTo: "/" });
  return new Response(null, { status: 204 });
}
