import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  const siteOrigin = process.env.NEXT_PUBLIC_SITE_ORIGIN ?? "https://shrabon-playworks-web.otp-bridge.workers.dev";
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/"],
    },
    sitemap: `${siteOrigin}/sitemap.xml`,
  };
}
