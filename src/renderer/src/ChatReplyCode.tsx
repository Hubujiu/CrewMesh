import { Children, isValidElement, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from './ui-kit/Button'
import { Check, Copy } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'

export function ChatReplyCode({ children, copyText }: { children: ReactNode; copyText: (text: string) => Promise<void> }) {
  const { t } = useUiLanguage()
  const [copiedText, setCopiedText] = useState<string>()
  const code = Children.toArray(children).find(node => isValidElement<{ className?: string; children?: ReactNode }>(node) && node.type === 'code')
  const props = isValidElement<{ className?: string; children?: ReactNode }>(code) ? code.props : undefined
  const language = props?.className?.match(/(?:^|\s)language-([\w.+#-]+)/)?.[1]
  const text = typeof props?.children === 'string' ? props.children.replace(/\n$/, '') : undefined
  if (text === undefined) return <pre>{children}</pre>
  const copied = copiedText === text
  const label = copied ? t('已复制代码', 'Code copied') : t('复制代码', 'Copy code')
  return <div className="chat-code-block">
    <div className="chat-code-toolbar"><span>{language ?? t('文本', 'Text')}</span>
      <Button type="button" variant="ghost" size="sm" mode="icon" aria-label={label} title={label}
        onClick={() => { void copyText(text).then(() => setCopiedText(text), () => setCopiedText(undefined)) }}>
        {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
      </Button>
    </div><pre tabIndex={0}>{children}</pre>
  </div>
}
