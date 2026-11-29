export const localKickoff = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

const statuses: Readonly<Record<string, string>> = {
  NS: 'Scheduled', TBD: 'Time to be confirmed', FT: 'Full time', AET: 'After extra time', PEN: 'After penalties',
  '1H': 'First half', HT: 'Half-time', '2H': 'Second half', ET: 'Extra time', BT: 'Break', P: 'Penalties',
  PST: 'Postponed', CANC: 'Cancelled', ABD: 'Abandoned', SUSP: 'Suspended', INT: 'Interrupted', LIVE: 'In progress',
  AWD: 'Awarded', WO: 'Walkover',
}

export function matchStatus(status: string) {
  return Object.hasOwn(statuses, status) ? statuses[status] : status
}

export function isMatchStatisticsEligible(status: string) {
  return status === 'FT' || status === 'AET' || status === 'PEN'
}
