import { useState } from 'react'

function safeLogoUrl(value: string | null) {
  if (!value) return null
  try {
    const url = new URL(value)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}

export function TeamLogo({ name, url }: { name: string; url: string | null }) {
  const [failed, setFailed] = useState<string | null>(null)
  const src = safeLogoUrl(url)
  return src && failed !== src
    ? <img className="team-logo" src={src} alt="" width={28} height={28} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
    : <span className="team-logo team-logo-fallback" aria-hidden="true">{name.trim().slice(0, 1).toUpperCase() || '–'}</span>
}
