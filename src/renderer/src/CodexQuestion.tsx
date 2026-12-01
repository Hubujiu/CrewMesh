import type { AssistantApi, Snapshot } from '../../shared/application-api'
import { useState } from 'react'
import type { FormEvent } from 'react'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { RadioGroup, RadioGroupItem } from './ui-kit/RadioGroup'
import { Checkbox } from './ui-kit/Checkbox'
import { MessageCircleMore } from './ui-kit/icons'
import { useUiLanguage } from './ui-language'

type Request = NonNullable<Snapshot['pendingUserInput']>[number]
type Answer = { option?: string; note?: string }

export function CodexQuestion({ api, request, runtimeLabel, confirmFullAccess = false }: { api: AssistantApi; request: Request; runtimeLabel: string; confirmFullAccess?: boolean }) {
  const { t } = useUiLanguage()
  const [answers, setAnswers] = useState<Record<string, Answer>>({})
  const [confirmed, setConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function update(id: string, answer: Answer) { setAnswers(previous => ({ ...previous, [id]: answer })) }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!api.answerCodexUserInput || busy || (confirmFullAccess && !confirmed)) return
    setBusy(true); setError('')
    try {
      await api.answerCodexUserInput({ conversationId: request.conversationId, turnId: request.turnId, id: request.id, answers,
        confirmFullAccess: confirmFullAccess && confirmed ? true : undefined })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally { setBusy(false) }
  }
  return <form className="codex-question team-card" onSubmit={event => void submit(event)}>
    <strong className="codex-question-heading"><MessageCircleMore size={16} aria-hidden="true" />{t(`${runtimeLabel} 向你提问`, `${runtimeLabel} asked a question`)}</strong>
    <p role="status" data-feedback="info">{request.delivery === 'async' ? t('可以在运行时回答，也可以稍后回答。', 'Answer while it runs or come back later.') : t('正在等待你的回答。可以跳过任意问题。', 'Waiting for your reply. You can skip any question.')}</p>
    {request.questions.map((question, index) => {
      const answer = Object.hasOwn(answers, question.id) ? answers[question.id] : {}
      return <fieldset key={question.id} disabled={busy}>
        {question.header && <legend>{question.header}</legend>}<p>{question.question}</p>
        {!!question.options?.length && <RadioGroup aria-label={question.header || question.question} name={`${request.id}-${index}`} disabled={busy}
          value={answer.option ?? ''} onValueChange={option => update(question.id, { ...answer, option })}>
          {question.options.map((option, optionIndex) => {
            const id = `${request.id}-${index}-${optionIndex}`
            return <label className="codex-question-option" htmlFor={id} key={option.label}>
              <RadioGroupItem id={id} value={option.label} />
              <span>{option.label}{option.description && <small>{option.description}</small>}</span>
            </label>
          })}
        </RadioGroup>}
        {(!question.options?.length || question.isOther) && <label className="codex-question-note">
          {question.options?.length ? t('补充说明（可选）', 'Additional details (optional)') : t('回答', 'Answer')}
          <Input variant="sm" type={question.isSecret ? 'password' : 'text'} autoComplete="off" maxLength={2_000}
            value={answer.note ?? ''} onChange={event => update(question.id, { ...answer, note: event.target.value })} />
        </label>}
        {(answer.option || answer.note) && <Button type="button" variant="ghost" size="sm" onClick={() => update(question.id, {})}>{t('清除回答', 'Clear answer')}</Button>}
      </fieldset>
    })}
    {error && <p role="alert" className="team-inline-error" data-feedback="error">{error}</p>}
    {confirmFullAccess && <label className="codex-question-option"><Checkbox checked={confirmed} disabled={busy} onCheckedChange={value => setConfirmed(value === true)} />
      <span>{t('允许下一回合以完全访问权限运行', 'Allow full access for the next turn')}</span></label>}
    <Button type="submit" className="secondary-button" disabled={busy || !api.answerCodexUserInput || (confirmFullAccess && !confirmed)}>{busy ? t('提交中…', 'Submitting…') : t('提交回答', 'Submit answers')}</Button>
    {!api.answerCodexUserInput && <p role="alert" data-feedback="error">{t('当前版本无法提交回答。', 'This version cannot submit answers.')}</p>}
  </form>
}
