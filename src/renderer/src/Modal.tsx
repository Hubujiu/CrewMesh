import { Button } from './ui-kit/Button'
import type { ReactNode } from 'react'
import { X } from './ui-kit/icons'
import { Dialog, DialogClose, DialogTitle } from './ui-kit/Dialog'
import { useUiLanguage } from './ui-language'

export function Modal({ title, onClose, children, className = '', headingActions, sharedId }: {
  title: string; onClose: () => void; children: ReactNode; className?: string; headingActions?: ReactNode; sharedId?: string
}) {
  const { t } = useUiLanguage()
  const closeButton = <DialogClose asChild><Button type="button" className="icon-button modal-close-button" aria-label={t('关闭', 'Close')}><X size={16} /></Button></DialogClose>
  return <Dialog title={title} onClose={onClose} className={`modal ${className}`} sharedId={sharedId}>
      <div className="modal-heading">
        <DialogTitle asChild><h2>{title}</h2></DialogTitle>
        {headingActions ? <div className="modal-heading-actions">{headingActions}{closeButton}</div> : closeButton}
      </div>
      {children}
    </Dialog>
}
