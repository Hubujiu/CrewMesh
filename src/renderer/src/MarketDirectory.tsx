import type { ReactNode } from 'react'
import { Button } from './ui-kit/Button'
import { Input } from './ui-kit/Input'
import { Search } from './ui-kit/icons'
import './market-browse.css'

export function MarketDirectoryToolbar({ search, searchLabel, placeholder, onSearchChange, onSearch, children }: {
  search: string
  searchLabel: string
  placeholder: string
  onSearchChange: (search: string) => void
  onSearch: () => void
  children: ReactNode
}) {
  return <form className="market-directory-controls" onSubmit={event => { event.preventDefault(); onSearch() }}>
    <div className="market-directory-query">
      <label className="ecosystem-search market-directory-search">
        <Search size={15} aria-hidden="true" />
        <Input type="search" aria-label={searchLabel} maxLength={200} placeholder={placeholder} value={search}
          onChange={event => onSearchChange(event.target.value)} />
      </label>
      <Button type="submit" variant="outline" size="sm">搜索</Button>
    </div>
    {children}
  </form>
}

export function MarketDirectoryCard({ name, subtitle, description, icon, ariaLabel, onOpen, children }: {
  name: string
  subtitle: string
  description: string
  icon: ReactNode
  ariaLabel?: string
  onOpen: () => void
  children: ReactNode
}) {
  return <Button type="button" variant="outline" className="market-listing-card" aria-label={ariaLabel} onClick={onOpen}>
    <span className="market-card-title">
      <span className="market-card-icon" aria-hidden="true">{icon}</span>
      <span><strong title={name}>{name}</strong>{subtitle && <small title={subtitle}>{subtitle}</small>}</span>
    </span>
    <span className="market-card-description">{description || '暂无描述'}</span>
    <span className="market-card-meta">{children}</span>
  </Button>
}
