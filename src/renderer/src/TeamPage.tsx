import type { ReactNode } from 'react'

export function TeamError({ error }: { error?: string }) {
  return error ? <p className="team-error" role="alert" data-feedback="error">{error}</p> : null
}

export function TeamPage({ title, children, actions, navigation }: { title: string; actions?: ReactNode; navigation?: ReactNode; children: ReactNode }) {
  return <div className="team-page">{navigation}<header className="team-page-heading"><h1>{title}</h1>{actions}</header>{children}</div>
}
