import { ExternalLink, GitCommitHorizontal, GitPullRequest } from './ui-kit/icons'
import type { GitHubTaskLink } from '../../shared/github-tasks'
import { Button } from './ui-kit/Button'

const pullRequestStates = { open: '开放', draft: '草稿', closed: '已关闭', merged: '已合并' }

export function TaskCodeLinks({ links, open, provider = 'GitHub' }: { links: GitHubTaskLink[]; open: (url: string) => void; provider?: 'GitHub' | 'GitLab' | 'Gitee' | 'GitCode' | '腾讯工蜂' | 'Azure Repos' }) {
  if (!links.length) return null
  const section = `${provider} 代码关联`
  return <section className="project-detail-section" aria-label={section}>
    <h3>{section}</h3>
    {links.map(link => {
      const pullRequest = link.kind === 'pull_request'
      const Icon = pullRequest ? GitPullRequest : GitCommitHorizontal
      const reference = pullRequest ? `${provider === 'GitLab' || provider === '腾讯工蜂' ? '!' : '#'}${link.id}` : link.id.slice(0, 7)
      const state = link.state && pullRequestStates[link.state]
      const details = [state, link.authorName].filter(Boolean).join(' · ')
      return <Button type="button" className="project-detail-row task-code-link" key={`${link.source ?? ''}:${link.kind}:${link.repository}:${link.id}`}
        title={`${link.repository} ${reference} · ${link.title}`} onClick={() => open(link.url)}>
        <Icon size={15} aria-hidden="true" />
        <span>{reference}</span>
        <strong>{link.title || link.repository}</strong>
        {details && <small title={details}>{details}</small>}
        <ExternalLink size={13} aria-hidden="true" />
      </Button>
    })}
  </section>
}
