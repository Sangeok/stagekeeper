import type { ReactElement } from "react";

export function sectionId(title: string): string {
  return title.toLowerCase().replace(/^\d+\.\s*/, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export function DocsHeading({ children }: { children: string }): ReactElement {
  const id = sectionId(children);
  return (
    <h2 id={id} className="group scroll-mt-6">
      {children}
      <a href={`#${id}`} aria-label={`Link to the section ${children}`} className="ml-2 text-quiet no-underline! opacity-0 group-hover:opacity-100 focus-visible:opacity-100">
        #
      </a>
    </h2>
  );
}
