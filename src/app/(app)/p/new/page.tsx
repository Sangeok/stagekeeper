import { connectionSummary } from "@/fsd/entities/account-plan";
import { NewProjectAtCap, NewProjectForm } from "@/fsd/features/create-project";
import { createProject, loadRepositoryPickerState } from "@/fsd/features/create-project/index.server";
import { AppHeader } from "@/fsd/widgets/app-header";
import { loadHeaderUser } from "@/fsd/widgets/app-header/index.server";
import { requireUser } from "@/server/auth/guard";
import { loadProjectAvailability } from "@/server/projects/api.server";

export default async function Page() {
  const { userId } = await requireUser();
  const user = await loadHeaderUser(userId);
  const summary = connectionSummary(await loadProjectAvailability(userId));
  return (
    <>
      <AppHeader login={user.login} plan={user.plan} />
      <main className="mx-auto flex w-full max-w-app flex-col gap-8 px-5 pt-9 pb-14">
        <h1 className="text-heading">New project</h1>
        {summary.full
          ? <NewProjectAtCap summary={summary} />
          : <NewProjectForm key={userId} action={createProject} defaultOwner={user.login} {...await loadRepositoryPickerState(userId, user.login)} />}
      </main>
    </>
  );
}
