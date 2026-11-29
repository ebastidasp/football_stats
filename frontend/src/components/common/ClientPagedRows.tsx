import { useState, type ReactNode } from 'react'
import { defaultPageSize, type PageSize } from '../../constants/pagination'
import { TablePagination } from './TablePagination'

export function ClientPagedRows<T>({ label, rows, resetKey, children }: {
  label: string; rows: T[]; resetKey?: string | number; children: (rows: T[]) => ReactNode
}) {
  const [page, setPage] = useState(1)
  const [size, setSize] = useState<PageSize>(defaultPageSize)
  const [scope, setScope] = useState(resetKey)
  const current = scope !== resetKey ? 1 : Math.min(page, Math.max(1, Math.ceil(rows.length / size)))
  if (scope !== resetKey) setScope(resetKey)
  if (current !== page) setPage(current)
  const start = (current - 1) * size
  const slice = rows.slice(start, start + size)
  return <>
    <TablePagination label={label} page={current} size={size} total={rows.length} rowCount={slice.length}
      onPageChange={setPage} onSizeChange={(value) => { setSize(value); setPage(1) }} />
    {children(slice)}
  </>
}
