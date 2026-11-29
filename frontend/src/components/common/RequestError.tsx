import { Alert, Button } from 'antd'
import { ApiError } from '../../services/api'

export function RequestError({ title, error, retry }: { title: string; error: unknown; retry?: () => void }) {
  const status = error instanceof ApiError ? error.status : undefined
  const detail = status === 401 ? 'Your session has ended. Sign in again.'
    : status === 403 ? 'You do not have permission to do this.'
    : error instanceof ApiError ? error.message : 'Check your connection and try again.'
  return <>
    <Alert type="error" title={title} description={detail} />
    {retry && status !== 401 && status !== 403 && <Button className="retry-button" onClick={retry}>Try again</Button>}
  </>
}
