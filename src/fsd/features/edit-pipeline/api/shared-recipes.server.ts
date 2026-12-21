"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireProjectWrite } from "@/server/auth/guard";
import { prisma } from "@/server/db";
import { importSharedRecipe, previewSharedRecipe, previewSharedRecipeUpgrade, revokeSharedRecipeBinding, upgradeSharedRecipe } from "@/server/pipeline/api";
import { PROJECT_LAYOUT_REVALIDATE_PATH } from "@/fsd/shared/routes/project";

const choiceSchema = z.object({ ref: z.object({ id: z.string().regex(/^[a-z][a-z0-9-]*$/), revision: z.int().positive() }), mode: z.enum(["copy", "include"]) });
const upgradeSchema = z.object({ pipelineId: z.uuid(), revision: z.int().positive() });
const invalid = { ok: false as const, reason: "Check the shared recipe selection and try again." };

export async function previewSharedRecipeAction(slug: string, input: z.infer<typeof choiceSchema>) {
  const access = await requireProjectWrite(slug);
  if (!access.ok) return { ok: false as const, reason: access.reason };
  const choice = choiceSchema.safeParse(input);
  return choice.success ? previewSharedRecipe(prisma, access, choice.data) : invalid;
}
export async function importSharedRecipeAction(slug: string, input: z.infer<typeof choiceSchema>, key: string, name: string) {
  const access = await requireProjectWrite(slug);
  if (!access.ok) return { ok: false as const, reason: access.reason };
  const choice = choiceSchema.safeParse(input);
  if (!choice.success || !z.string().regex(/^[a-f0-9]{64}$/).safeParse(key).success) return invalid;
  const result = await importSharedRecipe(prisma, access, choice.data, key, name);
  if (result.ok) revalidatePath(PROJECT_LAYOUT_REVALIDATE_PATH, "layout");
  return result;
}
export async function previewSharedRecipeUpgradeAction(slug: string, input: z.infer<typeof upgradeSchema>) {
  const access = await requireProjectWrite(slug);
  if (!access.ok) return { ok: false as const, reason: access.reason };
  const selection = upgradeSchema.safeParse(input);
  return selection.success ? previewSharedRecipeUpgrade(prisma, access, selection.data) : invalid;
}
export async function upgradeSharedRecipeAction(slug: string, input: z.infer<typeof upgradeSchema>, key: string) {
  const access = await requireProjectWrite(slug);
  if (!access.ok) return { ok: false as const, reason: access.reason };
  const selection = upgradeSchema.safeParse(input);
  if (!selection.success || !z.string().regex(/^[a-f0-9]{64}$/).safeParse(key).success) return invalid;
  const result = await upgradeSharedRecipe(prisma, access, selection.data, key);
  if (result.ok) revalidatePath(PROJECT_LAYOUT_REVALIDATE_PATH, "layout");
  return result;
}
export async function revokeSharedRecipeBindingAction(slug: string, pipelineId: string) {
  const access = await requireProjectWrite(slug);
  if (!access.ok) return { ok: false as const, reason: access.reason };
  if (!z.uuid().safeParse(pipelineId).success) return invalid;
  const result = await revokeSharedRecipeBinding(prisma, access, pipelineId);
  if (result.ok) revalidatePath(PROJECT_LAYOUT_REVALIDATE_PATH, "layout");
  return result;
}
