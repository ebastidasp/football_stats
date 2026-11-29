import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import InputAdornment from '@mui/material/InputAdornment'
import Paper from '@mui/material/Paper'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useMockApi } from '../config/env'
import { errorMessage, isRequestCancelled } from '../services/http'
import { Notice } from '../components/common/Notice'
import { useToast } from '../hooks/useToast'

export default function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { signIn } = useAuth()
  const message = useToast()
  const { state } = useLocation()
  const signup = mode === 'signup'
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [values, setValues] = useState({ name: '', email: '', password: '', confirmPassword: '' })
  const [validated, setValidated] = useState(false)
  const [visible, setVisible] = useState({ password: false, confirmPassword: false })
  const active = useRef<AbortController | null>(null)

  useLayoutEffect(() => () => active.current?.abort(), [])

  const errors = {
    name: signup && !values.name.trim() ? 'Enter your name.' : '',
    email: !values.email ? 'Enter your email address.' : '',
    password: !values.password ? 'Enter your password.' : signup && values.password.length < 8 ? 'Use at least 8 characters.' : '',
    confirmPassword: !signup ? '' : !values.confirmPassword ? 'Confirm your password.'
      : values.confirmPassword !== values.password ? 'Passwords do not match.' : '',
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (active.current) return
    setValidated(true)
    const firstInvalid = Object.entries(errors).find(([, value]) => value)?.[0]
    if (firstInvalid) {
      (event.currentTarget.elements.namedItem(firstInvalid) as HTMLInputElement | null)?.focus()
      return
    }
    const controller = new AbortController()
    active.current = controller
    setPending(true)
    setError('')
    try {
      const detail = await signIn(mode, signup ? values : { email: values.email, password: values.password }, controller.signal)
      if (!controller.signal.aborted) void message.success(detail ?? (signup ? 'Account created successfully.' : 'Signed in successfully.'))
    } catch (failure) {
      if (isRequestCancelled(failure, controller.signal)) return
      const detail = errorMessage(failure)
      setError(detail)
      void message.error(detail)
    } finally {
      active.current = null
      if (!controller.signal.aborted) setPending(false)
    }
  }

  function field(name: keyof typeof values, label: string, autoComplete: string) {
    const secret = name === 'password' || name === 'confirmPassword'
    return <TextField name={name} label={label} value={values[name]} autoComplete={autoComplete}
      type={secret ? (visible[name] ? 'text' : 'password') : name === 'email' ? 'email' : 'text'}
      onChange={(event) => setValues((current) => ({ ...current, [name]: event.target.value }))}
      disabled={pending} error={validated && !!errors[name]} helperText={validated && errors[name]}
      slotProps={{
        htmlInput: { 'aria-required': true, maxLength: name === 'name' ? 80 : undefined },
        input: secret ? { endAdornment: <InputAdornment position="end">
          <IconButton edge="end" disabled={pending} aria-label={`${visible[name] ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => setVisible((current) => ({ ...current, [name]: !current[name] }))}>
            {visible[name] ? <VisibilityOff /> : <Visibility />}
          </IconButton>
        </InputAdornment> } : undefined,
      }} />
  }

  return (
    <Paper component="section" variant="outlined" className="auth-card" sx={{ maxWidth: 450, mx: 'auto', p: { xs: 2, sm: 4 } }}>
      <span className="eyebrow">Your dashboard</span>
      <h1>{signup ? 'Create an account' : 'Log in'}</h1>
      <p className="muted">{signup ? 'Join Football Stats to explore league statistics.' : 'Log in to continue to your football dashboard.'}</p>
      {useMockApi && <Notice severity="info" title="Demo mode">{signup ? 'Use a made-up email and password.' : 'Use demo@football-stats.test for a regular user or demo-admin@football-stats.test for an administrator. Both use football-stats-demo.'}</Notice>}
      {error && <Notice severity="error" title={error} />}
      <Stack component="form" name={mode} onSubmit={submit} spacing={2} sx={{ mt: 2 }}>
        {signup && field('name', 'Name', 'name')}
        {field('email', 'Email', 'email')}
        {field('password', 'Password', signup ? 'new-password' : 'current-password')}
        {signup && field('confirmPassword', 'Confirm password', 'new-password')}
        <Button variant="contained" type="submit" size="large" loading={pending} fullWidth>{signup ? 'Sign up' : 'Log in'}</Button>
      </Stack>
      <p className="auth-switch">{signup ? 'Already have an account? ' : 'New to Football Stats? '}<Link to={signup ? '/login' : '/signup'} state={state}>{signup ? 'Log in' : 'Sign up'}</Link></p>
    </Paper>
  )
}
