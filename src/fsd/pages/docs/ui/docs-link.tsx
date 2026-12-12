import Link from "next/link";
import type { ComponentProps, ReactElement } from "react";

export function DocsLink(props: ComponentProps<typeof Link>): ReactElement {
  return <Link className="font-medium after:ml-1 after:content-['→']" {...props} />;
}
