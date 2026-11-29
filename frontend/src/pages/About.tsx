import ArrowForward from '@mui/icons-material/ArrowForward'
import BarChart from '@mui/icons-material/BarChart'
import CalendarToday from '@mui/icons-material/CalendarToday'
import EmojiEvents from '@mui/icons-material/EmojiEventsOutlined'
import Button from '@mui/material/Button'
import { Link } from 'react-router-dom'

const features = [
  { icon: EmojiEvents, title: 'League overview', description: 'Compare imported seasons and open a league’s played results.' },
  { icon: CalendarToday, title: 'Today’s Games', description: 'See saved fixtures and results for today in your local time.' },
  { icon: BarChart, title: 'Team Profiles', description: 'See current Elo, goal averages, and recent results for a team.' },
]

export function About() {
  return (
    <div className="about-page">
      <span className="eyebrow">About Football Stats</span>
      <h1>See how the leagues stack up.</h1>
      <p className="lede">Football Stats lets you explore imported leagues from around the world. Open Downloads in the dashboard to export matches or teams for a specific league and season.</p>
      <section aria-labelledby="dashboard-features"><h2 id="dashboard-features">Inside the dashboard</h2><div className="feature-grid">
        {features.map(({ icon: Icon, title, description }) => <article key={title}><Icon color="primary" /><h3>{title}</h3><p className="muted">{description}</p></article>)}
      </div></section>
      <Button component={Link} to="/signup" variant="contained" endIcon={<ArrowForward />} sx={{ borderRadius: '999px' }}>Create an account</Button>
    </div>
  )
}
