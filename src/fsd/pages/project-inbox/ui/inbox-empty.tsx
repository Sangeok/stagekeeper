import { projectPath } from "@/fsd/shared/routes/project";
import { ButtonLink } from "@/fsd/shared/ui/button";

export function InboxEmpty({ slug }: { slug: string }) {
  return (
    <section className="flex flex-col items-start gap-3">
      <p>Nothing to decide.</p>
      <ButtonLink variant="quiet" href={projectPath(slug)}>
        Open board
      </ButtonLink>
    </section>
  );
}
