import type { MetadataRoute } from "next";
import { marketingUrls } from "@/lib/marketing-metadata";

export default function sitemap(): MetadataRoute.Sitemap {
    return marketingUrls.map((url) => ({ url }));
}
