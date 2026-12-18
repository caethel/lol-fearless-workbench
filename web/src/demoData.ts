import { parseSliceData, type Champion, type SliceData, type Team } from './lib/sliceData'

const championNames = [
  'Demo Champion 01', 'Demo Champion 02', 'Demo Champion 03', 'Demo Champion 04',
  'Demo Champion 05', 'Demo Champion 06', 'Demo Champion 07', 'Demo Champion 08',
  'Demo Champion 09', 'Demo Champion 10', 'Demo Champion 11', 'Demo Champion 12',
  'Demo Champion 13', 'Demo Champion 14', 'Demo Champion 15', 'Demo Champion 16',
  'Demo Champion 17', 'Demo Champion 18', 'Demo Champion 19', 'Demo Champion 20',
  'Demo Champion 21', 'Demo Champion 22', 'Demo Champion 23', 'Demo Champion 24',
]
const roles = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

const champions: Champion[] = championNames.map((name, index) => {
  const picks2025 = 60 + (index % 5) * 10
  const picks2026 = 30 + (index % 4) * 10
  const picks = picks2025 + picks2026
  const wins = Math.round(picks * (0.45 + (index % 4) * 0.02))
  return {
    key: `demo-champion-${String(index + 1).padStart(2, '0')}`,
    id: `DemoChampion${String(index + 1).padStart(2, '0')}`,
    name,
    allowedRoles: [roles[index % roles.length]],
    totalPicks: picks,
    totalBans: 20 + (index % 5) * 10,
    picksByYear: { '2025': picks2025, '2026': picks2026 },
    pickWinrate: wins / picks,
    pickWinCounts: { wins, picks },
  }
})

const teamNames = [
  'Northstar Club', 'Pinecone Gaming', 'Copperfield Esports', 'Cloud Harbor',
  'Mosaic United', 'Riverstone Team', 'Juniper Squad', 'Bluebird Collective',
  'Sundial Gaming',
]

const teams: Team[] = teamNames.map((name, index) => {
  const games2025 = 30 + index * 4
  const games2026 = 10 + index * 2
  return {
    id: `demo-team-${String(index + 1).padStart(2, '0')}`,
    name,
    gamesPlayed: games2025 + games2026,
    gamesPlayedByYear: { '2025': games2025, '2026': games2026 },
    winsBySide: { Blue: 20 + index * 2, Red: 18 + index * 2 },
    topPickedChampions: [0, 1, 2].map((offset) => {
      const champion = champions[(index * 3 + offset) % champions.length]
      return { key: champion.key, name: champion.name, picks: 20 + ((index + offset) % 4) * 5 }
    }),
  }
})

const games = 200
const blueWins = 108
const redWins = games - blueWins

export const demoData: SliceData = parseSliceData(champions, teams, {
  validSeries: 100,
  games,
  blueWins,
  redWins,
  blueWinrate: blueWins / games,
  redWinrate: redWins / games,
  gamesByYear: { '2025': 120, '2026': 80 },
  seriesByFormat: { Bo1: 60, Bo3: 30, Bo5: 10 },
})