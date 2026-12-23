import assert from "node:assert/strict";
import { it } from "node:test";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { loadModule } from "./fixtures/load-module";

type Item = { status: string; discardedAt: Date | null; owner: string; disconnectedAt: Date | null };
type Count = { where: { status: { in: string[] }; discardedAt?: null; project: { ownerUserId: string; disconnectedAt: null } } };

async function warningCount(items: Item[]): Promise<unknown> {
  const count = async ({ where }: Count) => items.filter(item => where.status.in.includes(item.status)
    && (where.discardedAt === undefined || item.discardedAt === where.discardedAt)
    && item.owner === where.project.ownerUserId && item.disconnectedAt === where.project.disconnectedAt).length;
  const AccountSettingsPage = () => null;
  const { default: Page } = loadModule<{ default: () => Promise<ReactElement<{ children: ReactNode }>> }>("src/app/(app)/settings/account/page.tsx", {
    "@/fsd/features/delete-account/index.server": { deleteAccount: async () => undefined },
    "@/fsd/entities/account-plan": { planLabel: (plan: string) => plan },
    "@/fsd/pages/account-settings": { AccountSettingsPage },
    "@/fsd/widgets/app-header": { AppHeader: () => null },
    "@/fsd/widgets/app-header/index.server": { loadHeaderUser: async () => ({ login: "octo-owner", plan: "free" }) },
    "@/server/auth/guard": { requireAccount: async () => ({ userId: "owner", restricted: false }) },
    "@/server/auth/index": { signOut: async () => undefined },
    "@/server/billing/api.server": { billingView: async () => ({ kind: "available" }) },
    "@/server/db": { prisma: { boardItem: { count } } },
  });
  const page = Children.toArray((await Page()).props.children).find(child => isValidElement(child) && child.type === AccountSettingsPage);
  assert.ok(isValidElement<{ inProgress: number }>(page));
  return page.props.inProgress;
}

it("the deletion warning counts open work and leaves out discarded items and disconnected projects", async () => {
  const open = { status: "in_review", discardedAt: null, owner: "owner", disconnectedAt: null };
  const at = new Date("2026-12-01T00:00:00Z");
  assert.equal(await warningCount([open, { ...open, status: "planning" }, { ...open, discardedAt: at }, { ...open, status: "done" }, { ...open, disconnectedAt: at }]), 2);
  assert.equal(await warningCount([{ ...open, discardedAt: at }]), 0);
});
