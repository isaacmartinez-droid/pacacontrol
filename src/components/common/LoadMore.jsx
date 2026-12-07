export default function LoadMore({ list, label }) {
  if (!list.hasMore) return null
  return <button type="button" disabled={list.isFetching} onClick={list.loadMore} className="summary-card mt-4 min-h-12 w-full rounded-2xl bg-cs-surface px-5 text-sm font-bold text-cs-ink ring-1 ring-cs-line hover:ring-cs-line-strong disabled:opacity-60 sm:w-auto">{list.isFetching ? 'Cargando…' : label}</button>
}
