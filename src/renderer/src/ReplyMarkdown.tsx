import { createContext, memo, useContext, type ReactNode } from 'react'
import Markdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { parseWorkspaceDeepLink } from '../../shared/task-deep-link'
import { ChatReplyCode } from './ChatReplyCode'
import { markdownTableComponents } from './ui-kit/MarkdownTable'

type Actions = { openLink: (href: string) => void; openTaskLink: (href: string) => void; copyText: (text: string) => Promise<void> }
const ReplyActions = createContext<Actions | null>(null)
function ReplyLink({ href, children }: { href?: string; children?: ReactNode }) {
  const actions = useContext(ReplyActions)!
  const internal = href && parseWorkspaceDeepLink(href)
  if (!href || !internal && !/^https?:/i.test(href)) return <span>{children}</span>
  return <a href={href} onClick={event => {
    event.preventDefault()
    if (internal) actions.openTaskLink(href)
    else actions.openLink(href)
  }}>{children}</a>
}
function CodeBlock({ children }: { children?: ReactNode }) {
  return <ChatReplyCode copyText={useContext(ReplyActions)!.copyText}>{children}</ChatReplyCode>
}
const components = { ...markdownTableComponents, a: ReplyLink }
const withCode = { ...components, pre: CodeBlock }
const transformUrl = (url: string) => parseWorkspaceDeepLink(url) ? url : defaultUrlTransform(url)
const Body = memo(function Body({ text, copyCode }: { text: string; copyCode: boolean }) {
  return <Markdown skipHtml disallowedElements={['img']} remarkPlugins={[remarkGfm]} urlTransform={transformUrl}
    components={copyCode ? withCode : components}>{text}</Markdown>
})

export default function ReplyMarkdown({ text, copyCode, ...actions }: Actions & { text: string; copyCode: boolean }) {
  return <ReplyActions.Provider value={actions}><Body text={text} copyCode={copyCode} /></ReplyActions.Provider>
}
