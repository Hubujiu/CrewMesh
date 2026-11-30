import type { Components } from 'react-markdown'
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from './Table'

/** Apply the same ReUI table elements to GFM-rendered content. */
export const markdownTableComponents: Components = {
  table: ({ node: _node, ...props }) => <Table {...props} />,
  thead: ({ node: _node, ...props }) => <TableHeader {...props} />,
  tbody: ({ node: _node, ...props }) => <TableBody {...props} />,
  tfoot: ({ node: _node, ...props }) => <TableFooter {...props} />,
  tr: ({ node: _node, ...props }) => <TableRow {...props} />,
  th: ({ node: _node, ...props }) => <TableHead {...props} />,
  td: ({ node: _node, ...props }) => <TableCell {...props} />,
  caption: ({ node: _node, ...props }) => <TableCaption {...props} />,
}
