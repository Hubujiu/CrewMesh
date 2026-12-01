import { createContext, useCallback, useContext, useEffect, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { CircleAlert, CircleCheck, Info } from './ui-kit/icons'

type Tone = 'error' | 'success' | 'info'
type Notice = { id: string; message: string; tone: Tone }
const FeedbackContext = createContext<((notice: Notice) => void) | null>(null)

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([])
  const publish = useCallback((notice: Notice) => {
    setNotices(current => [...current.filter(item => item.id !== notice.id), notice].slice(-4))
  }, [])
  const remove = useCallback((notice: Notice) => {
    setNotices(current => current.filter(item => item !== notice))
  }, [])
  const show = useCallback((element: HTMLDivElement | null) => element?.showPopover(), [])
  return <FeedbackContext.Provider value={publish}>
    {children}
    {!!notices.length && <div ref={show} popover="manual" className="feedback-notifications">
      {notices.map(notice => <Notification key={notice.id} notice={notice} remove={remove} />)}
    </div>}
  </FeedbackContext.Provider>
}

function Notification({ notice, remove }: { notice: Notice; remove: (notice: Notice) => void }) {
  const { message, tone } = notice
  const Icon = tone === 'error' ? CircleAlert : tone === 'success' ? CircleCheck : Info
  useEffect(() => {
    const timeout = window.setTimeout(() => remove(notice), tone === 'error' ? 10_000 : 5_000)
    return () => window.clearTimeout(timeout)
  }, [notice, remove, tone])
  return <div className="feedback-notification" data-tone={tone} role={tone === 'error' ? 'alert' : 'status'}>
    <Icon size={18} aria-hidden="true" /><span>{message}</span>
  </div>
}

export function FeedbackNotice({ message, tone = 'info' }: { message: string | null | undefined | false; tone?: Tone }) {
  const id = useId()
  const publish = useContext(FeedbackContext)
  useEffect(() => {
    if (message) publish?.({ id, message, tone })
  }, [id, message, publish, tone])
  return null
}
