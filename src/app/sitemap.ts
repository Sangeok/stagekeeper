import type { MetadataRoute } from "next";

import { DOCS_PAGES } from "@/fsd/pages/docs";
import { SITE_PATHS } from "@/fsd/shared/routes/site";
import { siteUrl } from "@/server/public-url";

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return ["/", ...Object.values(SITE_PATHS), ...DOCS_PAGES.map((page) => page.path)].map((pathname) => ({
    url: new URL(pathname, base).href,
  }));
}
