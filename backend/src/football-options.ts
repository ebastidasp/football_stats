export function getImportSeasons() {
  const currentYear = new Date().getUTCFullYear()
  const seasons: number[] = []
  for (let year = currentYear; year >= 2019; year--) seasons.push(year)
  return seasons
}
