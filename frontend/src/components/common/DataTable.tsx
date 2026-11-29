import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell, { type TableCellProps } from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TableRow, { type TableRowProps } from '@mui/material/TableRow'
import type { Key, ReactNode } from 'react'

export type Column<Row> = {
  key: string
  heading: ReactNode
  cell: (row: Row) => ReactNode
  align?: TableCellProps['align']
  sortDirection?: TableCellProps['sortDirection']
}

export function DataTable<Row>({ columns, rows, rowKey, label, minWidth, emptyText = 'No data', rowProps }: {
  columns: Column<Row>[]
  rows: Row[]
  rowKey: (row: Row) => Key
  label: string
  minWidth: number
  emptyText?: ReactNode
  rowProps?: (row: Row) => TableRowProps
}) {
  return <TableContainer role="region" aria-label={label} tabIndex={0}
    sx={{ '&:focus-visible': { outline: '2px solid var(--accent)', outlineOffset: 2 } }}>
    <Table size="small" sx={{ minWidth }}>
      <TableHead sx={{ bgcolor: 'background.default', '& th': { fontWeight: 700 } }}>
        <TableRow>{columns.map(({ key, heading, align, sortDirection }) =>
          <TableCell key={key} scope="col" align={align} sortDirection={sortDirection}>{heading}</TableCell>)}</TableRow>
      </TableHead>
      <TableBody>
        {rows.map((row) => <TableRow key={rowKey(row)} {...rowProps?.(row)}>
          {columns.map(({ key, cell, align }) => <TableCell key={key} align={align}>{cell(row)}</TableCell>)}
        </TableRow>)}
        {!rows.length && <TableRow><TableCell colSpan={columns.length} align="center">{emptyText}</TableCell></TableRow>}
      </TableBody>
    </Table>
  </TableContainer>
}
