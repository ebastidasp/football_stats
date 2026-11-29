import { ArrowRightOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'
import { leagues } from '../constants/leagues'

export function Home() {
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <span className="eyebrow">The football stats hub</span>
          <h1>Follow the game.<br /> <em>Know the numbers.</em></h1>
          <p>Download match or team data as CSV for any league imported into Football Stats, wherever it’s played.</p>
          <div className="hero-actions"><Link className="pill" to="/signup">Get started <ArrowRightOutlined /></Link><Link className="pill secondary" to="/about">About Football Stats</Link></div>
        </div>
        <div className="pitch" aria-hidden="true"><div className="pitch-lines"><div className="pitch-circle" /><div className="pitch-box top" /><div className="pitch-box bottom" /><i className="pitch-dot dot-one" /><i className="pitch-dot dot-two" /><i className="pitch-dot dot-three" /></div><span>01 / THE PITCH</span></div>
      </section>
      <section className="league-section" aria-labelledby="leagues-heading">
        <span className="eyebrow">Dashboard preview</span>
        <h2 id="leagues-heading">Sample leagues</h2>
        <ul className="league-grid">
          {leagues.map((league) => <li key={league.id}><span className="league-code" style={{ background: league.color }}>{league.code}</span><strong>{league.name}</strong><span className="muted">{league.country}</span></li>)}
        </ul>
      </section>
    </>
  )
}
