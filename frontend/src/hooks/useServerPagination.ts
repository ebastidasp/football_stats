import { hashKey, type QueryKey } from '@tanstack/react-query'
import { useState } from 'react'
import { defaultPageSize, maxPageOffset, type PageSize } from '../constants/pagination'

// Only keep metadata between pages of the same session, filters and page size.
// Callers must not render rows from the placeholder page.
export function keepPageMetadata(key: QueryKey) {
  const scope = hashKey(key.slice(0, -1))
  return <T>(previous: T | undefined, query: { queryKey: QueryKey } | undefined) =>
    query && hashKey(query.queryKey.slice(0, -1)) === scope ? previous : undefined
}

export function useServerPagination() {
  const [page, setPage] = useState(1)
  const [size, setSize] = useState<PageSize>(defaultPageSize)
  const pageLimit = Math.floor(maxPageOffset / size) + 1
  return {
    page, size, pageLimit, offset: (page - 1) * size,
    onPageChange: (value: number) => setPage(Math.min(Math.max(1, value), pageLimit)),
    onSizeChange: (value: PageSize) => { setSize(value); setPage(1) },
    reset: () => setPage(1),
    clamp: (total: number | undefined) => {
      if (total !== undefined && page > Math.max(1, Math.ceil(total / size))) {
        setPage(Math.max(1, Math.ceil(total / size)))
      }
    },
  }
}
