import { Alert, App, Button, Form, Input } from 'antd'
import { useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import { useMockApi } from '../config/env'
import { errorMessage, isRequestCancelled } from '../services/api'

export default function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const { signIn } = useAuth()
  const { message } = App.useApp()
  const { state } = useLocation()
  const signup = mode === 'signup'
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const active = useRef<AbortController | null>(null)

  useLayoutEffect(() => () => active.current?.abort(), [])

  async function submit(values: unknown) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setPending(true)
    setError('')
    try {
      const detail = await signIn(mode, values, controller.signal)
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

  return (
    <section className="auth-card">
      <span className="eyebrow">Your dashboard</span>
      <h1>{signup ? 'Create an account' : 'Log in'}</h1>
      <p className="muted">{signup ? 'Join Football Stats to explore league statistics.' : 'Log in to continue to your football dashboard.'}</p>
      {useMockApi && <Alert type="info" title="Demo mode" description={signup ? 'Use a made-up email and password.' : 'Use demo@football-stats.test for a regular user or demo-admin@football-stats.test for an administrator. Both use football-stats-demo.'} />}
      {error && <Alert type="error" title={error} role="alert" />}
      <Form name={mode} layout="vertical" onFinish={submit} requiredMark={false} disabled={pending}>
        {signup && <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Enter your name.' }]}><Input autoComplete="name" maxLength={80} /></Form.Item>}
        <Form.Item name="email" label="Email" rules={[{ required: true, message: 'Enter your email address.' }]}><Input type="email" autoComplete="email" /></Form.Item>
        <Form.Item name="password" label="Password" rules={[{ required: true, message: 'Enter your password.' }, ...(signup ? [{ min: 8, message: 'Use at least 8 characters.' }] : [])]}><Input.Password autoComplete={signup ? 'new-password' : 'current-password'} /></Form.Item>
        {signup && (
          <Form.Item
            name="confirmPassword"
            label="Confirm password"
            dependencies={['password']}
            validateFirst
            rules={[
              { required: true, message: 'Confirm your password.' },
              ({ getFieldValue }) => ({
                async validator(_, value: string) {
                  if (value !== getFieldValue('password')) throw new Error('Passwords do not match.')
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        )}
        <Button type="primary" htmlType="submit" size="large" loading={pending} block>{signup ? 'Sign up' : 'Log in'}</Button>
      </Form>
      <p className="auth-switch">{signup ? 'Already have an account? ' : 'New to Football Stats? '}<Link to={signup ? '/login' : '/signup'} state={state}>{signup ? 'Log in' : 'Sign up'}</Link></p>
    </section>
  )
}
