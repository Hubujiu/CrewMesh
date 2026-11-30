import { useId } from 'react'

export function CrewMeshLogo({
  size = 24,
  className,
  label,
}: {
  size?: number
  className?: string
  label?: string
}) {
  const uid = useId().replace(/:/g, '')
  const bgId = `${uid}-bg`
  const sheenId = `${uid}-sheen`
  const glowId = `${uid}-glow`
  const hubAuraId = `${uid}-aura`
  const rimId = `${uid}-rim`
  const arcId = `${uid}-arc`
  const strutId = `${uid}-strut`
  const tipId = `${uid}-tip`
  const coreId = `${uid}-core`
  const clipId = `${uid}-clip`

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      fill="none"
      className={className ? `crewmesh-logo ${className}` : 'crewmesh-logo'}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <linearGradient id={bgId} x1="64" y1="28" x2="452" y2="488" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="48%" stopColor="#2050D5" />
          <stop offset="100%" stopColor="#0F1B44" />
        </linearGradient>
        <radialGradient id={sheenId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(148 96) rotate(40) scale(340 265)">
          <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.34" />
          <stop offset="52%" stopColor="#60A5FA" stopOpacity="0.09" />
          <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={glowId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(416 430) rotate(-135) scale(250 220)">
          <stop offset="0%" stopColor="#6366F1" stopOpacity="0.36" />
          <stop offset="100%" stopColor="#1E1B4B" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={hubAuraId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(268 256) scale(142)">
          <stop offset="0%" stopColor="#67E8F9" stopOpacity="0.38" />
          <stop offset="50%" stopColor="#38BDF8" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={rimId} x1="256" y1="20" x2="256" y2="492" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.42" />
          <stop offset="40%" stopColor="#FFFFFF" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#93C5FD" stopOpacity="0.16" />
        </linearGradient>
        <linearGradient id={arcId} x1="144" y1="132" x2="368" y2="380" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="60%" stopColor="#F0F7FF" />
          <stop offset="100%" stopColor="#BAE6FD" />
        </linearGradient>
        <linearGradient id={strutId} x1="144" y1="256" x2="360" y2="256" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#DBEAFE" stopOpacity="0.62" />
          <stop offset="55%" stopColor="#E0F2FE" stopOpacity="0.82" />
          <stop offset="100%" stopColor="#67E8F9" stopOpacity="0.68" />
        </linearGradient>
        <linearGradient id={tipId} x1="336" y1="144" x2="380" y2="368" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#CFFAFE" />
          <stop offset="100%" stopColor="#67E8F9" />
        </linearGradient>
        <linearGradient id={coreId} x1="246" y1="226" x2="298" y2="286" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="100%" stopColor="#A5F3FC" />
        </linearGradient>
        <clipPath id={clipId}>
          <rect x="20" y="20" width="472" height="472" rx="110" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect x="20" y="20" width="472" height="472" rx="110" fill={`url(#${bgId})`} />
        <rect x="20" y="20" width="472" height="472" rx="110" fill={`url(#${sheenId})`} />
        <rect x="20" y="20" width="472" height="472" rx="110" fill={`url(#${glowId})`} />
        <g stroke="#FFFFFF" strokeOpacity="0.055" strokeWidth="1.5">
          <path d="M138 20V492M256 20V492M374 20V492" />
          <path d="M20 138H492M20 256H492M20 374H492" />
          <circle cx="268" cy="256" r="174" strokeOpacity="0.08" />
        </g>
        <circle cx="268" cy="256" r="142" fill={`url(#${hubAuraId})`} />
      </g>

      <rect x="21.5" y="21.5" width="469" height="469" rx="108.5" stroke={`url(#${rimId})`} strokeWidth="3" />

      <g>
        <g stroke={`url(#${strutId})`} strokeWidth="11" strokeLinecap="round">
          <line x1="144" y1="256" x2="268" y2="256" />
          <line x1="214" y1="144" x2="268" y2="256" />
          <line x1="214" y1="368" x2="268" y2="256" />
          <line x1="268" y1="256" x2="351" y2="164" strokeOpacity="0.7" />
          <line x1="268" y1="256" x2="351" y2="348" strokeOpacity="0.7" />
        </g>

        <path
          d="M 351 164 A 124 124 0 1 0 351 348"
          stroke={`url(#${arcId})`}
          strokeWidth="28"
          strokeLinecap="round"
        />

        <circle cx="144" cy="256" r="22" fill="#FFFFFF" />
        <circle cx="144" cy="256" r="7.5" fill="#2563EB" fillOpacity="0.45" />
        <circle cx="214" cy="144" r="19" fill="#FFFFFF" />
        <circle cx="214" cy="144" r="6" fill="#2563EB" fillOpacity="0.38" />
        <circle cx="214" cy="368" r="19" fill="#FFFFFF" />
        <circle cx="214" cy="368" r="6" fill="#2563EB" fillOpacity="0.38" />

        <circle cx="351" cy="164" r="24" fill={`url(#${tipId})`} />
        <circle cx="351" cy="164" r="10.5" fill="#1D4ED8" fillOpacity="0.54" />
        <circle cx="351" cy="348" r="24" fill={`url(#${tipId})`} />
        <circle cx="351" cy="348" r="10.5" fill="#1D4ED8" fillOpacity="0.54" />

        <circle cx="268" cy="256" r="41" fill="#15328E" stroke="#E0F2FE" strokeWidth="6.5" />
        <path
          d="M268 229 C270.8 245 278.8 253 295 256 C278.8 259 270.8 267 268 283 C265.2 267 257.2 259 241 256 C257.2 253 265.2 245 268 229 Z"
          fill={`url(#${coreId})`}
        />
      </g>
    </svg>
  )
}
