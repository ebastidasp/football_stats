import { Link } from 'react-router-dom'

export function Brand({ to = '/' }: { to?: string }) {
  return <Link className="brand" to={to} aria-label="Football Stats home"><span className="brand-mark" aria-hidden="true">◈</span>Football Stats<span className="brand-dot" aria-hidden="true">.</span></Link>
}
