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
  return <div className="history-page"><MovementHistory key={initialSearch} initialSearch={initialSearch} /></div>;
}
