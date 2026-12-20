import { AdminEditGamePage } from "@/components/studio-pages";

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <AdminEditGamePage params={{ id }} />;
}
