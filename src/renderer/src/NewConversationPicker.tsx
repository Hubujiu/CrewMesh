import type { ReactNode } from 'react'
import { builtInAssistantDescription } from '../../shared/assistant'
import type { AgentIdentity, AgentProfile } from '../../shared/assistant'
import { AgentIcon } from './AgentIdentity'
import { useUiLanguage } from './ui-language'
import { Button } from './ui-kit/Button'
import { Combobox } from './ui-kit/Combobox'
import { UsersRound } from './ui-kit/icons'

export function NewConversationPicker({ agents, crews, assistant, disabled, open, onOpenChange, trigger, select, manage }: {
  agents: AgentProfile[]
  crews?: { id: string; name: string; description: string }[]
  assistant: AgentIdentity
  disabled: boolean
  open?: boolean
  onOpenChange?: (open: boolean) => void
  trigger: ReactNode
  select: (id: string) => void
  manage: () => void
}) {
  const { t } = useUiLanguage()
  return <Combobox
    label={crews?.length ? t('新建会话 · 选择小助手、Agent 或小队', 'New conversation · choose assistant, agent, or crew') : t('新建会话 · 选择小助手或 Agent', 'New conversation · choose assistant or agent')}
    value=""
    showCheck={false}
    disabled={disabled}
    open={open}
    onOpenChange={onOpenChange}
    side="bottom"
    align="start"
    triggerVariant="ghost"
    matchTriggerWidth={false}
    trigger={trigger}
    searchPlaceholder={crews?.length ? t('搜索小助手、Agent 或小队', 'Search assistant, agents, or crews') : t('搜索小助手或 Agent', 'Search assistant or agents')}
    emptyText={t('没有匹配的结果', 'No matching results')}
    groups={[
      {
        label: t('小助手与 Agent', 'Assistant & Agents'),
        options: [assistant, ...agents].map(item => ({
          value: item.id,
          label: item.name,
          description: 'description' in item && typeof item.description === 'string'
            ? item.description || t('自定义 Agent', 'Custom agent')
            : t(builtInAssistantDescription.zh, builtInAssistantDescription.en),
          leading: <AgentIcon agent={item} size={15} />,
        })),
      },
      ...(crews?.length ? [{
        label: t('小队', 'Crews'),
        options: crews.map(crew => ({
          value: 'crew:' + crew.id,
          label: crew.name,
          description: crew.description || t('小队', 'Crew'),
          leading: <UsersRound size={15} />,
        })),
      }] : []),
    ]}
    onValueChange={select}
    footer={close => <Button type="button" variant="ghost" size="sm" onClick={() => { close(); manage() }}>{t('管理 Agent', 'Manage agents')}</Button>} />
}
