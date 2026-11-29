import ResponsivePagination from 'react-responsive-pagination'
import { combine, dropEllipsis, dropFirstAndLast } from 'react-responsive-pagination/narrowBehaviour'
import { pageSizes, type PageSize } from '../../constants/pagination'
import { SearchableSelect } from './SearchableSelect'

const narrowBehaviour = combine(dropEllipsis, dropFirstAndLast)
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
  if (!total) return null
  const totalPages = Math.ceil(total / size)
  const pages = Math.min(totalPages, pageLimit ?? totalPages)
  const start = (page - 1) * size + 1
  return <div className="table-pagination" role="group" aria-label={label}>
    <div className="table-pagination-summary">
      <span role="status">{loading ? `Loading page ${number.format(page)}…` : rowCount
        ? `Showing ${number.format(start)}–${number.format(start + rowCount - 1)} of ${number.format(total)}`
        : `No rows on this page · ${number.format(total)} total`}</span>
      <SearchableSelect<PageSize> label="Rows per page" value={size} disabled={disabled} onChange={onSizeChange}
        options={pageSizes.map((value) => ({ value, label: String(value) }))} />
    </div>
    {pages > 1 && <nav aria-label={`${label} navigation`} inert={disabled}>
      <ResponsivePagination current={Math.min(page, pages)} total={pages} onPageChange={onPageChange}
        containerClassName="table-page-list" narrowBehaviour={narrowBehaviour} renderNav="button"
        previousLabel="‹" nextLabel="›" ariaPreviousLabel="Previous page" ariaNextLabel="Next page"
        ariaPageLabel={(value) => `Page ${number.format(value)}`} />
    </nav>}
    {pages < totalPages && <small>Only pages starting within the first {number.format((pages - 1) * size + 1)} rows are available. Increase the page size or narrow the filters where available.</small>}
  </div>
}
