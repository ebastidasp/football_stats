import Pagination from '@mui/material/Pagination'
import useMediaQuery from '@mui/material/useMediaQuery'
import { pageSizes, type PageSize } from '../../constants/pagination'
import { SearchableSelect } from './SearchableSelect'

const number = new Intl.NumberFormat()

export function TablePagination({ label, page, size, total, rowCount, onPageChange, onSizeChange, pageLimit, loading = false, disabled = false }: {
  label: string
  page: number
  size: PageSize
  total: number
  rowCount: number
  onPageChange: (page: number) => void
  onSizeChange: (size: PageSize) => void
  pageLimit?: number
  loading?: boolean
  disabled?: boolean
}) {
  const narrow = useMediaQuery('(max-width: 479px)')
  if (!total) return null
  const totalPages = Math.ceil(total / size)
  const pages = Math.min(totalPages, pageLimit ?? totalPages)
  const start = (page - 1) * size + 1
  return <div className="table-pagination" role="group" aria-label={label}>
    <div className="table-pagination-summary">
      <span role="status">{loading ? `Loading page ${number.format(page)}…` : rowCount
        ? `Showing ${number.format(start)}–${number.format(start + rowCount - 1)} of ${number.format(total)}`
        : `No rows on this page · ${number.format(total)} total`}</span>
      <SearchableSelect<PageSize> label="Rows per page" width={150} value={size} disabled={disabled} onChange={onSizeChange}
        options={pageSizes.map((value) => ({ value, label: String(value) }))} />
    </div>
    {pages > 1 && <Pagination aria-label={`${label} navigation`} disabled={disabled} size={narrow ? 'small' : 'medium'}
      count={pages} page={Math.min(page, pages)} onChange={(_, value) => onPageChange(value)}
      siblingCount={narrow ? 0 : 1} color="primary" shape="rounded" variant="outlined"
      getItemAriaLabel={(type, value) => type === 'page' && value !== null ? `Page ${number.format(value)}`
        : type === 'previous' ? 'Previous page' : type === 'next' ? 'Next page' : `${type} page`} />}
    {pages < totalPages && <small>Only pages starting within the first {number.format((pages - 1) * size + 1)} rows are available. Increase the page size or narrow the filters where available.</small>}
  </div>
}
