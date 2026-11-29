import Button from '@mui/material/Button'
import { ApiError } from '../../services/http'
import { Notice } from './Notice'

export function RequestError({ title, error, retry }: { title: string; error: unknown; retry?: () => void }) {
  const status = error instanceof ApiError ? error.status : undefined
  const detail = status === 401 ? 'Your session has ended. Sign in again.'
    : status === 403 ? 'You do not have permission to do this.'
    : error instanceof ApiError ? error.message : 'Check your connection and try again.'
  return <>
    <Notice severity="error" title={title}>{detail}</Notice>
    {retry && status !== 401 && status !== 403 && <Button onClick={retry}>Try again</Button>}
  </>
}
