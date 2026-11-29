export function parsePositiveId(value: string | null | undefined) {
  if (!value || !/^[0-9]+$/.test(value)) return undefined
  const id = Number(value)
  return Number.isInteger(id) && id > 0 && id <= 2_147_483_647 ? id : undefined
}
