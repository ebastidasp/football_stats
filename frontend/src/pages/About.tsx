import { ArrowRightOutlined, BarChartOutlined, CalendarOutlined, TrophyOutlined } from '@ant-design/icons'
import { Link } from 'react-router-dom'

const features = [
  { icon: TrophyOutlined, title: 'League overview', description: 'Compare imported seasons and open a league’s played results.' },
  { icon: CalendarOutlined, title: 'Today’s Games', description: 'See saved fixtures and results for today in your local time.' },
  { icon: BarChartOutlined, title: 'Team Profiles', description: 'See current Elo, goal averages, and recent results for a team.' },
]

export function About() {
  return (
    <div className="about-page">
      <span className="eyebrow">About Football Stats</span>
      <h1>See how the leagues stack up.</h1>
      <p className="lede">Football Stats lets you explore imported leagues from around the world. Open Downloads in the dashboard to export matches or teams for a specific league and season.</p>
      <section aria-labelledby="dashboard-features"><h2 id="dashboard-features">Inside the dashboard</h2><div className="feature-grid">
        {features.map(({ icon: Icon, title, description }) => <article key={title}><Icon /><h3>{title}</h3><p className="muted">{description}</p></article>)}
      </div></section>
      <Link className="pill" to="/signup">Create an account <ArrowRightOutlined /></Link>
    </div>
  )
}
