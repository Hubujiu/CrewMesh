import { LoadingSkeleton } from './ui-kit/LoadingSkeleton'
import type { AssistantApi, WorkspaceConnectionChoices } from '../../shared/application-api'
import { localTeamServer } from '../../shared/workspace-access'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { formatInvitationLink } from '../../shared/invitation-link'
import type { InvitationLink } from '../../shared/invitation-link'
import { CrewMeshLogo } from './BrandLogo'
import { Modal } from './Modal'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { ArrowRight, Check, CircleAlert, Globe2, LoaderCircle, Monitor } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'
import { formatError, useWorkspaceAction } from './workspace-ui'
import './auth-landing.css'
import './workspace-connection.css'

export function WorkspaceConnectionPicker({ api, children, close, invitation, documentDraft }: {
  api?: AssistantApi
  children?: ReactNode
  close?: () => void
  invitation?: InvitationLink
  documentDraft?: boolean
}) {
  const { t } = useUiLanguage()
  const [choices, setChoices] = useState<WorkspaceConnectionChoices>()
  const [failure, setFailure] = useState('')
  const [address, setAddress] = useState<string>()
  const [opened, setOpened] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const { pending, error, run, clearError } = useWorkspaceAction()
  const listConnections = api?.workspaceConnections
  const selectConnection = api?.selectWorkspaceConnection

  useEffect(() => {
    if (!listConnections) return
    let active = true
    void listConnections().then(value => { if (active) setChoices(value) })
      .catch(reason => { if (active) setFailure(formatError(reason)) })
    return () => { active = false }
  }, [listConnections])

  if (!listConnections || !selectConnection || (!close && (opened || choices?.current !== undefined))) return children

  if (!close && !choices && !failure) return <LoadingSkeleton variant="workspace" />

  const busy = pending || restarting
  const value = address ?? invitation?.server ?? choices?.suggestedServer ?? ''
  const title = close ? t('切换工作区', 'Switch workspace') : t('打开工作区', 'Open a workspace')

  function connect(target: string | null) {
    if (!choices || !selectConnection || busy || documentDraft) return
    const input = target && invitation?.server === target.trim() ? formatInvitationLink(invitation) : target
    void run(async () => {
      const result = await selectConnection(input)
      if (result === 'restarting') setRestarting(true)
      else if (close) close()
      else setOpened(true)
    })
  }

  const isLocalCurrent = choices?.current === localTeamServer
  const content = <div className="workspace-connection-picker" aria-busy={!choices && !failure}>
    {invitation?.server && (
      <div className="auth-invite-banner" role="status" data-feedback="info">
        <Globe2 size={15} aria-hidden="true" />
        <span>{t(`连接 ${invitation.server} 后可接受组织邀请。`, `Connect to ${invitation.server} to accept the organization invitation.`)}</span>
      </div>
    )}
    <Button
      type="button"
      variant="outline"
      className="workspace-connection-option"
      data-current={isLocalCurrent || undefined}
      disabled={!choices || busy || documentDraft || isLocalCurrent}
      onClick={() => connect(null)}
    >
      <span className="workspace-connection-icon" aria-hidden="true"><Monitor size={18} /></span>
      <span className="workspace-connection-copy">
        <strong>{isLocalCurrent ? t('本机后端', 'Local server')
          : close ? t('切换到本机后端', 'Switch to local server') : t('连接本机后端', 'Connect to local server')}</strong>
        <small>{t('在当前电脑运行独立团队工作区服务', 'Run the local team workspace service on this device')}</small>
      </span>
      {isLocalCurrent ? (
        <span className="workspace-connection-badge"><Check size={12} aria-hidden="true" />{t('当前已连接', 'Connected')}</span>
      ) : (
        <ArrowRight size={15} className="workspace-connection-arrow" aria-hidden="true" />
      )}
    </Button>
    <form className="workspace-connection-form" onSubmit={event => { event.preventDefault(); connect(value) }}>
      <label htmlFor="workspace-connection-address">{t('远程服务器地址或邀请链接', 'Server address or invitation link')}</label>
      <div className="workspace-connection-input">
        <Input id="workspace-connection-address" value={value} onChange={event => { setAddress(event.target.value); clearError() }}
          data-initial-focus autoFocus={!close} placeholder="team.example.com" autoCapitalize="none" autoCorrect="off" spellCheck={false} required maxLength={2048} disabled={busy || documentDraft} />
        <Button variant="primary" type="submit" disabled={!choices || busy || documentDraft || !value.trim()}>{t('连接服务器', 'Connect')}</Button>
      </div>
    </form>
    <section aria-label={t('最近连接', 'Recent connections')} className="workspace-connection-recent">
      <h3>{t('最近连接', 'Recent connections')}</h3>
      <ul>{choices?.servers.map(server => {
        const current = server === choices.current
        return <li key={server}>
          <Button type="button" variant="ghost" className="workspace-connection-option" data-current={current || undefined} disabled={busy || documentDraft || current} onClick={() => connect(server)}>
            <Globe2 size={15} aria-hidden="true" />
            <span title={server}>{server}</span>
            {current
              ? <span className="workspace-connection-badge"><Check size={12} aria-hidden="true" />{t('当前', 'Current')}</span>
              : <ArrowRight size={14} className="workspace-connection-arrow" aria-hidden="true" />}
          </Button>
        </li>
      })}
        {!choices?.servers.length && <li className="workspace-connection-recent-status" role={failure ? 'alert' : 'status'} data-feedback={failure ? 'error' : undefined}>
          {failure || (choices ? t('暂无最近连接。', 'No recent connections.') : <LoadingSkeleton label={t('正在读取工作区连接…', 'Loading workspace connections…')} />)}
        </li>}
      </ul>
    </section>
    {documentDraft && <div className="auth-alert" role="status" data-feedback="warning"><CircleAlert size={15} aria-hidden="true" /><span>{t('请先保存或关闭正在编辑的文档。', 'Save or close the document you are editing before switching.')}</span></div>}
    <p className={`workspace-connection-note workspace-connection-feedback${error ? ' team-error' : ''}`} role={error ? 'alert' : 'status'} data-feedback={error ? 'error' : 'info'}>
      {error || (busy ? <><LoaderCircle size={13} className="spin" aria-hidden="true" /> {restarting ? t('正在切换工作区…', 'Switching workspaces…') : t('正在打开工作区…', 'Opening the workspace…')}</>
        : !documentDraft && close ? t('切换工作区时 CrewMesh 会自动重新打开。', 'CrewMesh reopens automatically when you switch workspaces.') : '')}
    </p>
  </div>

  return close ? <Modal title={title} className="workspace-connection-dialog" onClose={() => { if (!busy) close() }}>{content}</Modal>
    : <main className="account-landing workspace-connection-landing">
      <header className="auth-titlebar">
        <CrewMeshLogo size={24} />
        <span className="auth-brand-name">CrewMesh</span>
      </header>
      <section className="auth-card" aria-labelledby="workspace-connection-heading">
        <div className="auth-hero">
          <div className="auth-hero-mark"><CrewMeshLogo size={48} /></div>
          <h1 id="workspace-connection-heading">{title}</h1>
          <p className="auth-hero-subtitle">{t('选择本机后端，或连接到你的团队服务器', 'Choose the local server or connect to a remote team workspace')}</p>
        </div>
        {content}
      </section>
    </main>
}
