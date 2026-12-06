export default function LoadMore({ list, label }) {
  if (!list.hasMore) return null
  return <button type="button" disabled={list.isFetching} onClick={list.loadMore} className="mt-4 min-h-12 w-full rounded-2xl bg-white px-5 text-sm font-bold text-brand-900 ring-1 ring-brand-200 disabled:opacity-60 sm:w-auto">{list.isFetching ? 'Cargando…' : label}</button>
}
