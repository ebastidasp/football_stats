import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'

export function NotFound() {
  const { user } = useAuth()
  const { key } = useLocation()
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Page not found | Football Stats'
    headingRef.current?.focus()
    return () => { document.title = previousTitle }
  }, [key])

  return (
    <Box component="main" aria-labelledby="not-found-heading" sx={{
      minHeight: '100dvh', display: 'grid', placeItems: 'center', p: { xs: 2, sm: 4 },
    }}>
      <Paper variant="outlined" sx={{ width: 1, maxWidth: 'sm', p: { xs: 3, sm: 6 }, textAlign: 'center' }}>
        <Typography component="h1" id="not-found-heading" ref={headingRef} tabIndex={-1} sx={{
          fontSize: { xs: '1.75rem', sm: '2.5rem' }, fontWeight: 750, lineHeight: 1.15,
        }}>
          <Box component="span" sx={{ display: 'block', color: 'primary.main', fontSize: '1.5em' }}>404</Box>{' '}
          Page not found
        </Typography>
        <Typography color="text.secondary" sx={{ mt: 2, mb: 3 }}>
          The page you’re looking for may have moved or the address may be incorrect.
        </Typography>
        <Button component={Link} to={user ? '/dashboard' : '/'} variant="contained" size="large">
          {user ? 'Back to Dashboard' : 'Back to Home'}
        </Button>
      </Paper>
    </Box>
  )
}
