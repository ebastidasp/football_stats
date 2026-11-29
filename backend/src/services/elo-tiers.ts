// API-Football IDs verified against seeders/football-league-catalog.json.
// Ordered by tier within each pyramid; include divisions, not separate playoff/cup IDs.
const pyramids = {
  England: [[39], [40], [41], [42], [43], [50, 51]],
  Germany: [[78], [79], [80], [83, 84, 85, 86, 87]],
  Spain: [[140], [141], [435, 436, 437, 438, 692], [875, 876, 877, 878, 879],
    [439, 440, 441, 442, 443, 444, 445, 446, 447, 448, 449, 450, 451, 452, 453, 454, 455, 456]],
  Italy: [[135], [136], [138, 942, 943], [426, 427, 428, 429, 430, 431, 432, 433, 434]],
  France: [[61], [62], [63], [67, 68, 69, 70], [461, 462, 463, 464, 465, 466, 467, 468, 469, 470, 471, 472, 1029]],
  Netherlands: [[88], [89], [492], [92, 93]],
  Portugal: [[94], [95], [865]],
  Brazil: [[71], [72], [75], [76]],
  Belarus: [[116], [117], [118]], // Premier League, 1. Division, 2. Division
  Iceland: [[164], [165], [166]], // Men's Úrvalsdeild, 1. Deild, 2. Deild
  Lithuania: [[362], [361]], // A Lyga, 1 Lyga
  'Faroe Islands': [[367], [366]], // Meistaradeildin, 1. Deild
}

export const tierByLeagueId: ReadonlyMap<number, number> = new Map(Object.values(pyramids)
  .flatMap((tiers) => tiers.flatMap((leagueIds, index) => leagueIds.map((id) => [id, index + 1] as const))))
