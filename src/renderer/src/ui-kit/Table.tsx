// Adapted from ReUI v1 registry table: https://v1.reui.io/r/table.json
// Tailwind utilities are expressed in Table.css; wrapperProps lets callers label the same scroll container.
import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react'
import './Table.css'

type TableProps = HTMLAttributes<HTMLTableElement> & { wrapperProps?: HTMLAttributes<HTMLDivElement> }
function Table({ className, wrapperProps, ...props }: TableProps) {
  return <div {...wrapperProps} data-slot="table-wrapper"><table data-slot="table" className={className} {...props} /></div>
}
function TableHeader({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead data-slot="table-header" className={className} {...props} />
}
function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody data-slot="table-body" className={className} {...props} />
}
function TableFooter({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tfoot data-slot="table-footer" className={className} {...props} />
}
function TableRow({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr data-slot="table-row" className={className} {...props} />
}
function TableHead({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th data-slot="table-head" className={className} {...props} />
}
function TableCell({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td data-slot="table-cell" className={className} {...props} />
}
function TableCaption({ className, ...props }: HTMLAttributes<HTMLTableCaptionElement>) {
  return <caption data-slot="table-caption" className={className} {...props} />
}
export { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow }
