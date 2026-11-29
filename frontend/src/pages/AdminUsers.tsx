import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { App, Button, Table, type TableColumnsType } from 'antd'
import { useLayoutEffect, useRef } from 'react'
import { TablePagination } from '../components/common/TablePagination'
import { RequestError } from '../components/common/RequestError'
import { useAuth } from '../hooks/useAuth'
import { keepPageMetadata, useServerPagination } from '../hooks/useServerPagination'
import { useSignOutOnUnauthorized } from '../hooks/useSignOutOnUnauthorized'
import type { User } from '../schemas/auth'
import { api, ApiError, errorMessage, isRequestCancelled } from '../services/api'

export default function AdminUsers() {
  const { token, sessionId, signOut } = useAuth()
  const client = useQueryClient()
  const pagination = useServerPagination()
  const { message } = App.useApp()
  const active = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => active.current?.abort(), [sessionId, token])
  const usersKey = ['private', sessionId, 'admin-users']
  const queryKey = [...usersKey, pagination.size, pagination.offset]
  const users = useQuery({
    queryKey,
    placeholderData: keepPageMetadata(queryKey),
    queryFn: ({ signal }) => api.admin.users({ token: token!, signal }, { limit: pagination.size, offset: pagination.offset }),
    retry: false,
  })
  const access = useMutation({
    mutationFn: ({ id, enabled, signal }: { id: string; enabled: boolean; signal: AbortSignal }) =>
      api.admin.setImportAccess({ token: token!, signal }, id, enabled),
    networkMode: 'always',
  })
  useSignOutOnUnauthorized(users.error)

  async function changeAccess(row: User) {
    if (!token || active.current) return
    const controller = new AbortController()
    active.current = controller
    try {
      const updated = await access.mutateAsync({ id: row.id, enabled: !row.canImportFootball, signal: controller.signal })
      if (controller.signal.aborted) return
      client.setQueriesData<NonNullable<typeof users.data>>({ queryKey: usersKey }, (page) => page && ({
        ...page, rows: page.rows.map((row) => row.id === updated.id ? updated : row),
      }))
      void message.success(updated.message ?? `Football import access ${updated.canImportFootball ? 'granted' : 'revoked'}.`)
      void client.invalidateQueries({ queryKey: usersKey })
    } catch (error) {
      if (isRequestCancelled(error, controller.signal)) return
      void message.error(errorMessage(error))
      if (error instanceof ApiError && error.status === 401) signOut()
    } finally {
      active.current = null
    }
  }
  pagination.clamp(users.isPlaceholderData ? undefined : users.data?.total)

  const columns: TableColumnsType<User> = [
    { title: 'Name', dataIndex: 'name' },
    { title: 'Email', dataIndex: 'email' },
    { title: 'Role', dataIndex: 'role', render: (role: User['role']) => role === 'admin' ? 'Admin' : 'User' },
    { title: 'Live import access', render: (_, row) => row.role === 'admin' ? 'Implicit (admin)' : row.canImportFootball ? 'Granted' : 'Not granted' },
    { title: 'Action', render: (_, row) => {
      const action = row.canImportFootball ? 'Revoke' : 'Grant'
      return row.role === 'admin' ? '—' : <Button
        aria-label={`${action} live import access ${row.canImportFootball ? 'for' : 'to'} ${row.name} (${row.email})`}
        disabled={access.isPending && access.variables?.id !== row.id}
        loading={access.isPending && access.variables?.id === row.id}
        onClick={() => void changeAccess(row)}
      >{action}</Button>
    } },
  ]

  return <>
    <span className="eyebrow">Administration</span>
    <h1>Manage Users</h1>
    <p className="muted">Live access lets a user fetch or refresh data from API-Football when the provider is configured. All signed-in users can download saved CSVs.</p>
    <section className="table-panel" aria-label="User accounts">
      {access.error && !isRequestCancelled(access.error, access.variables?.signal) && <RequestError title="Could not update live import access" error={access.error} />}
      {access.isPending && <p role="status">Updating live import access…</p>}
      {access.isSuccess && !access.variables.signal.aborted && <p role="status">{access.data.canImportFootball
        ? `Live import access granted to ${access.data.name}.`
        : `Live import access revoked for ${access.data.name}.`}</p>}
      {users.isPending ? <p role="status">Loading users…</p> : users.isError
        ? <RequestError title="Could not load users" error={users.error} retry={() => void users.refetch()} />
        : <>
          <TablePagination {...pagination} label="User pages" total={users.data.total} rowCount={users.data.rows.length}
            loading={users.isPlaceholderData} disabled={access.isPending}
            onPageChange={(value) => { access.reset(); pagination.onPageChange(value) }}
            onSizeChange={(value) => { access.reset(); pagination.onSizeChange(value) }} />
          {users.isPlaceholderData ? null : users.data.rows.length ? <Table columns={columns} dataSource={users.data.rows} rowKey="id" pagination={false} scroll={{ x: 680 }} />
            : <p role="status">No users on this page.</p>}
        </>}
    </section>
  </>
}
