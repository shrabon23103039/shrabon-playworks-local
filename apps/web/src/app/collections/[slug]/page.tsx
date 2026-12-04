import { CollectionBrowser } from "@/components/collection-browser";

export default async function CollectionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <CollectionBrowser slug={slug} />;
}
