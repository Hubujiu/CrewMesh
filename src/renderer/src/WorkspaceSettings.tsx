import { FeedbackNotice } from './Feedback'
import { TeamError, TeamPage } from './TeamPage'
import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { teamServiceOrigin } from '../../shared/workspace-access'
import type { Member, OrganizationRole, SpaceRole, Visibility } from '../../shared/workspace-access'
import { Button } from './ui-kit/Button'
import { SegmentedToggle } from './ui-kit/SegmentedToggle'
import { Input } from './ui-kit/Input'
import { Combobox } from './ui-kit/Combobox'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from './ui-kit/DropdownMenu'
import { Popover, PopoverContent, PopoverTrigger } from './ui-kit/Popover'
import { Checkbox } from './ui-kit/Checkbox'
import { Switch } from './ui-kit/Switch'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { Select } from './ui-kit/Select'
import { Textarea } from './ui-kit/Textarea'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import { Sortable, SortableItem, SortableItemHandle } from './ui-kit/Sortable'
import { orderedSpaces } from './space-order'
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowLeftRight, ArrowRight, BarChart3, Box, CalendarDays, Check, ChevronDown, CircleAlert, ClipboardList, Code2, Coins, Ellipsis, Eye, EyeOff, FolderGit2, Globe2, Headphones, Info, KeyRound, Layers, Link2, ListTodo, LoaderCircle, Lock, Mail, Megaphone, Monitor, Palette, Plus, Scale, Search, Settings2, Shapes, Sparkles, Tag, TrendingUp, UserRound, UserRoundMinus, UsersRound, Wrench, X } from './ui-kit/icons'
import { formatInvitationLink, parseInvitationLink } from '../../shared/invitation-link'
import { formatOrganizationDeepLink } from '../../shared/task-deep-link'
import { OrganizationBrandSettings } from './OrganizationBrandSettings'
import { SpaceMark } from './SpaceMark'
import { organizationIcons } from '../../shared/organization-brand'
import type { OrganizationIcon } from '../../shared/organization-brand'
import { AccountAvatar } from './AccountAvatar'
import { useUiLanguage } from './ui-language'
import { normalizeProfileAvatar } from './profile-image'
import './profile.css'
import { OrgDefaultLanguage } from './OrgDefaultLanguage'
import { ExternalAccountDirectory } from './ExternalAccountDirectory'
import type { InvitationLink } from '../../shared/invitation-link'
import { defaultProjectConfig, enabledTaskTypes, estimateSchemeLabel, isSpaceModuleEnabled, taskPriorityOptions, taskStatusesForType } from '../../shared/project'
import type { SpaceModule, SpaceModuleSettings, TaskPriority, TaskType } from '../../shared/project'
import { TaskTypeIconMark } from './TaskTypeIconPicker'
import {
  isSpaceCopySource, isSpaceCopySourceError, maxInvitationEmails, parseInvitationEmails,
  spaceCopySourceUnavailable, spacePurposes,
} from '../../shared/workspace'
import type {
  Space, SpaceTaskSetup, SpaceTemplate, SpacePurpose, TeamInvitation, WorkspaceResult,
} from '../../shared/workspace'
import { CrewMeshLogo } from './BrandLogo'
import { Modal } from './Modal'
import { formatError, organizationRoles, spaceRoles, useWorkspaceAction } from './workspace-ui'
import type { SpaceSection } from './workspace-navigation'
import './workspace.css'
import './auth-landing.css'
import './space-directory.css'

type WorkspaceProps = { api: AssistantApi; snapshot: Snapshot }
type Dialog = 'organization' | 'join' | 'space' | 'invite' | 'share'

function isLoopbackServer(server: string): boolean {
  try {
    const host = new URL(server).hostname
    return host === '127.0.0.1' || host === 'localhost' || host === '::1'
  } catch {
    return /127\.0\.0\.1|localhost/i.test(server)
  }
}

export function AccountForm({ api, snapshot, close, variant = 'dialog', invitationNotice }: WorkspaceProps & {
  close?: () => void
  variant?: 'landing' | 'dialog'
  invitationNotice?: boolean
}) {
  const { t } = useUiLanguage()
  const [register, setRegister] = useState(false)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [slackAvailable, setSlackAvailable] = useState<boolean>()
  const [slackPending, setSlackPending] = useState(false)
  const [slackError, setSlackError] = useState('')
  const slackAttempt = useRef(false)
  const { pending, error, run, clearError } = useWorkspaceAction()
  const formBusy = pending || slackPending
  useEffect(() => {
    let current = true
    setSlackAvailable(undefined)
    if (snapshot.account.server && api.slackSignInAvailable) {
      void api.slackSignInAvailable().then(available => { if (current) setSlackAvailable(available) })
        .catch(() => { if (current) setSlackAvailable(false) })
    } else setSlackAvailable(false)
    return () => { current = false }
  }, [api, snapshot.account.server])
  useEffect(() => () => {
    if (slackAttempt.current) void api.cancelSlackSignIn?.().catch(() => undefined)
  }, [api])

  async function signInWithSlack() {
    if (!api.startSlackSignIn || slackAttempt.current || pending) return
    slackAttempt.current = true
    setSlackPending(true)
    setSlackError('')
    clearError()
    try { if (await api.startSlackSignIn()) close?.() }
    catch (reason) { setSlackError(formatError(reason)) }
    finally { slackAttempt.current = false; setSlackPending(false) }
  }

  function switchMode(nextRegister: boolean) {
    if (nextRegister === register) return
    setRegister(nextRegister)
    setPassword('')
    setShowPassword(false)
    setSlackError('')
    clearError()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (slackAttempt.current) return
    setSlackError('')
    void run(async () => {
      await api.accountCommand(register ? { type: 'register', name, email, password } : { type: 'login', email, password })
      setPassword('')
      close?.()
    })
  }

  const server = snapshot.account.server
  const localServer = server ? isLoopbackServer(server) : false
  const serverBadge = server && (
    <div className="auth-server-pill" title={server}>
      {localServer ? <Monitor size={13} aria-hidden="true" /> : <Globe2 size={13} aria-hidden="true" />}
      <span>{server}</span>
    </div>
  )
  const activeError = error || (!slackPending && !slackError ? snapshot.account.syncError : undefined)

  return <div className={variant === 'landing' ? 'account-form account-form-landing' : 'account-form account-form-dialog'}>
    {variant === 'landing' ? (
      <div className="auth-hero">
        <div className="auth-hero-mark"><CrewMeshLogo size={50} /></div>
        <h1>{register ? t('创建 CrewMesh 账号', 'Create CrewMesh account') : t('登录 CrewMesh', 'Sign in to CrewMesh')}</h1>
        <p className="auth-hero-subtitle">
          {register
            ? t('创建账号，开启 AI Agent 与团队协作工作台', 'Create your account to collaborate with AI agents and your team')
            : t('AI Agent 与团队协作本地桌面工作台', 'Local desktop workspace for AI agents and team collaboration')}
        </p>
        {serverBadge}
      </div>
    ) : serverBadge}

    {invitationNotice && (
      <div className="auth-invite-banner" role="status" data-feedback="info">
        <Sparkles size={15} aria-hidden="true" />
        <span>{t('登录后可确认是否接受组织邀请。', 'Sign in to confirm and accept your organization invitation.')}</span>
      </div>
    )}

    {!snapshot.account.current && snapshot.account.remembered.length > 0 && (
      <div className="auth-remembered">
        <span className="auth-remembered-label">{t('快捷切换已记住账号', 'Quick sign-in')}</span>
        <div className="remembered-accounts">
          {snapshot.account.remembered.map(account => {
            const initials = Array.from(account.name).slice(0, 2).join('').toLocaleUpperCase()
            return (
              <Button
                type="button"
                key={account.id}
                variant="outline"
                className="auth-remembered-item"
                disabled={formBusy}
                onClick={() => void run(async () => { await api.accountCommand({ type: 'switch', accountId: account.id }); close?.() })}
              >
                <span className="auth-remembered-avatar" aria-hidden="true">{initials || <UserRound size={14} />}</span>
                <span className="auth-remembered-copy">
                  <strong>{account.name}</strong>
                  {account.email && <small>{account.email}</small>}
                </span>
                <ArrowRight size={15} className="auth-remembered-arrow" aria-hidden="true" />
              </Button>
            )
          })}
        </div>
      </div>
    )}

    <SegmentedToggle
      className="auth-mode-tabs"
      layout="equal"
      size="md"
      ariaLabel={t('账号操作方式', 'Account mode')}
      value={register ? 'register' : 'login'}
      disabled={formBusy}
      onValueChange={mode => switchMode(mode === 'register')}
      options={[
        { value: 'login', label: t('登录', 'Sign in') },
        { value: 'register', label: t('创建账号', 'Create account') },
      ]}
    />

    <form className="auth-form" onSubmit={submit}>
      <fieldset disabled={formBusy}>
        {register && (
          <label className="auth-field">
            <span>{t('姓名', 'Name')}</span>
            <span className="auth-input-wrap">
              <span className="auth-input-icon" aria-hidden="true"><UserRound size={15} /></span>
              <Input
                required
                maxLength={48}
                placeholder={t('输入你的显示姓名', 'Your display name')}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </span>
          </label>
        )}
        <label className="auth-field">
          <span>{t('邮箱', 'Email')}</span>
          <span className="auth-input-wrap">
            <span className="auth-input-icon" aria-hidden="true"><Mail size={15} /></span>
            <Input
              data-initial-focus
              type="email"
              autoComplete="username"
              required
              maxLength={254}
              placeholder="name@company.com"
              value={email}
              onChange={event => setEmail(event.target.value)}
            />
          </span>
        </label>
        <label className="auth-field">
          <span className="auth-field-header">
            <span>{t('密码', 'Password')}</span>
            {register && <span className="auth-field-hint">{t('至少 8 位字符', 'At least 8 characters')}</span>}
          </span>
          <span className="auth-input-wrap has-trailing">
            <span className="auth-input-icon" aria-hidden="true"><Lock size={15} /></span>
            <Input
              type={showPassword ? 'text' : 'password'}
              autoComplete={register ? 'new-password' : 'current-password'}
              required
              minLength={8}
              maxLength={256}
              placeholder={register ? t('设置登录密码', 'Create a password') : t('输入登录密码', 'Enter your password')}
              value={password}
              onChange={event => setPassword(event.target.value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              mode="icon"
              className="auth-password-toggle"
              aria-label={showPassword ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')}
              title={showPassword ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')}
              onClick={() => setShowPassword(value => !value)}
            >
              {showPassword ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
            </Button>
          </span>
        </label>
      </fieldset>
      {activeError && (
        <div className="auth-alert" role="alert" data-feedback="error">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{activeError}</span>
        </div>
      )}
      <Button type="submit" variant="primary" size="md" className="auth-submit" disabled={formBusy}>
        {pending ? (
          <>
            <LoaderCircle size={15} className="spin" aria-hidden="true" />
            <span>{register ? t('正在创建账号…', 'Creating account…') : t('正在登录…', 'Signing in…')}</span>
          </>
        ) : (
          <>
            <span>{register ? t('注册并进入', 'Create account') : t('登录', 'Sign in')}</span>
            <ArrowRight size={15} aria-hidden="true" />
          </>
        )}
      </Button>
    </form>

    {!register && snapshot.account.server && api.startSlackSignIn && (
      <div className="account-slack-signin">
        {slackPending ? <div className="account-slack-signin-progress">
            <p className="team-muted" role="status" data-feedback="info">{t('请在此电脑的浏览器完成 Slack 授权。', 'Complete Slack authorization in a browser on this computer.')}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void api.cancelSlackSignIn?.().catch(reason => setSlackError(formatError(reason)))}>{t('取消登录', 'Cancel sign-in')}</Button>
          </div> : <Button type="button" variant="outline" className="auth-slack-button" disabled={pending || !slackAvailable}
            onClick={() => void signInWithSlack()}>
            <img src="./integrations/slack.svg" width="16" height="16" alt="" />
            {slackAvailable === false ? t('此工作区未启用 Slack 登录', 'Slack sign-in is disabled for this workspace') : t('使用 Slack 登录', 'Sign in with Slack')}
          </Button>}
        {slackError && <div className="auth-alert" role="alert" data-feedback="error">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{slackError}</span>
        </div>}
      </div>
    )}
  </div>
}

export function TeamDialog({ api, snapshot, dialog, close, onSpace, initialInvitation }: WorkspaceProps & {
  dialog: Dialog; close: () => void; onSpace?: (id: string, name: string, copied: boolean) => void; initialInvitation?: InvitationLink
}) {
  if (dialog === 'space') return <SpaceDialog key={JSON.stringify([snapshot.account.server, snapshot.account.current?.id, snapshot.workspace.organizationId])}
    api={api} sources={snapshot.workspace.spaces.filter(isSpaceCopySource)}
    supportsTemplates={snapshot.workspace.supportsSpaceTemplates === true} snapshot={snapshot} close={close} saved={onSpace} />
  if (dialog === 'invite') return <InviteDialog api={api} snapshot={snapshot} close={close} />
  return <OrganizationDialog api={api} snapshot={snapshot} dialog={dialog} initialInvitation={initialInvitation} close={close} />
}

function OrganizationDialog({ api, snapshot, dialog, initialInvitation, close }: { api: AssistantApi; snapshot: Snapshot; dialog: 'organization' | 'join' | 'share'; initialInvitation?: InvitationLink; close: () => void }) {
  const { t } = useUiLanguage()
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [code, setCode] = useState(() => dialog === 'join' && initialInvitation ? formatInvitationLink(initialInvitation) : '')
  const [share, setShare] = useState<{ title: string; text: string }>()
  const { pending, error, run } = useWorkspaceAction()
  const titles = { organization: t('创建组织', 'Create organization'), join: t('加入组织', 'Join organization'), share: t('打开会话分享', 'Open shared conversation') }
  const parsedInvitation = dialog === 'join' ? parseInvitationLink(code.trim()) : undefined
  const malformedInvitation = dialog === 'join' && /^crewmesh:/i.test(code.trim()) && !parsedInvitation
  const currentServer = snapshot.account.server && teamServiceOrigin(snapshot.account.server)
  const wrongServer = !!parsedInvitation && parsedInvitation.server !== (currentServer || undefined)
  const joinError = malformedInvitation ? t('邀请链接无效，请检查后重试。', 'Check the invitation link and try again.') : wrongServer
    ? t(`此邀请适用于${parsedInvitation?.server ?? '生成它的本机工作区'}。请在对应环境打开邀请。`,
      `Open this invitation on ${parsedInvitation?.server ?? 'the local workspace that created it'}.`) : ''

  function submit(event: FormEvent) {
    event.preventDefault()
    if (dialog === 'join' && joinError) return
    void run(async () => {
      if (dialog === 'share') {
        const cleaned = code.trim().replace(/^(?:crewmesh:\/\/share\/|https?:\/\/[^/\s]+\/share\/)/i, '')
        const response = await api.workspaceCommand({ type: 'share.open', code: cleaned })
        setShare(response.share)
        return
      }
      await api.workspaceCommand(dialog === 'organization' ? { type: 'organization.create', name, description } : { type: 'organization.join', code: parsedInvitation?.inviteCode ?? code.trim() })
      close()
    })
  }
  return <Modal title={titles[dialog]} className={share ? 'team-dialog-wide' : undefined} onClose={() => { if (!pending) close() }}>
    {share ? <div className="share-reader"><h3>{share.title}</h3><pre>{share.text}</pre></div> : <form className="team-form" onSubmit={submit}>
      <fieldset disabled={pending}>
        {dialog === 'organization' ? <>
          <label>{t('组织名称', 'Organization name')}<Input data-initial-focus value={name} onChange={event => setName(event.target.value)} required maxLength={48} /></label>
          <label>{t('简介', 'Description')}<Textarea value={description} onChange={event => setDescription(event.target.value)} rows={2} maxLength={240} /></label>
        </> : <label>{dialog === 'share' ? t('分享码或分享链接', 'Share code or link') : t('邀请码或邀请链接', 'Invitation code or link')}<Input data-initial-focus aria-label={dialog === 'share' ? t('分享码或分享链接', 'Share code or link') : t('邀请码或邀请链接', 'Invitation code or link')} value={code} required maxLength={2048} onChange={event => setCode(event.target.value)} /></label>}
      </fieldset>
      {joinError && <p className="team-error" role="alert" data-feedback="error">{joinError}</p>}
      <TeamError error={error} />
      <div className="team-actions"><Button type="submit" className="team-primary" disabled={pending || !!joinError}>{dialog === 'organization' ? t('创建', 'Create') : dialog === 'share' ? t('打开', 'Open') : t('加入', 'Join')}</Button></div>
    </form>}
  </Modal>
}

type InvitationDelivery = NonNullable<WorkspaceResult['delivery']>
type EmailInvitationResult = { email: string; code?: string; delivery?: InvitationDelivery; error?: string }

function InviteDialog({ api, snapshot, close, initialSpaceId }: WorkspaceProps & { close: () => void; initialSpaceId?: string }) {
  const { t } = useUiLanguage()
  const deliveryLabels: Record<InvitationDelivery, string> = {
    accepted: t('邮件服务已接受请求', 'Accepted by the email service'),
    unavailable: t('邮件服务未配置，可手动分享', 'Email delivery is unavailable. Share the link directly.'),
    uncertain: t('邮件投递结果待确认', 'Email delivery is unconfirmed'),
  }
  const roleDescriptions: Record<TeamInvitation['role'], string> = {
    member: t('可访问公开空间和已加入的私有空间。', 'Can access public spaces and the private spaces they join.'),
    admin: t('可管理组织成员和设置，私有空间内容受空间权限控制。', 'Can manage organization members and settings. Private spaces follow their own access rules.'),
    guest: t('仅可访问获准加入的空间。', 'Can access only the spaces they are invited to.'),
  }
  const [role, setRole] = useState<TeamInvitation['role']>('member')
  const [email, setEmail] = useState('')
  const [spaces, setSpaces] = useState<string[]>(() => initialSpaceId && snapshot.workspace.spaces.some(space => space.id === initialSpaceId && !space.archived && (space.visibility === 'public' || space.role === 'admin')) ? [initialSpaceId] : [])
  const [spacePickerOpen, setSpacePickerOpen] = useState(false)
  const [spaceQuery, setSpaceQuery] = useState('')
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [inviteMode, setInviteMode] = useState<'email' | 'link'>('email')
  const [emailResults, setEmailResults] = useState<EmailInvitationResult[]>()
  const [copiedEmail, setCopiedEmail] = useState('')
  const [processedCount, setProcessedCount] = useState(0)
  const { pending, error, run } = useWorkspaceAction()
  const current = snapshot.workspace.organizations.find(org => org.id === snapshot.workspace.organizationId)
  const eligible = snapshot.workspace.spaces.filter(space => !space.archived && (space.visibility === 'public' || space.role === 'admin'))
  const { addresses, invalid } = parseInvitationEmails(email)
  const tooManyEmails = addresses.length > maxInvitationEmails
  const canSend = addresses.length > 0 && !invalid.length && !tooManyEmails
  const link = code ? formatInvitationLink({ inviteCode: code, server: snapshot.account.server }) : ''
  function submit(event: FormEvent) {
    event.preventDefault()
    if (pending || inviteMode === 'email' && !canSend) return
    const invitation = { type: 'organization.invite' as const, role, spaces, ifOrganizationId: current?.id, ifActorId: snapshot.account.current?.id }
    void run(async () => {
      if (inviteMode === 'link') {
        const result = await api.workspaceCommand({ ...invitation, email: role === 'admin' ? email.trim() : undefined })
        setCode(result.code ?? '')
        return
      }
      const results: EmailInvitationResult[] = []
      setProcessedCount(0)
      for (const address of addresses) {
        try {
          const result = await api.workspaceCommand({ ...invitation, email: address, deliverEmail: true })
          results.push({ email: address, code: result.code, delivery: result.delivery })
        } catch (reason) {
          results.push({ email: address, error: formatError(reason) })
        }
        setProcessedCount(results.length)
      }
      setEmailResults(results)
    })
  }
  return <Modal title={t('邀请组织成员', 'Invite organization members')} onClose={() => { if (!pending) close() }}>
    {emailResults ? <div className="team-form">
      <p role="status">{t(`已处理 ${emailResults.length} 个邮箱。`, `Processed ${emailResults.length} email ${emailResults.length === 1 ? 'address' : 'addresses'}.`)}</p>
      <Table aria-label={t('邮箱邀请结果', 'Email invitation results')}><TableHeader><TableRow><TableHead scope="col">{t('邮箱', 'Email')}</TableHead><TableHead scope="col">{t('状态', 'Status')}</TableHead><TableHead scope="col">{t('操作', 'Actions')}</TableHead></TableRow></TableHeader>
        <TableBody>{emailResults.map(result => <TableRow key={result.email}>
          <TableCell>{result.email}</TableCell>
          <TableCell>{result.error || (result.delivery ? deliveryLabels[result.delivery] : result.code ? t('邀请已创建，可手动分享', 'Invitation created. Share the link directly.') : t('未返回邀请结果', 'No invitation result was returned.'))}</TableCell>
          <TableCell>{result.code && <Button type="button" size="sm" variant="outline" disabled={pending} aria-label={t(`复制 ${result.email} 的邀请链接`, `Copy invitation link for ${result.email}`)}
            onClick={() => void run(async () => {
              await api.copyText(formatInvitationLink({ inviteCode: result.code!, server: snapshot.account.server }))
              setCopiedEmail(result.email)
            })}>{copiedEmail === result.email ? t('已复制', 'Copied') : t('复制链接', 'Copy link')}</Button>}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
      <TeamError error={error} />
    </div> : code ? <div className="team-form">
      <p>{t('邀请码可使用一次，7 天后过期。可在组织成员页面撤销。', 'The code can be used once and expires in 7 days. Revoke it from Organization members.')}</p>
      <label>{t('邀请链接', 'Invitation link')}<Input aria-label={t('生成的邀请链接', 'Generated invitation link')} readOnly value={link} onFocus={event => event.currentTarget.select()} /></label>
      <Button type="button" className="team-primary" onClick={() => void run(async () => { await api.copyText(link); setCopiedLink(true) })}>{copiedLink ? t('链接已复制', 'Link copied') : t('复制邀请链接', 'Copy invitation link')}</Button>
      <label>{t('邀请码', 'Invitation code')}<Input aria-label={t('生成的邀请码', 'Generated invitation code')} readOnly value={code} onFocus={event => event.currentTarget.select()} /></label>
      <Button type="button" className="secondary-button" onClick={() => void run(async () => { await api.copyText(code); setCopied(true) })}>{copied ? t('已复制', 'Copied') : t('复制邀请码', 'Copy invitation code')}</Button>
      <TeamError error={error} />
    </div> : <form className="team-form" onSubmit={submit}>
      <fieldset disabled={pending}>
        <fieldset className="invite-mode"><legend>{t('邀请方式', 'Invitation method')}</legend>
          <SegmentedToggle
            size="sm"
            layout="equal"
            ariaLabel={t('邀请方式', 'Invitation method')}
            value={inviteMode}
            disabled={pending}
            onValueChange={setInviteMode}
            options={[
              { value: 'email', label: t('邮箱邀请', 'Email invitation'), icon: <Mail size={15} /> },
              { value: 'link', label: t('链接邀请', 'Invitation link'), icon: <Link2 size={15} /> },
            ]}
          />
        </fieldset>
        {inviteMode === 'email' ? <label>{t('受邀者邮箱', 'Invitee email')}
          <Textarea data-initial-focus aria-label={t('受邀者邮箱', 'Invitee email')} required rows={3} maxLength={maxInvitationEmails * 255} value={email} placeholder="name@example.com"
            onChange={event => setEmail(event.target.value)} aria-invalid={!!invalid.length || tooManyEmails} aria-describedby="invitation-email-hint" />
          <span className={invalid.length || tooManyEmails ? 'team-error' : 'team-muted'} id="invitation-email-hint" data-feedback="error">
            {tooManyEmails ? t(`一次最多邀请 ${maxInvitationEmails} 个邮箱。`, `Enter up to ${maxInvitationEmails} addresses at a time.`)
              : invalid.length ? t(`请检查 ${invalid.join('、')}`, `Check these addresses: ${invalid.join(', ')}`)
              : t('多个邮箱可用逗号、空格或换行分隔。', 'Separate addresses with commas, spaces, or line breaks.')}
          </span>
        </label> : role === 'admin' && <label>{t('受邀者邮箱', 'Invitee email')}
          <Input type="email" aria-label={t('受邀者邮箱', 'Invitee email')} required value={email} onChange={event => setEmail(event.target.value)} maxLength={254} />
        </label>}
        <label>{t('组织角色', 'Organization role')}<Select aria-label={t('组织角色', 'Organization role')} aria-describedby="invitation-role-hint" value={role} onChange={event => setRole(event.target.value as TeamInvitation['role'])}>
          <option value="member">{t('成员', 'Member')}</option>{current?.role === 'owner' && <option value="admin">{t('管理员', 'Admin')}</option>}<option value="guest">{t('访客', 'Guest')}</option>
        </Select><small className="team-muted" id="invitation-role-hint">{roleDescriptions[role]}</small></label>
        {!!eligible.length && <div className="invite-space-field" aria-label={t('随邀请加入的空间', 'Spaces included in invitation')}>
          <strong>{t('加入空间（选填）', 'Add to spaces (optional)')}</strong>
          <Popover open={spacePickerOpen} onOpenChange={open => { setSpacePickerOpen(open); if (!open) setSpaceQuery('') }}>
            <PopoverTrigger asChild><Button type="button" variant="outline" size="sm" aria-label={t('选择邀请空间', 'Select spaces')} aria-expanded={spacePickerOpen} className="invite-space-trigger" disabled={pending}>
              <span>{spaces.length ? t(`已选择 ${spaces.length} 个空间`, `${spaces.length} ${spaces.length === 1 ? 'space' : 'spaces'} selected`) : t('选择空间', 'Select spaces')}</span><ChevronDown size={15} aria-hidden="true" />
            </Button></PopoverTrigger>
            <PopoverContent align="start" collisionPadding={8} className="invite-space-popover" aria-label={t('选择邀请空间', 'Select spaces')}>
              <label className="invite-space-search"><Search size={15} aria-hidden="true" /><Input data-initial-focus type="search" aria-label={t('搜索邀请空间', 'Search spaces to invite')} placeholder={t('搜索空间名称或标识符', 'Search space name or identifier')} value={spaceQuery} onChange={event => setSpaceQuery(event.target.value)} /></label>
              <div className="invite-space-options">{eligible.filter(space => `${space.name} ${space.key}`.toLocaleLowerCase().includes(spaceQuery.trim().toLocaleLowerCase())).map(space => <label className="invite-space-option" key={space.id}>
                <Checkbox size="sm" aria-label={t(`邀请加入 ${space.name}`, `Invite to ${space.name}`)} checked={spaces.includes(space.id)} onCheckedChange={checked => setSpaces(previous => checked === true ? [...new Set([...previous, space.id])] : previous.filter(id => id !== space.id))} />
                <span>{space.name}{space.visibility === 'private' && <Lock size={13} aria-label={t('私有', 'Private')} />}</span><small>{space.key}</small>
              </label>)}
              {!eligible.some(space => `${space.name} ${space.key}`.toLocaleLowerCase().includes(spaceQuery.trim().toLocaleLowerCase())) && <p className="team-muted">{t('没有匹配的空间。', 'No matching spaces.')}</p>}</div>
            </PopoverContent>
          </Popover>
          {spaces.length > 0 && <div className="invite-space-chips" aria-label={t('已选择的空间', 'Selected spaces')}>{spaces.map(id => { const space = eligible.find(item => item.id === id); return space && <span className="invite-space-chip" key={id}>{space.name}<Button type="button" variant="ghost" size="xs" mode="icon" aria-label={t(`移除邀请空间 ${space.name}`, `Remove ${space.name} from invitation`)} onClick={() => setSpaces(previous => previous.filter(value => value !== id))}><X size={13} /></Button></span> })}</div>}
          <small className="team-muted">{t('接受邀请后将加入所选空间。', 'Invitees join the selected spaces after accepting.')}</small>
        </div>}
      </fieldset>
      {pending && inviteMode === 'email' && <p className="team-muted" role="status">{t(`已处理 ${processedCount} / ${addresses.length} 个邮箱`, `Processed ${processedCount} of ${addresses.length} email addresses`)}</p>}
      <TeamError error={error} />
      <div className="team-actions"><Button type="button" variant="outline" onClick={close} disabled={pending}>{t('取消', 'Cancel')}</Button><Button type="submit" className="team-primary" disabled={pending || inviteMode === 'email' && !canSend}>{inviteMode === 'email' ? t('发送邀请', 'Send invitations') : t('生成邀请链接', 'Generate invitation link')}</Button></div>
    </form>}
  </Modal>
}

const purposeChoices = {
  software: { label: '软件研发', icon: Code2, taskTypes: ['feature', 'bug'] },
  product: { label: '产品管理', icon: Box, taskTypes: ['feature', 'story'] },
  marketing: { label: '市场营销', icon: Megaphone, taskTypes: ['task', 'story'] },
  design: { label: '设计', icon: Palette, taskTypes: ['task', 'feature'] },
  'project-management': { label: '项目管理', icon: ClipboardList, taskTypes: ['task', 'feature'] },
  operations: { label: '运营', icon: Settings2, taskTypes: ['task', 'bug'] },
  'it-support': { label: 'IT 支持', icon: Wrench, taskTypes: ['task', 'bug'] },
  'human-resources': { label: '人力资源', icon: UsersRound, taskTypes: ['task'] },
  'customer-service': { label: '客户服务', icon: Headphones, taskTypes: ['task', 'bug'] },
  legal: { label: '法务', icon: Scale, taskTypes: ['task'] },
  finance: { label: '财务', icon: Coins, taskTypes: ['task'] },
  sales: { label: '销售', icon: TrendingUp, taskTypes: ['task', 'story'] },
  'data-science': { label: '数据科学', icon: BarChart3, taskTypes: ['task', 'feature', 'bug'] },
  general: { label: '其他', icon: Shapes, taskTypes: [] },
} satisfies Record<SpacePurpose, { label: string; icon: typeof Box; taskTypes: string[] }>

const englishPurposes: Record<SpacePurpose, string> = { software: 'Software development', product: 'Product management', marketing: 'Marketing', design: 'Design', 'project-management': 'Project management', operations: 'Operations', 'it-support': 'IT support', 'human-resources': 'Human resources', 'customer-service': 'Customer service', legal: 'Legal', finance: 'Finance', sales: 'Sales', 'data-science': 'Data science', general: 'Other' }

const legacyPurposes: SpacePurpose[] = ['general', 'software', 'design', 'marketing']
type SpaceSetupDraft = { taskTypeIds: string[]; modules: SpaceModuleSettings; iterationMode?: SpaceTaskSetup['iterationMode'] }
type IterationMode = NonNullable<SpaceTaskSetup['iterationMode']>
const iterationModeLabels: Record<IterationMode, string> = { manual: '手动模式', automatic: '自动周期模式' }
const spaceIconNames: Record<OrganizationIcon, [string, string]> = {
  building: ['建筑', 'Building'], layers: ['图层', 'Layers'], sparkles: ['星光', 'Sparkles'], globe: ['地球', 'Globe'],
  rocket: ['火箭', 'Rocket'], briefcase: ['公文包', 'Briefcase'], leaf: ['叶子', 'Leaf'], code: ['代码', 'Code'],
}

function SpaceIconPicker({ icon, visibility, compact, disabled, onChange }: {
  icon?: OrganizationIcon; visibility: Visibility; compact?: boolean; disabled: boolean; onChange: (icon?: OrganizationIcon) => void
}) {
  const { t } = useUiLanguage()
  const [open, setOpen] = useState(false)
  function select(value?: OrganizationIcon) {
    onChange(value)
    setOpen(false)
  }
  return <Popover open={open} onOpenChange={setOpen}>
    <PopoverTrigger asChild><Button type="button" variant={compact ? 'ghost' : 'outline'} mode={compact ? 'icon' : 'default'}
      size={compact ? 'xs' : 'sm'} className={compact ? 'space-name-icon' : undefined} disabled={disabled} data-space-icon={icon}
      aria-label={t('选择空间图标', 'Choose space icon')} title={icon ? t(...spaceIconNames[icon]) : t('选择空间图标', 'Choose space icon')}>
      <SpaceMark icon={icon} visibility={visibility} />{!compact && t('选择图标', 'Choose icon')}
    </Button></PopoverTrigger>
    <PopoverContent align="start" className="space-icon-picker" aria-label={t('空间图标选择', 'Space icon selection')}>
      {organizationIcons.map(value => {
        const name = t(...spaceIconNames[value])
        return <Button type="button" key={value} variant="ghost" size="sm" disabled={disabled} aria-label={t(`空间图标：${name}`, `Space icon: ${name}`)}
          aria-pressed={icon === value} onClick={() => select(value)}><SpaceMark icon={value} visibility={visibility} />{name}</Button>
      })}
      {compact && <Button type="button" variant="ghost" size="sm" className="space-icon-default" disabled={disabled} aria-pressed={icon === undefined}
        onClick={() => select()}>{t('使用默认图标', 'Use default icon')}</Button>}
    </PopoverContent>
  </Popover>
}

function SpaceTaskTypeChoice({ type, checked, onChange }: { type: TaskType; checked: boolean; onChange: (enabled: boolean) => void }) {
  const { t } = useUiLanguage()
  const id = useId()
  const description = t(`${type.name}说明`, `About ${type.name}`)
  return <div className="space-setup-type">
    <label htmlFor={id}><TaskTypeIconMark {...type} compact /><span>{type.name}</span></label>
    {type.description && <Popover>
      <PopoverTrigger asChild><Button type="button" variant="ghost" mode="icon" size="xs" title={description} aria-label={description}><Info size={14} aria-hidden="true" /></Button></PopoverTrigger>
      <PopoverContent className="space-type-description" align="start" aria-label={description}>{type.description}</PopoverContent>
    </Popover>}
    <Checkbox id={id} size="sm" aria-label={t(`启用任务类型 ${type.name}`, `Enable task type ${type.name}`)} checked={checked} onCheckedChange={value => onChange(value === true)} />
  </div>
}

function SpaceDialog({ api, space, sources = [], supportsTemplates, snapshot, close, saved }: {
  api: AssistantApi; snapshot: Snapshot; space?: Space; sources?: Space[]; supportsTemplates?: boolean; close: () => void; saved?: (id: string, name: string, copied: boolean) => void
}) {
  const { t } = useUiLanguage()
  const nameInputId = useId()
  const sourceInputId = useId()
  const [name, setName] = useState(space?.name ?? '')
  const [key, setKey] = useState(space?.key ?? '')
  const [originalKey] = useState(space?.key ?? '')
  const [icon, setIcon] = useState<OrganizationIcon | undefined>(space?.icon)
  const [confirmKey, setConfirmKey] = useState(false)
  const latestSpace = space && snapshot.workspace.spaces.find(item => item.id === space.id)
  const staleKey = !!space && !!latestSpace && latestSpace.key !== originalKey
  const keyChanged = !!space && key !== originalKey
  const exampleTask = space && snapshot.workspace.project?.tasks.find(task => task.spaceId === space.id)
  const exampleNumber = exampleTask?.number ?? 123
  const [description, setDescription] = useState(space?.description ?? '')
  const [visibility, setVisibility] = useState<Visibility>(space?.visibility ?? 'public')
  const [originalVisibility] = useState(space?.visibility)
  const supportsPurposes = snapshot.workspace.supportsSpacePurposeCatalog === true
  const [step, setStep] = useState<'purpose' | 'template' | 'details'>(space ? 'details' : supportsPurposes ? 'purpose' : 'template')
  const [purpose, setPurpose] = useState<SpacePurpose>()
  const [source, setSource] = useState<'default' | 'copy' | SpaceTemplate>('default')
  const [copyFrom, setCopyFrom] = useState('')
  const [setupDrafts, setSetupDrafts] = useState<Record<string, SpaceSetupDraft>>({})
  const [modeDialog, setModeDialog] = useState<{ selected?: IterationMode }>()
  const iterationTrigger = useRef<HTMLElement>(null)
  const focusSource = useRef(false)
  const createRequest = useRef<{ id: string; payload: string } | undefined>(undefined)
  const { pending, error, run, clearError } = useWorkspaceAction()
  const form = useRef<HTMLFormElement>(null)
  const copySpace = sources.find(item => item.id === copyFrom)
  const validSource = source !== 'copy' || !!copySpace
  const unavailableSource = source === 'copy' && ((!!copyFrom && !validSource) || isSpaceCopySourceError(error))
  const sourceError = sources.length ? t(spaceCopySourceUnavailable, 'The source space is unavailable. Choose another source.') : t('当前没有可复制的空间。可使用推荐配置。', 'No spaces can be copied. Use the recommended configuration.')
  const canConfigure = !space && snapshot.workspace.supportsSpaceTaskSetup === true
  const canChooseIterationMode = canConfigure && snapshot.workspace.supportsSpaceCreateIterationMode === true
  const setupKey = source === 'copy' ? `${purpose}:copy:${copyFrom}` : `${purpose}:${source}`
  const sourceConfig = source === 'copy'
    ? snapshot.workspace.project?.configs.find(config => config.spaceId === copyFrom) ?? defaultProjectConfig(copyFrom)
    : (() => { const config = snapshot.workspace.organizationTaskDefaults ?? defaultProjectConfig(''); return { ...config, statuses: config.statuses.filter(status => !status.requiresTypeBinding) } })()
  const availableTypes = enabledTaskTypes(sourceConfig).filter(type => taskStatusesForType(sourceConfig, type.id).length > 0)
  const recommended = supportsPurposes && purpose ? purposeChoices[purpose].taskTypes : source === 'product' ? ['feature', 'bug'] : []
  const recommendedTypes = availableTypes.filter(type => recommended.includes(type.id))
  const displayedTypes = source === 'copy' ? availableTypes : [
    ...recommended.flatMap(id => recommendedTypes.filter(type => type.id === id)),
    ...availableTypes.filter(type => !recommended.includes(type.id)),
  ]
  const sourceProject = snapshot.workspace.project
  const defaults: SpaceModuleSettings = {
    views: source === 'product' ? true : source === 'copy' && sourceProject && copyFrom ? isSpaceModuleEnabled(sourceProject, copyFrom, 'views') : sourceConfig.viewsEnabled ?? true,
    epics: source === 'product' ? false : source === 'copy' && sourceProject && copyFrom ? isSpaceModuleEnabled(sourceProject, copyFrom, 'epics') : sourceConfig.epicsEnabled ?? true,
    iterations: source === 'product' ? false : source === 'copy' && sourceProject && copyFrom ? isSpaceModuleEnabled(sourceProject, copyFrom, 'iterations') : sourceConfig.iterationEnabled ?? true,
    triage: source === 'product' ? false : source === 'copy' && sourceProject && copyFrom ? isSpaceModuleEnabled(sourceProject, copyFrom, 'triage') : sourceConfig.triageEnabled === true,
  }
  const draft = setupDrafts[setupKey] ?? { taskTypeIds: (source !== 'copy' && recommendedTypes.length ? recommendedTypes : availableTypes).map(type => type.id), modules: defaults }
  const selectedTypeIds = draft.taskTypeIds.filter(id => availableTypes.some(type => type.id === id))
  const validSetup = !canConfigure || (validSource && selectedTypeIds.length > 0)
  function changeSetup(next: SpaceSetupDraft) {
    setSetupDrafts(previous => ({ ...previous, [setupKey]: next }))
  }

  function recommendedSource(value: SpacePurpose): 'default' | SpaceTemplate {
    return supportsTemplates && (value === 'software' || value === 'product') ? 'product' : 'default'
  }

  function choosePurpose(value: SpacePurpose) {
    if (value !== purpose) setSource(recommendedSource(value))
    setPurpose(value)
    setStep('template')
  }

  function chooseSource(value: typeof source) {
    clearError()
    if (value === 'copy' && !copyFrom && sources.length) setCopyFrom(sources[0].id)
    setSource(value)
  }

  function chooseAnotherSource() {
    focusSource.current = true
    setStep('template')
    clearError()
  }

  function showIterationMode(trigger: HTMLElement | null) {
    iterationTrigger.current = trigger
    setModeDialog({ selected: draft.iterationMode ?? (draft.modules.iterations ? sourceConfig.iterationAutomation ? 'automatic' : 'manual' : undefined) })
  }

  function closeIterationMode() {
    setModeDialog(undefined)
    requestAnimationFrame(() => iterationTrigger.current?.focus())
  }

  useEffect(() => {
    const selector = confirmKey ? '[data-key-confirm-back]' : step === 'details' ? '[data-initial-focus]' : step === 'purpose' ? '[aria-pressed="true"]'
      : focusSource.current ? `[role="combobox"][aria-label="${t('来源空间', 'Source space')}"]:not(:disabled)` : '[role="radio"][aria-checked="true"]'
    const target = form.current?.querySelector<HTMLElement>(selector) ??
      form.current?.querySelector<HTMLElement>(step === 'purpose' ? '.space-purpose-grid button' : '[role="radio"]:not(:disabled)')
    focusSource.current = false
    target?.focus()
  }, [step, confirmKey])

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!validSource || unavailableSource || !validSetup || pending || modeDialog || step === 'purpose') return
    if (step === 'template') { setStep('details'); return }
    if (!name.trim() || !/^[A-Z0-9]{2,7}$/.test(key) || staleKey) return
    if (space && keyChanged && snapshot.workspace.supportsSpaceIdentifierChanges && !confirmKey) { setConfirmKey(true); clearError(); return }
    void run(async () => {
      const options = { name: name.trim(), key, description: description.trim(), visibility }
      if (space) {
        await api.workspaceCommand({ ...options, type: 'space.update', id: space.id,
          ...(snapshot.workspace.supportsSpaceIdentifierChanges ? { ifKey: originalKey } : {}),
          ...(snapshot.workspace.supportsSpaceVisibilitySettings ? { ifVisibility: originalVisibility } : {}),
          ...(snapshot.workspace.supportsSpaceIcons && icon !== undefined ? { icon } : {}) })
        close()
        return
      }
      const create = {
        ...options,
        ...(snapshot.workspace.supportsSpaceCreateIcon && icon !== undefined ? { icon } : {}),
        copyFrom: source === 'copy' ? copyFrom : undefined,
        template: source === 'product' ? source : undefined,
        purpose: supportsPurposes ? purpose : undefined,
        setup: canConfigure ? { taskTypeIds: selectedTypeIds, modules: draft.modules,
          iterationMode: canChooseIterationMode && draft.modules.iterations ? draft.iterationMode : undefined } : undefined,
      }
      const payload = JSON.stringify(create)
      if (canChooseIterationMode && createRequest.current?.payload !== payload) createRequest.current = { id: crypto.randomUUID(), payload }
      const result = await api.workspaceCommand({ type: 'space.create', ...create, requestId: canChooseIterationMode ? createRequest.current?.id : undefined }).catch(async failure => {
        if (source === 'copy' && isSpaceCopySourceError(formatError(failure))) await api.refreshWorkspace?.().catch(() => undefined)
        throw failure
      })
      if (!result.id) throw new Error(t('未收到空间创建确认。请重试。', 'Space creation was not confirmed. Please retry.'))
      saved?.(result.id, name.trim(), source === 'copy')
      close()
    })
  }
  return <><Modal title={space ? t('编辑空间', 'Edit space') : t('创建空间', 'Create space')} className="team-dialog-wide space-dialog" onClose={() => { if (!pending) close() }}>
    <form ref={form} className="team-form" onSubmit={submit}>
      {confirmKey && space ? <>
        <div className="space-key-confirm" aria-label={t('确认标识符变更', 'Confirm identifier change')}>
          <p>{t('更改标识符会更新此空间内任务的显示编号，包括已归档和回收站中的任务。原有任务链接仍可使用。', 'Changing the identifier updates displayed task numbers, including archived and trashed tasks. Existing links remain valid.')}</p>
          <p><strong>{t('编号示例', 'Example number')}</strong> <code>{exampleTask?.key ?? `${originalKey}-${exampleNumber}`}</code> → <code>{key}-{exampleNumber}</code></p>
          {staleKey && <p className="team-error" role="alert" data-feedback="error">{t('空间标识符已被其他人更改，请关闭并重新打开编辑。', 'The space identifier changed elsewhere. Close and reopen the editor.')}</p>}
          <TeamError error={error} />
          <div className="team-actions"><Button type="button" variant="outline" data-key-confirm-back disabled={pending} onClick={() => { setConfirmKey(false); clearError() }}>{t('返回修改', 'Back to edit')}</Button><Button type="submit" variant="primary" disabled={pending || staleKey}>{pending ? t('正在保存…', 'Saving…') : t('确认更改标识符', 'Confirm identifier change')}</Button></div>
        </div>
      </> : step === 'purpose' ? <>
        <div className="space-step-heading"><h3>{t('选择空间用途', 'Choose a space purpose')}</h3><p className="team-muted">{t('为这个空间推荐合适的任务类型。', 'Recommend task types for this space.')}</p></div>
        <div className="space-purpose-grid" role="group" aria-label={t('空间用途', 'Space purpose')}>{(Object.keys(purposeChoices) as SpacePurpose[]).map(value => {
          const { label, icon: Icon } = purposeChoices[value]
          return <Button key={value} type="button" variant="outline" aria-pressed={value === purpose} onClick={() => choosePurpose(value)}>
            <Icon size={20} aria-hidden="true" /><span>{t(label, englishPurposes[value])}</span>
          </Button>
        })}</div>
      </> : step === 'template' ? <>
        <h3 className={supportsPurposes ? 'space-step-heading' : undefined}>{supportsPurposes ? t('配置任务类型和模块', 'Configure task types and modules') : t('选择任务配置', 'Choose task configuration')}</h3>
        {supportsPurposes ? <RadioGroup aria-label={t('任务类型来源', 'Task type source')} value={source === 'copy' ? 'copy' : 'recommended'} className="space-source-choices"
          onValueChange={value => chooseSource(value === 'copy' ? 'copy' : recommendedSource(purpose ?? 'general'))}>
          <label className="team-checkbox"><RadioGroupItem value="recommended" />{t('推荐的任务类型', 'Recommended task types')}</label>
          {(sources.length > 0 || source === 'copy') && <label className="team-checkbox"><RadioGroupItem value="copy" disabled={!sources.length} />{t('从其他空间复制', 'Copy from another space')}</label>}
        </RadioGroup> : <RadioGroup aria-label={t('空间模板', 'Space template')} value={source} onValueChange={value => chooseSource(value as typeof source)} className="space-choice-grid">
          <SpaceChoice value="default" label={t('组织默认', 'Organization defaults')} description={t('沿用组织的任务类型、状态和默认设置。', 'Use organization task types, statuses and defaults.')} />
          {supportsTemplates && <SpaceChoice value="product" label={t('产品研发', 'Product development')} description={canConfigure ? t('推荐需求与缺陷类型，可自行调整模块。', 'Recommended features and bugs; modules can be adjusted.') : t('沿用组织默认，并开启分拣台与迭代规划。', 'Use organization defaults and enable triage and iteration planning.')} />}
          {!!sources.length && <SpaceChoice value="copy" label={t('复制现有空间', 'Copy existing space')} description={t('沿用指定空间的任务配置。', 'Use the selected space task configuration.')} />}
        </RadioGroup>}
        {source === 'copy' && <div className="space-wizard-field">
          <label htmlFor={sourceInputId}>{t('来源空间', 'Source space')}</label>
          <Combobox id={sourceInputId} label={t('来源空间', 'Source space')} value={copySpace?.id ?? ''}
            placeholder={t('选择来源空间', 'Select source space')} searchPlaceholder={t('搜索空间名称或标识符', 'Search space name or identifier')}
            aria-invalid={unavailableSource || undefined} aria-describedby={unavailableSource ? 'unavailable-space-copy-source' : undefined}
            className="space-copy-trigger" valueLeading={copySpace && <SpaceMark icon={copySpace.icon} visibility={copySpace.visibility} />}
            disabled={!sources.length || pending} onValueChange={id => { setCopyFrom(id); clearError() }}
            groups={[{ options: sources.map(item => ({
              value: item.id, label: item.name, leading: <SpaceMark icon={item.icon} visibility={item.visibility} />,
              description: item.visibility === 'private' ? t(`${item.key} · 私有`, `${item.key} · Private`) : item.key,
            })) }]} />
        </div>}
        {unavailableSource && <p id="unavailable-space-copy-source" className="space-copy-recovery" role="alert" data-feedback="error">
          {sourceError}
        </p>}
        {canConfigure && validSource && !unavailableSource && <>
          <fieldset className="space-setup-group"><legend>{t('任务类型', 'Task types')}</legend>
            <p className="team-muted">{t('选择新空间启用的任务类型。至少保留一项。', 'Choose task types for the new space. Select at least one.')}</p>
            <div className="space-setup-grid">{displayedTypes.map(type => <SpaceTaskTypeChoice key={type.id} type={type} checked={selectedTypeIds.includes(type.id)}
              onChange={enabled => changeSetup({ ...draft, taskTypeIds: enabled ? [...selectedTypeIds, type.id] : selectedTypeIds.filter(id => id !== type.id) })} />)}</div>
            {!availableTypes.length && <p className="team-error" role="alert" data-feedback="error">{t('当前配置没有可用的任务类型。', 'No task types are available in this configuration.')}</p>}
            {availableTypes.length > 0 && !selectedTypeIds.length && <p className="team-error" role="alert" data-feedback="error">{t('请至少选择一种任务类型。', 'Select at least one task type.')}</p>}
          </fieldset>
          <fieldset className="space-setup-group"><legend>{t('功能模块', 'Modules')}</legend>
            <div className="space-setup-grid"><label className="space-setup-choice"><span><ListTodo size={15} aria-hidden="true" />{t('任务', 'Tasks')}</span><Checkbox size="sm" aria-label={t('任务（必需）', 'Tasks (required)')} checked disabled /></label>
              {spaceModuleLabels.map(([id, label, Icon]) => <label className="space-setup-choice" key={id}><span><Icon size={15} aria-hidden="true" />{t(label, ({ views: 'Views', iterations: 'Iterations', epics: 'Epics', triage: 'Triage' } as Record<string, string>)[id])}</span><Checkbox size="sm" aria-label={t(`启用${label}`, `Enable ${{ views: 'views', iterations: 'iterations', epics: 'epics', triage: 'triage' }[id]}`)} checked={draft.modules[id] === true}
                onCheckedChange={checked => {
                  if (id === 'iterations' && canChooseIterationMode && checked === true) showIterationMode(form.current?.querySelector(`[aria-label="${t('启用迭代', 'Enable iterations')}"]`) ?? null)
                  else changeSetup({ ...draft, modules: { ...draft.modules, [id]: checked === true } })
                }} /></label>)}
            </div>
            {canChooseIterationMode && draft.modules.iterations && <div className="space-iteration-summary">
              <span>{t('迭代模式', 'Iteration mode')} <strong>{t(iterationModeLabels[draft.iterationMode ?? (sourceConfig.iterationAutomation ? 'automatic' : 'manual')], draft.iterationMode === 'automatic' || (!draft.iterationMode && sourceConfig.iterationAutomation) ? 'Automatic' : 'Manual')}</strong></span>
              <Button type="button" size="sm" variant="outline" onClick={event => showIterationMode(event.currentTarget)}>{t('更改模式', 'Change mode')}</Button>
            </div>}
            <p className="team-muted">{t('创建后可在空间设置中调整。', 'You can change this in space settings after creation.')}</p>
          </fieldset>
        </>}
      </> : <>
        {!space && <h3 className={supportsPurposes ? 'space-step-heading' : undefined}>{t('填写空间信息', 'Space details')}</h3>}
        {source === 'copy' && copySpace && <p className="space-copy-summary">
          <SpaceMark icon={copySpace.icon} visibility={copySpace.visibility} />{t('复制自', 'Copied from')} <strong>{copySpace.name}</strong><span>{copySpace.key}</span>
        </p>}
        <fieldset disabled={pending}>
          {space && snapshot.workspace.supportsSpaceIcons && <div className="space-icon-setting"><span>{t('空间图标', 'Space icon')}</span>
            <SpaceIconPicker icon={icon} visibility={visibility} disabled={pending} onChange={setIcon} /></div>}
          <div className="space-wizard-field">
            <label htmlFor={nameInputId}>{t('空间名称', 'Space name')}</label>
            <div className="space-counted-input">
              {!space && snapshot.workspace.supportsSpaceCreateIcon && <SpaceIconPicker icon={icon} visibility={visibility} compact disabled={pending} onChange={setIcon} />}
              <Input id={nameInputId} data-initial-focus required maxLength={32} aria-label={t('空间名称', 'Space name')}
                placeholder={t('例如，产品研发', 'For example, Product development')} value={name} onChange={event => setName(event.target.value)} />
              <small aria-hidden="true">{name.length}/32</small>
            </div>
          </div>
          <label>{t('标识符', 'Identifier')}<span className="space-counted-input"><Input required minLength={2} maxLength={7} pattern="[A-Za-z0-9]{2,7}" aria-label={t('标识符', 'Identifier')} placeholder="ENG"
            value={key} disabled={!!space && !snapshot.workspace.supportsSpaceIdentifierChanges} onChange={event => { setKey(event.target.value.toUpperCase()); clearError() }} /><small aria-hidden="true">{key.length}/7</small></span>
            <span className="team-muted">{t('用于任务编号，例如 ENG-123。输入 2 至 7 位字母或数字。', 'Used in task numbers, such as ENG-123. Enter 2–7 letters or digits. ')}{space && !snapshot.workspace.supportsSpaceIdentifierChanges ? t('当前团队服务不支持更改标识符。', 'This team service does not support changing identifiers.') : ''}</span></label>
          {staleKey && <p className="team-error" role="alert" data-feedback="error">{t('空间标识符已被其他人更改，请关闭并重新打开编辑。', 'The space identifier changed elsewhere. Close and reopen the editor.')}</p>}
          <fieldset><legend>{t('空间访问权限', 'Space access')}</legend>
            <RadioGroup aria-label={t('空间访问权限', 'Space access')} value={visibility} disabled={!!space && space.role !== 'admin'}
              onValueChange={value => setVisibility(value as Visibility)} className="space-choice-grid space-visibility-choices">
              <SpaceChoice value="public" label={t('组织内公开', 'Public to organization')} description={t('组织成员可以找到并加入此空间。', 'Organization members can find and join this space.')} />
              <SpaceChoice value="private" label={t('私有', 'Private')} description={t('限空间成员访问。', 'Only space members can access.')} />
            </RadioGroup>
          </fieldset>
          <label>{t('简介（选填）', 'Description (optional)')}<Textarea rows={2} maxLength={240} value={description} onChange={event => setDescription(event.target.value)} /></label>
        </fieldset>
        {unavailableSource && <div className="space-copy-recovery">
          <p role="alert" data-feedback="error">{sourceError}</p>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={chooseAnotherSource}>{t('重新选择来源', 'Choose another source')}</Button>
        </div>}
        {!unavailableSource && <TeamError error={error} />}
      </>}
      {!confirmKey && step !== 'purpose' && <div className="team-actions space-dialog-actions">
        {!space && (step === 'details' || supportsPurposes) && <Button type="button" variant="ghost"
          onClick={() => setStep(step === 'details' ? 'template' : 'purpose')} disabled={pending}><ArrowLeft size={15} aria-hidden="true" />{t('返回', 'Back')}</Button>}
        <Button type="submit" variant="primary" disabled={pending || staleKey || !validSource || unavailableSource || !validSetup || (step === 'details' && (!name.trim() || !/^[A-Z0-9]{2,7}$/.test(key)))}>
          {step === 'template' ? t('继续', 'Continue') : space ? t('保存修改', 'Save changes') : pending ? t('正在创建…', 'Creating…') : t('创建空间', 'Create space')}
        </Button>
      </div>}
    </form>
  </Modal>{modeDialog && <Modal title={t('迭代模式', 'Iteration mode')} className="space-dialog space-iteration-dialog" onClose={closeIterationMode}>
    <div className="team-form"><p className="team-muted">{t('选择此空间如何创建和维护迭代。', 'Choose how iterations are created and maintained.')}</p>
      <RadioGroup aria-label={t('迭代模式', 'Iteration mode')} value={modeDialog.selected ?? ''} className="space-choice-grid"
        onValueChange={value => setModeDialog({ selected: value as IterationMode })}>
        <SpaceChoice value="manual" label={t(iterationModeLabels.manual, 'Manual')} description={t('由空间成员创建、启动和完成迭代。', 'Space members create, start and complete iterations.')} initialFocus={modeDialog.selected !== 'automatic'} />
        <SpaceChoice value="automatic" label={t(iterationModeLabels.automatic, 'Automatic')} description={t('按周期创建后续迭代，并结转未完成的任务。', 'Create iterations periodically and carry over unfinished tasks.')} initialFocus={modeDialog.selected === 'automatic'} />
      </RadioGroup>
      <div className="team-actions">
        <Button type="button" variant="outline" onClick={closeIterationMode}>{t('取消', 'Cancel')}</Button>
        <Button type="button" variant="primary" disabled={!modeDialog.selected} onClick={() => {
          if (!modeDialog.selected) return
          changeSetup({ ...draft, modules: { ...draft.modules, iterations: true }, iterationMode: modeDialog.selected })
          closeIterationMode()
        }}>{t('确定', 'Confirm')}</Button>
      </div>
    </div>
  </Modal>}</>
}

const spaceModuleLabels = [['views', '视图', Layers], ['iterations', '迭代', CalendarDays], ['epics', '专项', Box], ['triage', '分拣台', ArrowLeftRight]] as const satisfies readonly (readonly [SpaceModule, string, typeof Layers])[]

function SpaceChoice({ value, label, description, initialFocus }: { value: string; label: string; description: string; initialFocus?: boolean }) {
  return <label className="space-choice">
    <span><strong>{label}</strong><small>{description}</small></span>
    <RadioGroupItem value={value} aria-label={label} data-initial-focus={initialFocus || undefined} />
  </label>
}

export function OrganizationSettings({ api, snapshot }: WorkspaceProps) {
  const { t } = useUiLanguage()
  const org = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  if (!org) return <TeamPage title={t('组织', 'Organization')}><p className="team-empty">{t('创建组织或使用邀请码加入。', 'Create an organization or join with an invitation.')}</p></TeamPage>
  return <OrganizationDetails key={org.id} api={api} snapshot={snapshot} organization={org} />
}

function OrganizationDetails({ api, snapshot, organization }: WorkspaceProps & { organization: Snapshot['workspace']['organizations'][number] }) {
  const { t } = useUiLanguage()
  const [name, setName] = useState(organization.name)
  const [description, setDescription] = useState(organization.description)
  const [defaultPriority, setDefaultPriority] = useState<TaskPriority>(snapshot.workspace.organizationTaskDefaults?.defaultPriority ?? 'none')
  const [priorityLevels, setPriorityLevels] = useState<4 | 5>(snapshot.workspace.organizationTaskDefaults?.priorityLevels ?? 4)
  const [confirmLeave, setConfirmLeave] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteName, setDeleteName] = useState('')
  const deleteAction = useWorkspaceAction()
  const deleteTrigger = useRef<HTMLButtonElement>(null)
  const [linkCopied, setLinkCopied] = useState(false)
  const leaveTrigger = useRef<HTMLButtonElement>(null)
  const { pending, error, run } = useWorkspaceAction()
  const manager = organization.role === 'admin' || organization.role === 'owner'
  const lastOwner = organization.role === 'owner' && !snapshot.workspace.members.some(member => member.role === 'owner' && member.id !== snapshot.account.current?.id)
  const closeDelete = () => { if (!deleteAction.pending) { setConfirmDelete(false); setDeleteName(''); deleteAction.clearError(); requestAnimationFrame(() => deleteTrigger.current?.focus()) } }
  const closeLeave = () => { if (!pending) { setConfirmLeave(false); requestAnimationFrame(() => leaveTrigger.current?.focus()) } }
  return <TeamPage title={t('组织设置', 'Organization settings')}>
    <p className="team-page-description">{t('管理组织资料、任务默认值和你的成员身份。', 'Manage organization details, task defaults, and membership.')}</p>
    <form className="organization-settings" onSubmit={event => {
      event.preventDefault()
      void run(() => api.workspaceCommand({ type: 'organization.update', name, description, defaultPriority, priorityLevels }))
    }}>
      <section aria-labelledby="organization-basics-heading"><h2 id="organization-basics-heading">{t('基本信息', 'Basic information')}</h2>
        <div className="team-card organization-settings-card organization-basics-card"><fieldset disabled={pending || !manager}>
          <label className="organization-settings-row"><span><strong>{t('组织名称', 'Organization name')}</strong><small>{t('显示在组织切换器和页面中。', 'Shown in the organization switcher and pages.')}</small></span><Input required maxLength={48} value={name} onChange={event => setName(event.target.value)} /></label>
          <label className="organization-settings-row"><span><strong>{t('简介', 'Description')}</strong><small>{t('介绍这个组织的用途。', 'Describe the purpose of this organization.')}</small></span><Textarea value={description} onChange={event => setDescription(event.target.value)} rows={2} maxLength={240} /></label>
        </fieldset>
        {snapshot.workspace.supportsOrganizationBrand && <OrganizationBrandSettings api={api} snapshot={snapshot} organization={organization} disabled={pending || !manager} />}</div>
      </section>
      <section aria-labelledby="organization-defaults-heading"><h2 id="organization-defaults-heading">{t('任务默认设置', 'Task defaults')}</h2>
        <fieldset className="team-card organization-settings-card" disabled={pending || !manager}>
          <label className="organization-settings-row"><span><strong>{t('任务优先级级数', 'Task priority levels')}</strong><small>{t('选择四级或包含最低优先级的五级。', 'Choose four levels or five including lowest.')}</small></span><Select value={priorityLevels} onChange={event => { const levels = Number(event.target.value) as 4 | 5; setPriorityLevels(levels); if (levels === 4 && defaultPriority === 'lowest') setDefaultPriority('none') }}><option value={4}>{t('4 级', '4 levels')}</option><option value={5}>{t('5 级（包含最低）', '5 levels (including lowest)')}</option></Select></label>
          <label className="organization-settings-row"><span><strong>{t('新任务默认优先级', 'Default priority for new tasks')}</strong><small>{t('明确指定的优先级优先，已有任务保持原值。', 'Explicit priority takes precedence; existing tasks are unchanged.')}</small></span><Select value={defaultPriority} onChange={event => setDefaultPriority(event.target.value as TaskPriority)}>{taskPriorityOptions(priorityLevels).map(([id, label]) => <option key={id} value={id}>{t(label, ({ none: 'None', urgent: 'Urgent', high: 'High', medium: 'Medium', low: 'Low', lowest: 'Lowest' } as Record<string, string>)[id] ?? label)}</option>)}</Select></label>
        </fieldset>
      </section>
      {manager && <div className="team-actions"><Button className="team-primary" disabled={pending}>{t('保存修改', 'Save changes')}</Button></div>}
    </form>
    {snapshot.workspace.supportsOrganizationDefaultLanguage && <div className="organization-settings"><OrgDefaultLanguage api={api} organization={organization} /></div>}
    {!snapshot.workspace.supportsOrganizationBrand && (organization.id === 'device-team' ? !snapshot.account.server : !!(snapshot.account.server && teamServiceOrigin(snapshot.account.server))) && <section className="organization-link" aria-labelledby="organization-link-heading"><h2 id="organization-link-heading">{t('组织链接', 'Organization link')}</h2>
      <div className="team-card team-row"><div><strong>{t('在 CrewMesh 中打开组织', 'Open organization in CrewMesh')}</strong><small>{t('仅已加入组织的成员可以访问。', 'Only organization members can access it.')}</small></div><Button type="button" variant="outline" onClick={() => void run(async () => { await api.copyText(formatOrganizationDeepLink({ kind: 'organization', organizationId: organization.id, ...(snapshot.account.server ? { server: snapshot.account.server } : {}) })); setLinkCopied(true) })}>{linkCopied ? t('已复制', 'Copied') : t('复制链接', 'Copy link')}</Button></div>
    </section>}
    <section className="organization-danger" aria-labelledby="organization-danger-heading"><h2 id="organization-danger-heading">{t('危险操作', 'Danger zone')}</h2>
      <div className="team-card organization-danger-card">
        <div className="team-row"><div><strong>{t('退出组织', 'Leave organization')}</strong><small>{lastOwner ? t('组织需要至少一位所有者，最后一位所有者不能退出。', 'An organization needs at least one owner; the last owner cannot leave.') : t('退出后将失去组织及其空间的访问权限。', 'You will lose access to the organization and its spaces.')}</small></div>
          <Button ref={leaveTrigger} type="button" className="secondary-button team-danger" disabled={pending || snapshot.busy || lastOwner} onClick={() => setConfirmLeave(true)}>{t('退出组织', 'Leave organization')}</Button></div>
        {snapshot.workspace.supportsOrganizationDeletion && organization.role === 'owner' && <div className="team-row"><div><strong>{t('删除组织', 'Delete organization')}</strong><small>{t('永久删除此组织内的数据。个人账号会保留。', 'Permanently delete organization data. Personal accounts remain.')}</small></div>
          <Button ref={deleteTrigger} type="button" variant="destructive" disabled={pending || deleteAction.pending || snapshot.busy} onClick={() => { deleteAction.clearError(); setDeleteName(''); setConfirmDelete(true) }}>{t('删除组织', 'Delete organization')}</Button></div>}
      </div>
    </section>
    {confirmDelete && <Modal title={t('删除组织', 'Delete organization')} onClose={closeDelete}>
      <form className="team-form" onSubmit={event => { event.preventDefault(); if (deleteAction.pending || deleteName !== organization.name) return
        void deleteAction.run(async () => { await api.workspaceCommand({ type: 'organization.delete', id: organization.id, name: deleteName }); setConfirmDelete(false) }) }}>
        <p>{t(`「${organization.name}」内的空间、任务、会话和文档都会删除，操作无法撤销。个人账号、本机工作目录和外部系统中的数据会保留。`, `Spaces, tasks, conversations and documents in ${organization.name} will be permanently deleted. Personal accounts, local work directories and external data remain.`)}</p>
        <label>{t('输入组织名称以确认', 'Enter organization name to confirm')}<Input data-initial-focus aria-label={t('输入组织名称以确认', 'Enter organization name to confirm')} value={deleteName} disabled={deleteAction.pending} onChange={event => setDeleteName(event.target.value)} autoComplete="off" /></label>
        <TeamError error={deleteAction.error} />
        <div className="team-actions"><Button type="button" variant="outline" disabled={deleteAction.pending} onClick={closeDelete}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" variant="destructive" disabled={deleteAction.pending || deleteName !== organization.name}>{deleteAction.pending ? t('正在删除…', 'Deleting…') : t('确认删除组织', 'Confirm deletion')}</Button></div>
      </form>
    </Modal>}
    {!confirmLeave && <TeamError error={error} />}
    {confirmLeave && <Modal title={t('退出组织', 'Leave organization')} onClose={closeLeave}>
      <div className="team-form"><p>{t(`退出「${organization.name}」后，你将失去该组织及其空间的访问权限。需要重新邀请才能加入。`, `Leaving ${organization.name} removes your access to the organization and its spaces. You will need a new invitation to rejoin.`)}</p>
        <TeamError error={error} />
        <div className="team-actions"><Button type="button" data-initial-focus className="secondary-button" disabled={pending} onClick={closeLeave}>{t('取消', 'Cancel')}</Button>
          <Button type="button" variant="destructive" disabled={pending} onClick={() => void run(async () => { await api.workspaceCommand({ type: 'organization.leave' }); setConfirmLeave(false) })}>{t('确认退出', 'Confirm leaving')}</Button></div>
      </div>
    </Modal>}
  </TeamPage>
}

export function ProfileSettings({ api, snapshot }: WorkspaceProps) {
  const { t } = useUiLanguage()
  const account = snapshot.account.current!
  const [name, setName] = useState(account.name)
  const [bio, setBio] = useState(account.bio)
  const [preview, setPreview] = useState<string | null | undefined>()
  const [avatarError, setAvatarError] = useState('')
  const [reading, setReading] = useState(false)
  const [avatarNotice, setAvatarNotice] = useState('')
  const [expectedRevision, setExpectedRevision] = useState(account.avatarRevision ?? null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [bindingEmail, setBindingEmail] = useState(false)
  const [deletionPreview, setDeletionPreview] = useState<WorkspaceResult['accountDeletion']>()
  const [confirmation, setConfirmation] = useState('')
  const [password, setPassword] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const actor = useRef(account.id)
  const deletionGeneration = useRef(0)
  actor.current = account.id
  const action = useWorkspaceAction()
  const avatarAction = useWorkspaceAction()
  const deletion = useWorkspaceAction()
  const deletionCheck = useWorkspaceAction()
  const deletionInfo = snapshot.workspace.accountDeletion
  const confirmationPhrase = t('注销账号', 'DELETE')
  const changedElsewhere = (account.avatarRevision ?? null) !== expectedRevision
  const avatarBusy = avatarAction.pending || reading
  useEffect(() => { setName(account.name); setBio(account.bio); setPreview(undefined); setExpectedRevision(account.avatarRevision ?? null); setAvatarError(''); setAvatarNotice(''); setConfirmDelete(false); setBindingEmail(false); setDeletionPreview(undefined); deletionGeneration.current++; setConfirmation(''); setPassword('') }, [account.id])
  useEffect(() => { if (preview === undefined && !avatarAction.pending) setExpectedRevision(account.avatarRevision ?? null) }, [account.avatarRevision, preview, avatarAction.pending])
  function reloadAvatar() { setPreview(undefined); setExpectedRevision(account.avatarRevision ?? null); setAvatarError(''); setAvatarNotice(''); avatarAction.clearError() }
  async function chooseAvatar(selected: File) {
    const selectedActor = account.id
    setReading(true); setAvatarError(''); setAvatarNotice(''); avatarAction.clearError()
    try { const image = await normalizeProfileAvatar(selected); if (actor.current === selectedActor) setPreview(image) }
    catch (reason) { if (actor.current === selectedActor) setAvatarError(formatError(reason)) }
    finally { if (actor.current === selectedActor) setReading(false) }
  }
  function saveAvatar() {
    if (preview === undefined || changedElsewhere || avatarBusy) return
    void avatarAction.run(async () => {
      await api.workspaceCommand({ type: 'profile.avatar.set', image: preview, ifRevision: expectedRevision, ifActorId: account.id })
      const refreshed = await api.snapshot()
      if (actor.current !== account.id) return
      setExpectedRevision(refreshed.account.current?.avatarRevision ?? null)
      setPreview(undefined); setAvatarNotice(preview === null ? t('头像已移除。', 'Photo removed.') : t('头像已保存。', 'Photo saved.'))
    })
  }
  function closeDelete() { if (!deletion.pending) { deletionGeneration.current++; setConfirmDelete(false); setDeletionPreview(undefined); setConfirmation(''); setPassword(''); deletion.clearError(); deletionCheck.clearError() } }
  function loadDeletionPreview() {
    setDeletionPreview(undefined)
    const generation = ++deletionGeneration.current
    void deletionCheck.run(async () => {
      const result = await api.workspaceCommand({ type: 'profile.deletionPreview', ifActorId: account.id })
      if (!result.accountDeletion) throw new Error(t('无法读取注销条件。', 'Could not load account deletion requirements.'))
      if (actor.current === account.id && deletionGeneration.current === generation) setDeletionPreview(result.accountDeletion)
    })
  }
  function openDelete() { setConfirmDelete(true); loadDeletionPreview() }
  return <TeamPage title={t('个人资料', 'Profile')}>
    {snapshot.workspace.supportsProfileAvatars && <section className="team-card team-form" aria-label={t('个人头像', 'Profile photo')}>
      <div className="profile-avatar-row">
        {typeof preview === 'string' ? <img className="profile-avatar-preview" src={preview} alt={t('头像预览', 'Photo preview')} /> : preview === null ? <span className="profile-avatar" style={{ width: 64, height: 64 }} aria-hidden="true">{Array.from(account.name.trim())[0] || '?'}</span> : <AccountAvatar api={api} snapshot={snapshot} person={account} size={64} />}
        <div><strong>{t('个人头像', 'Profile photo')}</strong><p>{t('选择 PNG、JPEG 或 WebP，最大 5 MB；图片将居中裁成正方形。', 'Choose a PNG, JPEG, or WebP up to 5 MB. It will be center-cropped to a square.')}</p></div>
        <div className="profile-avatar-actions">
          <Button type="button" variant="outline" disabled={avatarBusy} onClick={() => file.current?.click()}>{account.avatarRevision || typeof preview === 'string' ? t('更换头像', 'Change photo') : t('选择头像', 'Choose photo')}</Button>
          {(account.avatarRevision || typeof preview === 'string') && <Button type="button" variant="ghost" disabled={avatarBusy} onClick={() => { setPreview(null); setAvatarError(''); setAvatarNotice(''); avatarAction.clearError() }}>{t('移除头像', 'Remove photo')}</Button>}
        </div>
        <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" disabled={avatarBusy} onChange={event => { const selected = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (selected) void chooseAvatar(selected) }} />
      </div>
      {changedElsewhere && <p className="team-error" role="alert" data-feedback="error">{t('头像已在其他位置更改，请重新载入后再修改。', 'The photo changed elsewhere. Reload it before editing.')}</p>}
      {avatarError && <p className="team-error" role="alert" data-feedback="error">{avatarError}</p>}<TeamError error={avatarAction.error} />
      {avatarNotice && <FeedbackNotice message={avatarNotice} />}
      {(preview !== undefined || changedElsewhere) && <div className="team-actions">{changedElsewhere ? <Button type="button" variant="outline" onClick={reloadAvatar}>{t('重新载入头像', 'Reload photo')}</Button> : <><Button type="button" variant="outline" disabled={avatarBusy} onClick={reloadAvatar}>{t('取消', 'Cancel')}</Button><Button type="button" variant="primary" disabled={avatarBusy} onClick={saveAvatar}>{t('保存头像', 'Save photo')}</Button></>}</div>}
    </section>}
    <form className="team-card team-form" onSubmit={event => { event.preventDefault(); void action.run(() => api.workspaceCommand({ type: 'profile.update', name, bio })) }}>
      <fieldset disabled={action.pending}>
        <label>{t('姓名', 'Name')}<Input required maxLength={48} value={name} onChange={event => setName(event.target.value)} /></label>
        {account.email ? <label>{t('登录邮箱', 'Sign-in email')}<Input readOnly value={account.email} /></label> : <div className="profile-login-email"><div><strong>{t('登录邮箱', 'Sign-in email')}</strong><p className="team-muted">{!snapshot.account.server ? t('当前本机账号没有登录邮箱。', 'This local account has no sign-in email.') : !snapshot.workspace.loginEmailBinding ? t('当前团队服务不支持绑定登录邮箱。', 'This team service does not support binding a sign-in email.') : !snapshot.workspace.loginEmailBinding.available && !snapshot.workspace.loginEmailBinding.challenge ? t('团队服务尚未配置邮件发送，请联系管理员。', 'The team service has not configured email delivery. Contact an administrator.') : t('绑定邮箱并设置密码后可用于登录。', 'Bind an email and set a password to sign in.')}</p></div>{!!snapshot.account.server && <Button type="button" variant="outline" size="sm" disabled={!snapshot.workspace.loginEmailBinding?.available && !snapshot.workspace.loginEmailBinding?.challenge} onClick={() => setBindingEmail(true)}>{t('绑定邮箱', 'Bind email')}</Button>}</div>}
        <label>{t('简介', 'Bio')}<Textarea value={bio} onChange={event => setBio(event.target.value)} rows={2} maxLength={240} /></label>
      </fieldset>
      <TeamError error={action.error} />
      <div className="team-actions"><Button className="team-primary" disabled={action.pending}>{t('保存资料', 'Save profile')}</Button></div>
    </form>
    {bindingEmail && !account.email && snapshot.workspace.loginEmailBinding && <LoginEmailBindingDialog key={account.id} api={api} accountId={account.id} binding={snapshot.workspace.loginEmailBinding} close={() => setBindingEmail(false)} />}
    {deletionInfo && <section className="profile-danger" aria-labelledby="profile-danger-title"><h2 id="profile-danger-title" className="team-subheading">{t('危险区', 'Danger zone')}</h2><div className="team-card team-row"><div><strong>{t('注销账号', 'Delete account')}</strong><span data-feedback="warning">{t('永久删除账号及个人资料，并退出组织。此操作无法撤销。', 'Permanently delete your account and personal data, and leave organizations. This cannot be undone.')}</span></div><Button type="button" variant="destructive" disabled={snapshot.busy || deletion.pending || deletionCheck.pending} onClick={openDelete}>{t('注销账号', 'Delete account')}</Button></div></section>}
    {confirmDelete && deletionInfo && <Modal title={t('注销账号', 'Delete account')} onClose={closeDelete}>
      <form className="team-form" onSubmit={event => { event.preventDefault(); if (!deletionPreview || confirmation !== confirmationPhrase || deletionPreview.ownerBlockers?.length || deletion.pending || (deletionPreview.requiresPassword && !password)) return
        void deletion.run(async () => { await api.accountCommand({ type: 'delete', confirmation: '注销账号', ...(deletionPreview.requiresPassword ? { password } : {}), ifActorId: account.id }); setConfirmDelete(false) }) }}>
        <p>{t('注销会永久删除账号、你的私有资料及仅有你一人的组织及其内容，并撤销登录和访问令牌。共同成员可继续查看保留的共享历史。此操作无法撤销。', 'This permanently deletes your account, private data, and organizations containing only you, and revokes sessions and access tokens. Other members can still see retained shared history. This cannot be undone.')}</p>
        {deletionCheck.pending && <p role="status" data-feedback="info">{t('正在检查账号注销条件…', 'Checking account deletion requirements…')}</p>}
        {deletionCheck.error && <div><TeamError error={deletionCheck.error} /><Button type="button" variant="outline" size="sm" onClick={loadDeletionPreview}>{t('重试检查', 'Retry check')}</Button></div>}
        {!!deletionPreview?.ownerBlockers?.length && <div className="team-error" role="alert" data-feedback="error"><p>{t('请先处理以下组织或资源的所有权：', 'Resolve ownership of these organizations or resources first:')}</p><ul>{deletionPreview.ownerBlockers.map(item => <li key={item.id}>{item.name}{item.reason ? ` · ${item.reason}` : ''}</li>)}</ul></div>}
        <label>{t('输入“注销账号”以确认', 'Enter DELETE to confirm')}<Input data-initial-focus aria-label={t('输入注销账号以确认', 'Enter DELETE to confirm')} value={confirmation} disabled={deletion.pending} onChange={event => setConfirmation(event.target.value)} autoComplete="off" /></label>
        {deletionPreview?.requiresPassword && <label>{t('账号密码', 'Account password')}<Input type="password" autoComplete="current-password" value={password} disabled={deletion.pending} onChange={event => setPassword(event.target.value)} /></label>}
        <TeamError error={deletion.error} /><div className="team-actions"><Button type="button" variant="outline" disabled={deletion.pending} onClick={closeDelete}>{t('取消', 'Cancel')}</Button><Button type="submit" variant="destructive" disabled={deletion.pending || deletionCheck.pending || !deletionPreview || confirmation !== confirmationPhrase || !!deletionPreview.ownerBlockers?.length || deletionPreview.requiresPassword && !password}>{t('确认注销', 'Confirm deletion')}</Button></div>
      </form>
    </Modal>}
  </TeamPage>
}

function LoginEmailBindingDialog({ api, accountId, binding, close }: {
  api: AssistantApi; accountId: string; binding: NonNullable<Snapshot['workspace']['loginEmailBinding']>; close: () => void
}) {
  const { t, language } = useUiLanguage()
  const [email, setEmail] = useState(binding.challenge?.email ?? '')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [localBinding, setLocalBinding] = useState(binding)
  const [operation, setOperation] = useState<'send' | 'bind'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [now, setNow] = useState(Date.now())
  const alive = useRef(true)
  const working = useRef<'send' | 'bind'>(undefined)
  const codeInput = useRef<HTMLInputElement>(null)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  useEffect(() => { setLocalBinding(binding) }, [binding])
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const challenge = localBinding.challenge
  const matchesEmail = !!challenge && challenge.email.toLowerCase() === email.trim().toLowerCase()
  const active = !!challenge && challenge.expiresAt > now && matchesEmail
  const pending = operation !== undefined
  const wait = Math.max(0, Math.ceil(((localBinding.nextRequestAt ?? 0) - now) / 1000))
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) && email.trim().length <= 254
  const validPassword = password.length >= 8 && password.length <= 256 && password === confirmPassword
  useEffect(() => { if (active) codeInput.current?.focus() }, [active, challenge?.id])
  async function requestCode() {
    if (working.current || !validEmail || wait || !localBinding.available) return
    working.current = 'send'; setOperation('send'); setError(''); setNotice('')
    try {
      const result = await api.workspaceCommand({ type: 'profile.loginEmail.requestCode', ifActorId: accountId, email: email.trim() })
      if (!alive.current) return
      if (result.loginEmailBinding) setLocalBinding(result.loginEmailBinding)
      setCode(''); setNow(Date.now())
      setNotice(result.delivery === 'accepted' ? t('验证码邮件已交由发件服务。', 'The verification email was accepted for delivery.') : result.delivery === 'uncertain' ? t('邮件是否送达暂未确认。请检查收件箱，或稍后重发。', 'Delivery could not be confirmed. Check your inbox or resend later.') : t('邮件暂未发送，请稍后重试。', 'The email was not sent. Try again later.'))
    } catch (reason) { if (alive.current) setError(formatError(reason)) }
    finally { working.current = undefined; if (alive.current) setOperation(undefined) }
  }
  async function confirm() {
    if (working.current || !active || !challenge || !/^\d{6}$/.test(code) || !validPassword) return
    working.current = 'bind'; setOperation('bind'); setError(''); setNotice('')
    try {
      await api.workspaceCommand({ type: 'profile.loginEmail.confirm', ifActorId: accountId, ifChallengeId: challenge.id, code, password })
      if (alive.current) { setPassword(''); setConfirmPassword(''); close() }
    } catch (reason) { if (alive.current) setError(formatError(reason)) }
    finally { working.current = undefined; if (alive.current) setOperation(undefined) }
  }
  return <Modal title={t('绑定登录邮箱', 'Bind sign-in email')} className="login-email-binding-dialog" onClose={() => { if (working.current !== 'bind') close() }}>
    <form className="team-form" onSubmit={event => { event.preventDefault(); void (active ? confirm() : requestCode()) }}>
      <p>{t('验证邮箱并设置密码后，可使用邮箱和密码登录当前账号。', 'Verify your email and set a password to sign in to this account.')}</p>
      <label>{t('登录邮箱', 'Sign-in email')}<Input data-initial-focus={!active || undefined} type="email" aria-label={t('登录邮箱', 'Sign-in email')} autoComplete="email" maxLength={254} value={email} disabled={pending} onChange={event => { setEmail(event.target.value); setError(''); setNotice('') }} /></label>
      {!localBinding.available && <p className="team-muted">{t('团队服务尚未配置邮件发送，请联系管理员。', 'The team service has not configured email delivery. Contact an administrator.')}</p>}
      <Button type={active ? 'button' : 'submit'} variant="outline" size="sm" disabled={pending || !validEmail || wait > 0 || !localBinding.available} onClick={active ? () => void requestCode() : undefined}>{wait > 0 ? t(`${wait} 秒后可重发`, `Resend in ${wait}s`) : challenge ? t('重新发送验证码', 'Resend code') : t('发送验证码', 'Send code')}</Button>
      <div className="login-email-binding-status" role="status" data-feedback="warning">
        {challenge && <p className="team-muted">{t(`验证码发往 ${challenge.email}。`, `Code for ${challenge.email}. `)}{challenge.expiresAt <= now ? t('验证码已过期，请重新发送。', 'The code expired. Please resend it.') : !matchesEmail ? t('邮箱已更改，请为新邮箱发送验证码。', 'Email changed. Send a code to the new address.') : t(`有效期至 ${new Date(challenge.expiresAt).toLocaleTimeString(language)}`, `Expires at ${new Date(challenge.expiresAt).toLocaleTimeString(language)}`)}</p>}
        {(notice || challenge?.delivery === 'uncertain' || challenge?.delivery === 'unavailable') && <p>{notice || (challenge?.delivery === 'uncertain' ? t('邮件是否送达暂未确认。请检查收件箱，或稍后重发。', 'Delivery could not be confirmed. Check your inbox or resend later.') : t('邮件暂未发送，请稍后重试。', 'The email was not sent. Try again later.'))}</p>}
      </div>
      <fieldset disabled={!active || pending}>
        <label>{t('六位验证码', 'Six-digit code')}<Input ref={codeInput} data-initial-focus={active || undefined} aria-label={t('六位验证码', 'Six-digit code')} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, ''))} /></label>
        <label>{t('设置密码', 'Set password')}<Input aria-label={t('设置密码', 'Set password')} type="password" autoComplete="new-password" minLength={8} maxLength={256} value={password} onChange={event => setPassword(event.target.value)} /></label>
        <label>{t('确认密码', 'Confirm password')}<Input aria-label={t('确认密码', 'Confirm password')} type="password" autoComplete="new-password" minLength={8} maxLength={256} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} /></label>
        <p className="team-muted">{t('密码须为 8 至 256 个字符。', 'Password must be 8 to 256 characters.')}</p>
      </fieldset>
      <p className="team-error login-email-binding-error" role="alert" data-feedback="error">{error || (confirmPassword && password !== confirmPassword ? t('两次输入的密码不一致。', 'Passwords do not match.') : '')}</p>
      <div className="team-actions"><Button type="button" variant="outline" disabled={operation === 'bind'} onClick={close}>{t('取消', 'Cancel')}</Button><Button type="submit" variant="primary" disabled={!active || pending || !/^\d{6}$/.test(code) || !validPassword}>{operation === 'bind' ? t('正在绑定…', 'Binding…') : t('确认绑定', 'Confirm binding')}</Button></div>
    </form>
  </Modal>
}

export function MembersPage({ api, snapshot, invite, openDirect, viewProfile, directory }: WorkspaceProps & {
  invite: () => void
  openDirect?: (memberId: string) => void
  viewProfile: (memberId: string) => void
  directory?: { externalSelected: boolean; select: (external: boolean) => void; openIntegrations: () => void; openPersonalBindings: () => void }
}) {
  const { t, language } = useUiLanguage()
  const org = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const { pending, error, run, clearError } = useWorkspaceAction()
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [memberDialog, setMemberDialog] = useState<{ kind: 'spaces' | 'remove'; member: Member; organizationId: string }>()
  const keepMemberActionFocus = useRef(false)
  const memberActionTriggers = useRef(new Map<string, HTMLButtonElement>())
  const memberSearch = useRef<HTMLInputElement>(null)
  const manager = org?.role === 'owner' || org?.role === 'admin'
  const activeDialog = memberDialog?.organizationId === org?.id && manager ? memberDialog : undefined
  const canEditMember = (member: Member) => manager && member.id !== snapshot.account.current?.id &&
    (org?.role === 'owner' || member.role === 'member' || member.role === 'guest')
  const roleLabels = { owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' } as const
  const roleLabel = (role: OrganizationRole) => t(organizationRoles[role], roleLabels[role])
  const editableRoles = (Object.keys(organizationRoles) as OrganizationRole[]).filter(role => org?.role === 'owner' || role === 'member' || role === 'guest')
  const currentTarget = activeDialog && snapshot.workspace.members.find(member => member.id === activeDialog.member.id)
  const mayRemove = !!currentTarget && canEditMember(currentTarget) && currentTarget.role === activeDialog?.member.role
  const removeLabel = t('移出组织', 'Remove from organization')
  function openMemberDialog(kind: 'spaces' | 'remove', member: Member) {
    if (!org || pending) return
    keepMemberActionFocus.current = true
    clearError()
    setMemberDialog({ kind, member, organizationId: org.id })
  }
  function closeMemberDialog(removed = false) {
    const trigger = activeDialog && memberActionTriggers.current.get(activeDialog.member.id)
    setMemberDialog(undefined)
    clearError()
    requestAnimationFrame(() => (!removed && trigger?.isConnected ? trigger : memberSearch.current)?.focus({ preventScroll: true }))
  }
  const accounts = manager ? snapshot.workspace.externalAccounts : undefined
  const externalSelected = !!(directory?.externalSelected && accounts)
  const navigation = directory && accounts && <nav className="team-tabs organization-member-tabs" aria-label={t('成员目录', 'Member directory')}>
    <Button type="button" variant="ghost" aria-current={externalSelected ? undefined : 'page'} onClick={() => directory.select(false)}>
      {t('成员', 'Members')} <span>{snapshot.workspace.members.length}</span>
    </Button>
    <Button type="button" variant="ghost" aria-current={externalSelected ? 'page' : undefined} onClick={() => directory.select(true)}>
      {t('外部账号', 'External accounts')} <span>{accounts.length}</span>
    </Button>
  </nav>
  const members = snapshot.workspace.members.filter(member => (!roleFilter || member.role === roleFilter) && `${member.name} ${member.email ?? ''}`.toLowerCase().includes(query.toLowerCase()))
  const directPeers = new Set(snapshot.workspace.directPeers?.map(peer => peer.id) ?? [])
  const visibleSpaceCounts = new Map<string, number>()
  for (const space of snapshot.workspace.spaces) for (const member of space.members ?? []) {
    visibleSpaceCounts.set(member.id, (visibleSpaceCounts.get(member.id) ?? 0) + 1)
  }
  if (externalSelected && accounts && directory) return <TeamPage title={t('外部账号', 'External accounts')} navigation={navigation}
    actions={<div className="team-inline">
      {accounts.length > 0 && <Button type="button" variant="ghost" onClick={directory.openIntegrations}>{t('查看外部应用集成', 'View external integrations')}</Button>}
      <Button type="button" variant="outline" onClick={directory.openPersonalBindings}>{t('管理我的绑定', 'Manage my bindings')}</Button>
    </div>}>
    <ExternalAccountDirectory accounts={accounts} members={snapshot.workspace.members} openIntegrations={directory.openIntegrations} />
  </TeamPage>

  return <TeamPage title={t('组织成员', 'Organization members')} navigation={navigation} actions={manager && <Button type="button" className="team-primary" onClick={invite}><Plus size={16} />{t('邀请成员', 'Invite members')}</Button>}>
    <p className="team-page-description">{t('管理组织成员及其访问权限。', 'Manage organization members and their access.')}</p>
    <div className="team-filter-bar"><Input ref={memberSearch} type="search" aria-label={t('搜索组织成员', 'Search organization members')} placeholder={t('搜索姓名或邮箱', 'Search name or email')} value={query} onChange={event => setQuery(event.target.value)} />
      <Select aria-label={t('筛选组织角色', 'Filter organization role')} value={roleFilter} onChange={event => setRoleFilter(event.target.value)}><option value="">{t('所有角色', 'All roles')}</option>{(Object.keys(organizationRoles) as OrganizationRole[]).map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}</Select></div>
    {activeDialog?.kind !== 'remove' && <TeamError error={error} />}
    <div className="team-card space-member-list">
      <Table aria-label={t('组织成员列表', 'Organization member list')} className="organization-member-table">
        <TableHeader><TableRow><TableHead scope="col">{t('名称', 'Name')}</TableHead><TableHead scope="col">{t('角色', 'Role')}</TableHead><TableHead scope="col">{t('可见空间', 'Visible spaces')}</TableHead><TableHead scope="col">{t('加入时间', 'Joined')}</TableHead><TableHead scope="col">{t('操作', 'Actions')}</TableHead></TableRow></TableHeader>
        <TableBody>{members.map(member => {
        const self = member.id === snapshot.account.current?.id
        const canEdit = canEditMember(member)
        const visibleSpaces = visibleSpaceCounts.get(member.id) ?? 0
        const message = openDirect && directPeers.has(member.id) ? () => openDirect(member.id) : undefined
        return <TableRow key={member.id}>
          <TableCell><span className="member-table-identity"><AccountAvatar api={api} snapshot={snapshot} person={member} size={26} /><span><strong>{member.name}{self && t('（我）', ' (you)')}</strong>{member.email && <small className="member-table-email">{member.email}</small>}</span></span></TableCell>
          <TableCell>{canEdit ? <Select aria-label={t(`${member.name}的组织角色`, `Organization role for ${member.name}`)} value={member.role} disabled={pending}
            onChange={event => void run(() => api.workspaceCommand({ type: 'organization.member', accountId: member.id, role: event.target.value as OrganizationRole, ifRole: member.role }))}>
            {editableRoles.map(role => <option key={role} value={role}>{roleLabel(role)}</option>)}
          </Select> : <span className="team-tag">{roleLabel(member.role)}</span>}</TableCell>
          <TableCell>{t(`${visibleSpaces} 个空间`, `${visibleSpaces} ${visibleSpaces === 1 ? 'space' : 'spaces'}`)}</TableCell>
          <TableCell>{member.joinedAt === undefined ? '—' : new Date(member.joinedAt).toLocaleDateString(language)}</TableCell>
          <TableCell><DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild><Button ref={node => {
              if (node) memberActionTriggers.current.set(member.id, node)
              else memberActionTriggers.current.delete(member.id)
            }} type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${member.name}的成员操作`, `Actions for ${member.name}`)}><Ellipsis size={16} aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (keepMemberActionFocus.current) event.preventDefault(); keepMemberActionFocus.current = false }}>
              <DropdownMenuItem onSelect={() => { keepMemberActionFocus.current = true; viewProfile(member.id) }}>{t('查看资料', 'View profile')}</DropdownMenuItem>
              {manager && <DropdownMenuItem aria-label={t(`管理 ${member.name} 的空间`, `Manage spaces for ${member.name}`)} disabled={pending} onSelect={() => openMemberDialog('spaces', member)}><UsersRound size={15} aria-hidden="true" />{t('管理空间', 'Manage spaces')}</DropdownMenuItem>}
              {message && <DropdownMenuItem aria-label={t(`向${member.name}发私信`, `Message ${member.name}`)} onSelect={message}>{t('发私信', 'Send message')}</DropdownMenuItem>}
              {canEdit && <DropdownMenuItem className="task-menu-danger" disabled={pending} onSelect={() => openMemberDialog('remove', member)}><UserRoundMinus size={15} aria-hidden="true" />{removeLabel}</DropdownMenuItem>}
            </DropdownMenuContent>
          </DropdownMenu></TableCell>
        </TableRow>
        })}
        {!members.length && <TableRow><TableCell colSpan={5} className="team-empty member-table-empty">{query || roleFilter ? t('没有符合条件的成员。', 'No matching members.') : t('暂无可查看的成员。', 'No members to display.')}</TableCell></TableRow>}</TableBody>
      </Table>
    </div>
    {!!snapshot.workspace.teamInvitations.length && <section>
      <h2 className="team-subheading">{t('待使用的邀请码', 'Pending invitations')}</h2>
      <div className="team-card team-list">
        {snapshot.workspace.teamInvitations.map(invitation => <div className="team-row" key={invitation.id}>
          <span className="team-row-icon"><KeyRound size={17} /></span>
          <div><strong>{invitation.email || t('通用邀请', 'Invitation link')}</strong><small>{roleLabel(invitation.role)} · {t(
            `${new Date(invitation.expiresAt).toLocaleDateString('zh-CN')} 到期`,
            `Expires ${new Date(invitation.expiresAt).toLocaleDateString('en')}`,
          )}</small></div>
          <Button type="button" className="secondary-button" disabled={pending} onClick={() => void run(() =>
            api.workspaceCommand({ type: 'organization.revoke', id: invitation.id }))}>{t('撤销', 'Revoke')}</Button>
        </div>)}
      </div>
    </section>}
    {activeDialog?.kind === 'spaces' && <MemberSpacesDialog key={activeDialog.member.id} api={api} snapshot={snapshot} member={activeDialog.member} close={() => closeMemberDialog()} />}
    {activeDialog?.kind === 'remove' && <Modal title={removeLabel} onClose={() => { if (!pending) closeMemberDialog() }}>
      <form className="team-form" onSubmit={event => {
        event.preventDefault()
        if (!mayRemove || pending) return
        void run(async () => {
          await api.workspaceCommand({ type: 'organization.member', accountId: activeDialog.member.id, role: null, ifRole: activeDialog.member.role })
          closeMemberDialog(true)
        })
      }}>
        <p>{t(`「${activeDialog.member.name}」将失去此组织及其中空间的访问权限。`, `“${activeDialog.member.name}” will lose access to this organization and its spaces.`)}</p>
        <TeamError error={error || (!mayRemove && !pending ? t('成员角色或操作权限已更改，请关闭后重试。', 'The member role or your permissions changed. Close this dialog and try again.') : undefined)} />
        <div className="team-actions">
          <Button type="button" variant="outline" data-initial-focus disabled={pending} onClick={() => closeMemberDialog()}>{t('取消', 'Cancel')}</Button>
          <Button type="submit" variant="destructive" disabled={pending || !mayRemove}>{removeLabel}</Button>
        </div>
      </form>
    </Modal>}
  </TeamPage>
}

function MemberSpacesDialog({ api, snapshot, member, close }: WorkspaceProps & { member: Member; close: () => void }) {
  const { t } = useUiLanguage()
  const [query, setQuery] = useState('')
  const [patch, setPatch] = useState<Record<string, boolean>>({})
  const { pending, error, run } = useWorkspaceAction()
  const choices = snapshot.workspace.spaces.filter(space => space.canManageMembers && space.members)
  const entries = choices.map(space => ({
    space,
    joined: space.members?.some(item => item.id === member.id) ?? false,
    lastAdmin: space.members?.filter(item => item.role === 'admin').every(item => item.id === member.id) ?? false,
  }))
  const filtered = entries.filter(({ space }) => `${space.name} ${space.key}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const changes = entries.flatMap(({ space, joined }) =>
    patch[space.id] !== undefined && patch[space.id] !== joined ? [{ spaceId: space.id, joined: patch[space.id] }] : [])
  return <Modal title={t(`管理 ${member.name} 的空间`, `Manage spaces for ${member.name}`)} className="member-spaces-dialog" onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      void run(async () => {
        if (changes.length) await api.workspaceCommand({ type: 'organization.memberSpaces', accountId: member.id, changes })
        close()
      })
    }}>
      <div className="member-spaces-search"><Search size={16} aria-hidden="true" />
        <Input data-initial-focus type="search" aria-label={t('搜索空间', 'Search spaces')} value={query} placeholder={t('搜索名称或标识符', 'Search name or identifier')} onChange={event => setQuery(event.target.value)} />
      </div>
      <fieldset className="member-spaces-field" disabled={pending}>
        <legend>{t('可管理的空间', 'Manageable spaces')}</legend>
        <div className="member-spaces-list">
          {filtered.map(({ space, joined, lastAdmin }) => <label className="member-spaces-row" key={space.id}>
            <Checkbox size="sm" checked={patch[space.id] ?? joined} disabled={joined && lastAdmin} aria-label={space.name}
              aria-describedby={joined && lastAdmin ? `member-space-admin-${space.id}` : undefined} onCheckedChange={checked => {
              setPatch(previous => ({ ...previous, [space.id]: checked === true }))
            }} />
            <SpaceMark icon={space.icon} visibility={space.visibility} />
            <span className="member-spaces-name">{space.name}{joined && lastAdmin &&
              <small id={`member-space-admin-${space.id}`}>{t('唯一管理员', 'Only admin')}</small>}</span>
            <small className="member-spaces-key">{space.key}</small>
          </label>)}
          {!filtered.length && <p className="team-muted" role="status">{choices.length ? t('没有匹配的空间。', 'No matching spaces.') :
            t('你当前没有可以管理成员的空间。', 'You currently have no spaces where you can manage members.')}</p>}
        </div>
      </fieldset>
      <TeamError error={error} />
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button>
        <Button type="submit" className="team-primary" disabled={pending}>{t('完成', 'Done')}</Button></div>
    </form>
  </Modal>
}

export function SpacesPage({ api, snapshot, selected, select, create, openAgents, section, openSection }: WorkspaceProps & {
  selected: string | null; select: (id: string | null) => void; create: () => void; openAgents: (id: string) => void; section?: 'members'; openSection?: (spaceId: string, section?: SpaceSection) => void
}) {
  const { t, language } = useUiLanguage()
  const [archived, setArchived] = useState(false)
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Space>()
  const editTrigger = useRef<HTMLButtonElement | null>(null)
  const menuTriggers = useRef(new Map<string, HTMLButtonElement>())
  const searchRef = useRef<HTMLInputElement>(null)
  const { pending, error, run } = useWorkspaceAction()
  const spaces = orderedSpaces(snapshot.workspace.spaces, snapshot.workspace.spaceOrder).filter(space => space.archived === archived && `${space.name} ${space.key} ${space.description}`.toLowerCase().includes(query.toLowerCase()))
  const current = snapshot.workspace.organizations.find(org => org.id === snapshot.workspace.organizationId)
  const space = snapshot.workspace.spaces.find(space => space.id === selected)
  const canReorder = !!snapshot.workspace.spaceOrder && !!snapshot.account.current && !!snapshot.workspace.organizationId && !archived && !query.trim() && spaces.length > 1 && !pending
  function moveSpace(from: string, to: string) {
    const order = snapshot.workspace.spaceOrder, actor = snapshot.account.current?.id, organization = snapshot.workspace.organizationId
    if (!canReorder || !order || !actor || !organization) return
    const ids = spaces.map(item => item.id), source = ids.indexOf(from), target = ids.indexOf(to)
    if (source < 0 || target < 0) return
    ids.splice(target, 0, ids.splice(source, 1)[0])
    void run(() => api.workspaceCommand({ type: 'space.reorder', ifActorId: actor, ifOrganizationId: organization, ifRevision: order.revision, ids }))
  }
  if (space) return <SpaceDetails key={space.id} api={api} snapshot={snapshot} space={space} back={() => select(null)} openAgents={() => openAgents(space.id)} initialSection={section} openSection={openSection && (section => openSection(space.id, section))} />
  return <TeamPage title={t('空间', 'Spaces')} actions={current && current.role !== 'guest' && <Button className="team-primary" onClick={create}><Plus size={16} />{t('创建空间', 'Create space')}</Button>}>
    <p className="team-page-description">{t('浏览和管理组织中的空间。', 'Browse and manage organization spaces.')}</p>
    <div className="space-directory-filters"><Input ref={searchRef} type="search" aria-label={t('搜索空间', 'Search spaces')} placeholder={t('搜索空间', 'Search spaces')} value={query} onChange={event => setQuery(event.target.value)} />
      <Select aria-label={t('空间状态', 'Space status')} value={archived ? 'archived' : 'active'} onChange={event => setArchived(event.target.value === 'archived')}><option value="active">{t('活跃', 'Active')}</option><option value="archived">{t('已停用', 'Archived')}</option></Select></div>
    {snapshot.workspace.spaceOrder && (archived || !!query.trim()) && <p className="team-muted">{t('清除搜索并选择活跃空间后可调整个人顺序。', 'Clear the search and select active spaces to change your personal order.')}</p>}
    <TeamError error={error} />
    <div className="team-card space-directory-table-wrap"><Sortable ids={spaces.map(item => item.id)} move={moveSpace}><Table aria-label={t('空间列表', 'Space list')} className="space-directory-table"
      wrapperProps={{ role: 'region', 'aria-label': t('空间列表，可横向滚动', 'Space list, horizontally scrollable'), tabIndex: 0 }}>
      <TableHeader><TableRow><TableHead scope="col">{t('名称', 'Name')}</TableHead><TableHead scope="col">{t('标识符', 'Identifier')}</TableHead><TableHead scope="col">{t('任务', 'Tasks')}</TableHead><TableHead scope="col">{t('成员', 'Members')}</TableHead><TableHead scope="col">{t('创建时间', 'Created')}</TableHead><TableHead scope="col">{t('创建者', 'Creator')}</TableHead><TableHead scope="col"><span className="space-directory-sr">{t('操作', 'Actions')}</span></TableHead></TableRow></TableHeader>
      <TableBody>{spaces.map(item => <SortableItem key={item.id} id={item.id} asChild disabled={!canReorder}><TableRow>
        <TableCell><div className="space-directory-name-cell">{snapshot.workspace.spaceOrder && <SortableItemHandle label={t(`调整空间顺序 ${item.name}`, `Reorder space ${item.name}`)} />}<Button type="button" variant="ghost" className="space-directory-name" title={item.name} onClick={() => select(item.id)}><SpaceMark icon={item.icon} visibility={item.visibility} size={17} /><span>{item.name}</span>{item.visibility === 'private' && (item.icon
          ? <Lock size={13} aria-label={t('私有', 'Private')} /> : <span className="space-directory-sr">{t('私有', 'Private')}</span>)}</Button></div></TableCell>
        <TableCell><span className="team-tag">{item.key}</span></TableCell><TableCell>{item.taskCount ?? '—'}</TableCell><TableCell>{item.memberCount ?? '—'}</TableCell>
        <TableCell>{item.createdAt === undefined ? '—' : <time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleDateString(language === 'en' ? 'en-US' : 'zh-CN')}</time>}</TableCell><TableCell title={item.creatorName}>{item.creatorName ?? '—'}</TableCell>
        <TableCell><DropdownMenu modal={false}><DropdownMenuTrigger asChild><Button ref={node => { if (node) menuTriggers.current.set(item.id, node); else menuTriggers.current.delete(item.id) }} type="button" variant="ghost" size="sm" mode="icon" aria-label={t(`${item.name}的空间操作`, `Actions for ${item.name}`)} disabled={pending}><Ellipsis size={16} /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={event => { if (editTrigger.current) event.preventDefault() }}>
            <DropdownMenuItem onSelect={() => select(item.id)}>{t('打开空间设置', 'Open space settings')}</DropdownMenuItem>
            {item.canJoin && <DropdownMenuItem onSelect={() => void run(() => api.workspaceCommand({ type: 'space.join', id: item.id }))}>{t('加入空间', 'Join space')}</DropdownMenuItem>}
            {item.canEdit && !item.archived && <DropdownMenuItem onSelect={() => { editTrigger.current = menuTriggers.current.get(item.id) ?? null; setEditing(item) }}>{t('编辑', 'Edit')}</DropdownMenuItem>}
            {item.canEdit && <DropdownMenuItem onSelect={() => void run(async () => { await api.workspaceCommand({ type: 'space.archive', id: item.id, archived: !item.archived }); requestAnimationFrame(() => searchRef.current?.focus()) })}>{item.archived ? t('恢复空间', 'Restore space') : t('停用空间', 'Archive space')}</DropdownMenuItem>}
          </DropdownMenuContent></DropdownMenu></TableCell>
      </TableRow></SortableItem>)}{!spaces.length && <TableRow><TableCell colSpan={7} className="team-empty">{query ? t('没有符合条件的空间。', 'No matching spaces.') : archived ? t('暂无已停用空间。', 'No archived spaces.') : t('暂无可访问的空间。', 'No accessible spaces.')}</TableCell></TableRow>}</TableBody>
    </Table></Sortable></div>
    {editing && <SpaceDialog api={api} snapshot={snapshot} space={editing} close={() => { setEditing(undefined); requestAnimationFrame(() => { editTrigger.current?.focus(); editTrigger.current = null }) }} />}
  </TeamPage>
}

function SpaceDetails({ api, snapshot, space, back, openAgents, initialSection, openSection }: WorkspaceProps & { space: Space; back: () => void; openAgents: () => void; initialSection?: 'members'; openSection?: (section?: SpaceSection) => void }) {
  const { language, t } = useUiLanguage()
  const [editing, setEditing] = useState(false)
  const [addingMember, setAddingMember] = useState(false)
  const [tab, setTab] = useState<'general' | 'members'>(initialSection ?? 'general')
  useEffect(() => { if (initialSection === 'members') setTab('members') }, [initialSection])
  const [memberQuery, setMemberQuery] = useState('')
  const [memberRole, setMemberRole] = useState('')
  const [accessDraft, setAccessDraft] = useState<{ previous: Visibility; value: Visibility }>()
  const { pending, error, run, clearError } = useWorkspaceAction()
  useEffect(() => { setAccessDraft(undefined) }, [space.visibility])
  const choices = snapshot.workspace.members.filter(member => !space.members?.some(item => item.id === member.id))
  const organizationMembers = new Map(snapshot.workspace.members.map(member => [member.id, member]))
  const visibleMembers = space.members?.filter(member => (!memberRole || member.role === memberRole) && `${member.name} ${organizationMembers.get(member.id)?.email ?? ''}`.toLocaleLowerCase().includes(memberQuery.trim().toLocaleLowerCase())) ?? []
  const updateAccess = snapshot.workspace.supportsSpaceVisibilitySettings && space.role === 'admin' && !space.archived
  const chosenAccess = accessDraft?.previous === space.visibility ? accessDraft.value : space.visibility
  const accessLabels = { private: t('仅空间成员可访问', 'Space members only'), public: t('组织内公开', 'Public to organization') }
  const purpose = space.purpose ?? 'general'
  const project = snapshot.workspace.project
  const workflow = space.role && project ? project.configs.find(item => item.spaceId === space.id) ?? defaultProjectConfig(space.id) : undefined
  const iterationSummary = workflow && project ? isSpaceModuleEnabled(project, space.id, 'iterations')
    ? workflow.iterationAutomation
      ? t(`每 ${workflow.iterationDurationWeeks ?? 2} 周 · 自动`, `Every ${workflow.iterationDurationWeeks ?? 2} weeks · Automatic`)
      : t('手动模式', 'Manual')
    : t('未启用', 'Disabled') : undefined
  const triageSummary = workflow && project ? isSpaceModuleEnabled(project, space.id, 'triage') ? t('已启用', 'Enabled') : t('未启用', 'Disabled') : undefined
  const settingsRows = [
    ['workflow', ListTodo, t('任务类型与状态', 'Task types and statuses'), t('管理工作流及字段', 'Manage workflows and fields'), workflow && t(`${workflow.types.length} 种类型`, `${workflow.types.length} types`)],
    ['labels', Tag, t('任务标签', 'Task labels'), t('管理本空间的任务分类', 'Manage task categories'), undefined],
    ['iteration', CalendarDays, t('迭代', 'Iterations'), t('设置迭代模块及新迭代默认周期', 'Configure iterations and default cycles'), iterationSummary],
    ['triage', ArrowLeftRight, t('分拣台', 'Triage'), t('配置待分拣任务的处理入口', 'Configure task triage'), triageSummary],
    ['estimates', BarChart3, t('任务估点', 'Estimates'), t('配置任务工作量的估算尺度', 'Configure task effort estimates'), workflow && estimateSchemeLabel(workflow.estimateScheme ?? 'off', language)],
  ] as const
  return <TeamPage title={space.name} actions={<div className="team-inline">
    {tab === 'general' && space.role && <Button type="button" variant="outline" size="sm" onClick={openAgents}>{t('查看 Agent', 'View Agents')}</Button>}
    {tab === 'general' && space.canJoin && <Button type="button" variant="primary" size="sm" disabled={pending} onClick={() => void run(() => api.workspaceCommand({ type: 'space.join', id: space.id }))}>{t('加入空间', 'Join space')}</Button>}
    <Button type="button" variant="outline" size="sm" onClick={back}>{t('全部空间', 'All spaces')}</Button>
  </div>}>
    <nav className="team-tabs" aria-label={t('空间设置', 'Space settings')}>
      <Button type="button" aria-current={tab === 'general' ? 'page' : undefined} onClick={() => openSection ? openSection() : setTab('general')}>{t('常规', 'General')}</Button>
      {space.members && <Button type="button" aria-current={tab === 'members' ? 'page' : undefined}
        onClick={() => openSection ? openSection('members') : setTab('members')}>{t('成员', 'Members')} <span>{space.members.length}</span></Button>}
    </nav>
    {tab === 'general' && <section className="space-settings-group" aria-label={t('空间通用设置', 'General space settings')}>
      <h2 className="team-subheading">{t('通用', 'General')}</h2>
      <div className="team-card team-list">
        <div className="team-row">
          <span className="team-row-copy"><strong>{t('图标和名称', 'Icon and name')}</strong>{space.description && <small>{space.description}</small>}</span>
          <span className="space-settings-value"><SpaceMark icon={space.icon} visibility={space.visibility} size={17} /><strong>{space.name}</strong></span>
          {space.canEdit && !space.archived && <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>{t('编辑', 'Edit')}</Button>}
        </div>
        <div className="team-row">
          <span className="team-row-copy"><strong>{t('标识符', 'Identifier')}</strong><small>{t('用于此空间的任务编号。', 'Used in this space’s task numbers.')}</small></span>
          <code>{space.key}</code>
        </div>
        <div className="team-row">
          <span className="team-row-copy"><strong>{t('空间访问权限', 'Space access')}</strong><small>{t('控制谁可以找到和加入此空间。', 'Controls who can find and join this space.')}</small></span>
          {updateAccess ? <span className="space-settings-value">
            <Select aria-label={t('空间访问权限', 'Space access')} value={chosenAccess} disabled={pending}
              onChange={event => { setAccessDraft({ previous: space.visibility, value: event.target.value as Visibility }); clearError() }}>
              <option value="private">{accessLabels.private}</option><option value="public">{accessLabels.public}</option>
            </Select>
            {chosenAccess !== space.visibility && <Button type="button" variant="primary" size="sm" disabled={pending} onClick={() => void run(async () => {
              await api.workspaceCommand({ type: 'space.visibility', id: space.id, ifVisibility: space.visibility, visibility: chosenAccess })
              setAccessDraft(undefined)
            })}>{t('保存访问权限', 'Save access')}</Button>}
          </span> : <span className="team-muted">{accessLabels[space.visibility]}</span>}
        </div>
        {space.role && snapshot.workspace.supportsSpaceTaskSetup && <div className="team-row">
          <span className="team-row-copy"><strong>{t('空间用途', 'Space purpose')}</strong><small>{t('标识此空间的主要用途。', 'Identifies this space’s primary purpose.')}</small></span>
          <Select aria-label={t('空间用途', 'Space purpose')} value={purpose} disabled={pending || !space.canEdit || space.archived}
            onChange={event => void run(() => api.workspaceCommand({ type: 'space.purpose', id: space.id, purpose: event.target.value as SpacePurpose }))}>
            {(snapshot.workspace.supportsSpacePurposeCatalog ? spacePurposes : legacyPurposes).map(value => <option key={value} value={value}>
              {value === 'general' ? t('通用', 'General') : t(purposeChoices[value].label, englishPurposes[value])}
            </option>)}
          </Select>
        </div>}
      </div>
    </section>}
    <TeamError error={error} />
    {tab === 'members' && space.members && <section className="space-member-section" aria-labelledby="space-member-heading">
      <h2 id="space-member-heading" className="team-subheading"><UsersRound size={16} />{t('空间成员', 'Space members')}</h2>
      <div className="space-member-toolbar">
        <div className="team-filter-bar"><Input type="search" aria-label={t('搜索空间成员', 'Search space members')} placeholder={t('搜索姓名或邮箱', 'Search name or email')} value={memberQuery} onChange={event => setMemberQuery(event.target.value)} />
          <Select aria-label={t('筛选空间角色', 'Filter space role')} value={memberRole} onChange={event => setMemberRole(event.target.value)}><option value="">{t('所有角色', 'All roles')}</option>{Object.entries(spaceRoles).map(([role, label]) => <option key={role} value={role}>{t(label, ({ owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' } as Record<string, string>)[role] ?? label)}</option>)}</Select></div>
        {space.canManageMembers && <Button type="button" variant="primary" onClick={() => setAddingMember(true)}><Plus size={15} />{t('添加成员', 'Add members')}</Button>}
      </div>
      <div className="team-card space-member-list">
        <Table aria-label={t('空间成员列表', 'Space member list')} className="space-member-table">
          <TableHeader><TableRow><TableHead scope="col">{t('名称', 'Name')}</TableHead><TableHead scope="col">{t('邮箱', 'Email')}</TableHead><TableHead scope="col">{t('角色', 'Role')}</TableHead></TableRow></TableHeader>
          <TableBody>{visibleMembers.map(member => <TableRow key={member.id}>
            <TableCell><span className="member-table-identity"><AccountAvatar api={api} snapshot={snapshot} person={organizationMembers.get(member.id) ?? member} size={26} /><strong>{member.name}</strong></span></TableCell>
            <TableCell className="member-table-email">{organizationMembers.get(member.id)?.email ?? '—'}</TableCell>
            <TableCell>{space.canManageMembers && member.id !== snapshot.account.current?.id ? <Select aria-label={t(`${member.name}的空间角色`, `Space role for ${member.name}`)} value={member.role} disabled={pending}
              onChange={event => void run(() => api.workspaceCommand({ type: 'space.member', id: space.id, accountId: member.id, role: (event.target.value || null) as SpaceRole | null }))}>
              {Object.entries(spaceRoles).map(([role, label]) => <option key={role} value={role}>{t(label, ({ owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' } as Record<string, string>)[role] ?? label)}</option>)}<option value="">{t('移出空间', 'Remove from space')}</option>
            </Select> : <span className="team-tag">{t(spaceRoles[member.role], ({ admin: 'Admin', member: 'Member', guest: 'Guest' } as const)[member.role])}</span>}</TableCell>
          </TableRow>)}
          {!visibleMembers.length && <TableRow><TableCell colSpan={3} className="team-empty member-table-empty">{t('没有符合条件的成员。', 'No matching members.')}</TableCell></TableRow>}</TableBody>
        </Table>
      </div>
    </section>}
    {tab === 'general' && !!space.role && openSection && <>
      <section className="space-settings-group" aria-label={t('空间成员设置', 'Space member settings')}>
        <h2 className="team-subheading">{t('成员', 'Members')}</h2>
        <div className="team-card team-list"><Button type="button" className="team-row team-row-button" onClick={() => openSection('members')}>
          <UsersRound size={16} aria-hidden="true" /><span className="team-row-copy"><strong>{t('空间成员', 'Space members')}</strong><small>{t('管理成员与访问权限', 'Manage members and access')}</small></span>
          {space.members && <span className="space-settings-row-value">{t(`${space.members.length} 名成员`, `${space.members.length} members`)}</span>}<ArrowRight size={16} aria-hidden="true" />
        </Button></div>
      </section>
      <section className="space-settings-group" aria-label={t('空间任务设置', 'Space task settings')}>
        <h2 className="team-subheading">{t('任务', 'Tasks')}</h2>
        <div className="team-card team-list">
          {settingsRows.map(([section, Icon, title, description, summary]) => <Button type="button" className="team-row team-row-button" key={section}
            onClick={() => openSection(section)}>
            <Icon size={16} aria-hidden="true" /><span className="team-row-copy"><strong>{title}</strong><small>{description}</small></span>
            {summary && <span className="space-settings-row-value">{summary}</span>}<ArrowRight size={16} aria-hidden="true" />
          </Button>)}
          {snapshot.workspace.supportsMultipleTaskAssignees && project && <div className="team-row">
            <span className="team-row-copy"><strong>{t('允许多个处理人', 'Allow multiple assignees')}</strong><small>{t('允许一个任务同时指派给多人。', 'Allow a task to be assigned to multiple people.')}</small></span>
            <Switch aria-label={t('允许多个处理人', 'Allow multiple assignees')} checked={workflow?.allowMultipleAssignees === true}
              disabled={pending || space.role !== 'admin' || space.archived} onCheckedChange={enabled => void run(() => api.workspaceCommand({ type: 'project.multipleAssignees', spaceId: space.id, enabled }))} />
          </div>}
        </div>
      </section>
    </>}
    {tab === 'general' && space.role === 'admin' && !space.archived && snapshot.workspace.supportsSpaceTaskSetup && project && <section className="team-card space-module-settings" aria-label={t('空间功能模块', 'Space modules')}>
      <div><h2 className="team-subheading">{t('功能模块', 'Modules')}</h2><p className="team-muted">{t('控制此空间的视图和专项入口。关闭后数据会保留。', 'Control access to views and epics. Data is retained when disabled.')}</p></div>
      {([['views', '视图'], ['epics', '专项']] as const).map(([module, label]) => <label className="space-module-setting" key={module}><span>{t(label, module === 'views' ? 'Views' : 'Epics')}</span><Switch size="sm" aria-label={t(`启用${label}`, `Enable ${module}`)} disabled={pending}
        checked={isSpaceModuleEnabled(project, space.id, module)} onCheckedChange={checked => void run(() => api.workspaceCommand({ type: 'project.spaceModules', spaceId: space.id, modules: { [module]: checked } }))} /></label>)}
    </section>}
    {tab === 'general' && space.role && space.role !== 'guest' && !space.archived && snapshot.workspace.organizations.some(item => item.id === snapshot.workspace.organizationId && item.role !== 'guest') && openSection && <div className="team-card team-list">
      <Button type="button" className="team-row team-row-button" onClick={() => openSection('git')}>
        <span className="team-row-icon"><FolderGit2 size={17} aria-hidden="true" /></span>
        <span className="team-row-copy"><strong>{t('Git 仓库与设置', 'Git repositories and settings')}</strong><small>{t('设置此设备的空间默认仓库和提交作者', 'Set this device’s default repository and commit author')}</small></span><ArrowRight size={16} aria-hidden="true" />
      </Button>
    </div>}
    {tab === 'general' && <div className="team-inline">
      {space.role && (space.role !== 'admin' || space.members?.filter(member => member.role === 'admin').length !== 1) &&
        <Button className="secondary-button" disabled={pending} onClick={() => void run(() => api.workspaceCommand({ type: 'space.leave', id: space.id }))}>{t('退出空间', 'Leave space')}</Button>}
      {space.canEdit && <Button className="secondary-button" disabled={pending} onClick={() => void run(() =>
        api.workspaceCommand({ type: 'space.archive', id: space.id, archived: !space.archived }))}>{space.archived ? t('恢复空间', 'Restore space') : t('停用空间', 'Archive space')}</Button>}
    </div>}
    {editing && <SpaceDialog api={api} snapshot={snapshot} space={space} close={() => setEditing(false)} />}
    {addingMember && space.canManageMembers && <AddSpaceMemberDialog api={api} snapshot={snapshot} space={space} choices={choices} close={() => setAddingMember(false)} />}
  </TeamPage>
}

function AddSpaceMemberDialog({ api, snapshot, space, choices, close }: WorkspaceProps & { space: Space; choices: Member[]; close: () => void }) {
  const { t } = useUiLanguage()
  const [target, setTarget] = useState('')
  const [role, setRole] = useState<SpaceRole>('member')
  const [inviting, setInviting] = useState(false)
  const { pending, error, run } = useWorkspaceAction()
  const organization = snapshot.workspace.organizations.find(item => item.id === snapshot.workspace.organizationId)
  const canInvite = space.canManageMembers && (organization?.role === 'owner' || organization?.role === 'admin')
  if (inviting && canInvite) return <InviteDialog api={api} snapshot={snapshot} initialSpaceId={space.id} close={() => setInviting(false)} />
  return <Modal title={t('添加空间成员', 'Add space members')} onClose={() => { if (!pending) close() }}>
    <form className="team-form" onSubmit={event => {
      event.preventDefault()
      if (!choices.some(member => member.id === target)) return
      void run(async () => {
        await api.workspaceCommand({ type: 'space.member', id: space.id, accountId: target, role })
        close()
      })
    }}>
      <fieldset disabled={pending}>
        <label>{t('成员', 'Members')}<Combobox label={t('选择组织成员', 'Select organization member')} value={target} onValueChange={setTarget} placeholder={t('搜索或选择组织成员', 'Search or select organization member')} searchPlaceholder={t('搜索姓名或邮箱', 'Search name or email')} emptyText={t('没有符合条件的组织成员。', 'No matching organization members.')}
          groups={[{ options: choices.map(member => ({ value: member.id, label: member.name, description: member.email })) }]} /></label>
        <label>{t('空间角色', 'Space role')}<Select value={role} onChange={event => setRole(event.target.value as SpaceRole)}>{Object.entries(spaceRoles).map(([value, label]) => <option key={value} value={value}>{t(label, ({ owner: 'Owner', admin: 'Admin', member: 'Member', guest: 'Guest' } as Record<string, string>)[value] ?? label)}</option>)}</Select></label>
      </fieldset>
      {canInvite && <Button type="button" className="secondary-button" disabled={pending} onClick={() => setInviting(true)}><Plus size={14} />{t('邀请新成员加入组织', 'Invite new organization members')}</Button>}
      {!choices.length && !canInvite && <p className="team-muted">{t('没有可添加的组织成员，请联系组织管理员邀请新成员。', 'No organization members can be added. Ask an administrator to invite members.')}</p>}
      <TeamError error={error} />
      <div className="team-actions"><Button type="button" className="secondary-button" disabled={pending} onClick={close}>{t('取消', 'Cancel')}</Button><Button type="submit" className="team-primary" disabled={pending || !target || !choices.some(member => member.id === target)}>{t('添加', 'Add')}</Button></div>
    </form>
  </Modal>
}

export function InvitationsPage({ api, snapshot }: WorkspaceProps) {
  const { chatInvitations, agentRequests } = snapshot.workspace
  const { pending, error, run } = useWorkspaceAction()
  return <TeamPage title="收件箱">
    <TeamError error={error} />
    {!chatInvitations.length && !agentRequests.length && <p className="team-empty">暂无邀请或访问申请。</p>}
    {!!chatInvitations.length && <section><h2 className="team-subheading">会话邀请</h2><div className="team-card team-list">
      {chatInvitations.map(invitation => <div key={invitation.id} className="team-row">
        <div><strong>{invitation.title}</strong><small>{invitation.from} 邀请你参与{invitation.note && ` · ${invitation.note}`}</small></div>
        <Button className="secondary-button" disabled={pending} onClick={() => void run(() => api.workspaceCommand({ type: 'chat.decide', id: invitation.id, accept: false }))}>拒绝</Button>
        <Button className="team-primary" disabled={pending} onClick={() => void run(() => api.workspaceCommand({ type: 'chat.decide', id: invitation.id, accept: true }))}><Check size={15} />接受</Button>
      </div>)}
    </div></section>}
    {!!agentRequests.length && <section><h2 className="team-subheading">Agent 访问申请</h2><div className="team-card team-list">
      {agentRequests.map(request => <div key={request.id} className="team-row">
        <div><strong>{request.agentName}</strong><small>{request.accountName} 申请使用</small></div>
        <Button className="secondary-button" disabled={pending} onClick={() => void run(() => api.workspaceCommand({ type: 'agent.decide', id: request.id, accept: false }))}>拒绝</Button>
        <Button className="team-primary" disabled={pending} onClick={() => void run(() => api.workspaceCommand({ type: 'agent.decide', id: request.id, accept: true }))}><Check size={15} />同意</Button>
      </div>)}
    </div></section>}
  </TeamPage>
}
