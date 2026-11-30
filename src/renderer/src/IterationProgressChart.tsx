import { useUiLanguage } from './ui-language'
import { Accordion, AccordionItem, AccordionTrigger, AccordionContent } from './ui-kit/Accordion'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui-kit/Table'
import type { Iteration, IterationProgressPoint } from '../../shared/project'
import './iteration-progress-chart.css'

const dayMs = 86_400_000
const maxPlanDays = 3660
const series = [['scope', '任务范围'], ['started', '已开始'], ['done', '已完成']] as const
function utcDay(value: string) { return Date.parse(`${value}T00:00:00Z`) }

export function IterationProgressChart({ iteration, supported }: { iteration: Iteration; supported: boolean }) {
  const { t, language } = useUiLanguage()
  const formatTick = new Intl.DateTimeFormat(language === 'en' ? 'en-US' : 'zh-CN', { timeZone: 'UTC', month: 'numeric', day: 'numeric' })
  const seriesLabel = (key: typeof series[number][0], label: string) => t(label, ({ scope: 'Scope', started: 'Started', done: 'Completed' } as const)[key])
  const history: IterationProgressPoint[] = [...(iteration.progressHistory ?? [])]
    .filter(point => Number.isFinite(utcDay(point.date)) && [point.scope, point.started, point.done].every(value => Number.isFinite(value) && value >= 0))
    .sort((a, b) => a.date.localeCompare(b.date))
  if (!supported) return <p className="iteration-chart-empty">{t('当前服务未提供迭代历史数据。', 'Iteration history is unavailable on this server.')}</p>
  if (!history.length) return <p className="iteration-chart-empty">{t('暂无迭代进度记录。规划任务或启动迭代后会记录实际数据。', 'No progress records yet. Records appear when tasks are planned or the iteration starts.')}</p>

  const first = history[0]
  const scopeLabel = `${first.scope} ${first.scope === 1 ? 'task' : 'tasks'}`
  const datesLabel = `${history.length} recorded ${history.length === 1 ? 'date' : 'dates'}`
  const rangeStart = utcDay(iteration.startDate), rangeEnd = utcDay(iteration.endDate)
  const scheduled = Number.isFinite(rangeStart) && Number.isFinite(rangeEnd) && rangeStart <= rangeEnd
  const firstDay = utcDay(first.date), lastDay = utcDay(history[history.length - 1].date)
  const start = scheduled ? Math.min(rangeStart, firstDay) : firstDay
  const end = Math.max(scheduled ? rangeEnd : lastDay, lastDay, start + dayMs)
  const maximum = Math.max(1, ...history.flatMap(point => [point.scope, point.started, point.done]))
  const x = (time: number) => 38 + (time - start) / (end - start) * 540
  const y = (value: number) => 180 - value / maximum * 150
  const days = scheduled ? Math.floor((rangeEnd - rangeStart) / dayMs) + 1 : 0
  const plan: { time: number; value: number }[] = []
  if (days > 0 && days <= maxPlanDays) {
    const times = Array.from({ length: days }, (_, index) => rangeStart + index * dayMs)
    const workdays = times.filter(time => { const weekday = new Date(time).getUTCDay(); return weekday !== 0 && weekday !== 6 }).length
    if (workdays) {
      let elapsed = 0
      plan.push({ time: rangeStart, value: 0 })
      for (const time of times) {
        const weekday = new Date(time).getUTCDay()
        if (weekday !== 0 && weekday !== 6) elapsed++
        plan.push({ time, value: first.scope * elapsed / workdays })
      }
    }
  }
  return <section className="iteration-progress-chart" aria-label={t('迭代进度历史', 'Iteration progress history')}>
    <h3>{t('迭代进度历史', 'Iteration progress history')}</h3>
    <div className="iteration-chart-legend">
      {series.map(([key, label]) => <span key={key} data-series={key}><i aria-hidden="true" />{seriesLabel(key, label)}</span>)}
      {!!plan.length && <span data-series="plan" title={t(`以 ${first.date} 首次记录的范围 ${first.scope} 项为基准，按周一至周五均匀推进`, `Based on ${scopeLabel} recorded on ${first.date}, spread evenly across weekdays`)}><i aria-hidden="true" />{t('参考计划', 'Reference plan')}</span>}
    </div>
    {!scheduled && <p>{t('设定迭代日期后将显示参考计划。', 'Set iteration dates to show the reference plan.')}</p>}
    {days > maxPlanDays && <p>{t(`迭代跨度超过 ${maxPlanDays} 天，不绘制参考计划。`, `No reference plan is drawn for spans over ${maxPlanDays} days.`)}</p>}
    {days > 0 && days <= maxPlanDays && !plan.length && <p>{t('迭代日期内没有工作日，不绘制参考计划。', 'No reference plan is drawn because there are no working days.')}</p>}
    <svg viewBox="0 0 600 210" role="img" aria-label={t(`迭代进度历史，共 ${history.length} 个记录日期；下方可查看数据表`, `Iteration progress history with ${datesLabel}. Data table below.`)}>
      <line x1="38" y1="180" x2="578" y2="180" className="iteration-chart-axis" />
      <text x="30" y="34" textAnchor="end">{maximum}</text><text x="30" y="184" textAnchor="end">0</text>
      {!!plan.length && <polyline data-series="plan" points={plan.map(point => `${x(point.time)},${y(point.value)}`).join(' ')} />}
      {series.map(([key, label]) => <g key={key} data-series={key}>
        {history.length > 1 && <polyline points={history.map(point => `${x(utcDay(point.date))},${y(point[key])}`).join(' ')} />}
        {history.map((point, index) => {
          const px = x(utcDay(point.date)), py = y(point[key])
          const title = `${point.date} · ${seriesLabel(key, label)} ${point[key]}`
          return key === 'scope' ? <rect key={index} x={px - 3} y={py - 3} width="6" height="6"><title>{title}</title></rect>
            : key === 'started' ? <path key={index} d={`M ${px} ${py - 4} l 4 7 h -8 z`}><title>{title}</title></path>
              : <circle key={index} cx={px} cy={py} r="3.5"><title>{title}</title></circle>
        })}
      </g>)}
      <text x="38" y="202" textAnchor="start">{formatTick.format(start)}</text><text x="578" y="202" textAnchor="end">{formatTick.format(end)}</text>
    </svg>
    <Accordion type="single" collapsible><AccordionItem value="data"><AccordionTrigger>{t('查看记录数据', 'View recorded data')}</AccordionTrigger><AccordionContent>
      <Table aria-label={t('迭代进度记录', 'Iteration progress records')} wrapperProps={{ className: 'iteration-chart-table' }}><TableHeader><TableRow>
        <TableHead>{t('UTC 日期', 'UTC date')}</TableHead><TableHead>{t('任务范围', 'Scope')}</TableHead><TableHead>{t('已开始', 'Started')}</TableHead><TableHead>{t('已完成', 'Completed')}</TableHead>
      </TableRow></TableHeader><TableBody>{history.map((point, index) => <TableRow key={`${point.date}:${index}`}>
        <TableCell>{point.date}</TableCell><TableCell>{point.scope}</TableCell><TableCell>{point.started}</TableCell><TableCell>{point.done}</TableCell>
      </TableRow>)}</TableBody></Table>
    </AccordionContent></AccordionItem></Accordion>
  </section>
}
