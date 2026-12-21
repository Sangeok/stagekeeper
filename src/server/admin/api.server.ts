import "server-only";
import { prisma } from "@/server/db";
import { serveAdmin } from "./handler";
export function handleAdmin(request: Request): Promise<Response> {
  return serveAdmin(request, prisma);
}
