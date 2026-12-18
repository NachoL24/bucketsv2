import { MovementHistory } from "@/features/movements/history";

export default async function HistoryPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) value.forEach((item) => search.append(key, item));
    else if (value !== undefined) search.set(key, value);
  }
  const initialSearch = search.toString();
  return <main className="space-y-4 px-4 py-5 pb-24 md:px-8"><MovementHistory key={initialSearch} initialSearch={initialSearch} /></main>;
}
