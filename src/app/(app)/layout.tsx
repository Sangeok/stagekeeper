import { requireAccount } from "@/server/auth/guard";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  await requireAccount();
  return <div className="flex min-h-full flex-1 flex-col">{children}</div>;
}
