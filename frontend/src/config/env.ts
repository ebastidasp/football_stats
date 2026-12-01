export const apiBasePath = '/api/v1'
const defaultApiBase = import.meta.env.DEV ? `http://localhost:3000${apiBasePath}` : apiBasePath

export const useMockApi = import.meta.env.DEV && import.meta.env.VITE_USE_MOCK_API === 'true'
export const apiBase = useMockApi ? apiBasePath : (import.meta.env.VITE_API_BASE_URL?.trim() || defaultApiBase).replace(/\/+$/, '')
