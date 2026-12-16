import UploadWorkspace from "@/components/UploadWorkspace";

export default async function UploadPage({ searchParams }: {
  searchParams: Promise<{ paper?: string | string[] }>;
}) {
  const { paper } = await searchParams;
  const id = typeof paper === "string" && paper ? paper : null;
  return <UploadWorkspace key={id ?? "new"} initialPaperId={id} />;
}
