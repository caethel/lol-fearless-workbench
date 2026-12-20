import {
  parseSliceData,
  type Champion,
  type DraftSlotRoleCounts,
  type DraftSlotRoleMatrix,
  type ObjectiveCounts,
  type ObjectiveData,
  type Role,
  type RoleSplitStats,
  type Slice3Data,
  type Slice3YearSlice,
  type SliceData,
  type Team,
  type YearSlice,
  objectiveKeys,
} from './lib/sliceData'

const championNames = [
  'Demo Champion 01', 'Demo Champion 02', 'Demo Champion 03', 'Demo Champion 04',
  'Demo Champion 05', 'Demo Champion 06', 'Demo Champion 07', 'Demo Champion 08',
  'Demo Champion 09', 'Demo Champion 10', 'Demo Champion 11', 'Demo Champion 12',
  'Demo Champion 13', 'Demo Champion 14', 'Demo Champion 15', 'Demo Champion 16',
  'Demo Champion 17', 'Demo Champion 18', 'Demo Champion 19', 'Demo Champion 20',
  'Demo Champion 21', 'Demo Champion 22', 'Demo Champion 23', 'Demo Champion 24',
]
const roles: Role[] = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']

function roleSplit(games: number, wins: number, share: number): RoleSplitStats {
  const blueGames = Math.ceil(games / 2)
  const redGames = games - blueGames
  const blueWins = Math.min(blueGames, Math.round(wins / 2))
  const redWins = Math.min(redGames, wins - blueWins)
  return {
    games,
    wins,
    role_share: share,
    blue_games: blueGames,
    blue_wins: blueWins,
    red_games: redGames,
    red_wins: redWins,
  }
}

function roleStatsFor(role: Role, games: number, wins: number) {
  return Object.fromEntries(roles.map((candidate) => [
    candidate,
    roleSplit(candidate === role ? games : 0, candidate === role ? wins : 0, candidate === role ? 1 : 0),
  ])) as Record<Role, RoleSplitStats>
}

function makeSlotCounts(blueGames: number, redGames: number, shift: number): DraftSlotRoleCounts {
  const slots = Object.fromEntries(
    [...Array.from({ length: 5 }, (_, index) => `B${index + 1}`),
      ...Array.from({ length: 5 }, (_, index) => `R${index + 1}`)].map((slot, index) => {
      const role = roles[(index % roles.length + shift) % roles.length] as Role
      return [slot, Object.fromEntries(roles.map((candidate) => [
        candidate, slot.startsWith('B')
          ? candidate === role ? blueGames : 0
          : candidate === role ? redGames : 0,
      ]))]
    }),
  ) as DraftSlotRoleMatrix['slots']
  const slotGames = Object.fromEntries(Object.keys(slots).map((slot) => [
    slot, slot.startsWith('B') ? blueGames : redGames,
  ]))
  const pickOrder = Object.fromEntries(Array.from({ length: 10 }, (_, index) => {
    const role = roles[index % roles.length] as Role
    const games = Math.ceil((blueGames + redGames) / 2)
    return [`P${index + 1}`, Object.fromEntries(roles.map((candidate) => [
      candidate, candidate === role ? games : 0,
    ]))]
  })) as DraftSlotRoleMatrix['pick_order']
  const pickOrderGames = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [
    `P${index + 1}`, Math.ceil((blueGames + redGames) / 2),
  ]))
  const lateHold = {
    Blue: Object.fromEntries(roles.map((role) => [
      role, (slots.B4 as Record<Role, number>)[role] + (slots.B5 as Record<Role, number>)[role],
    ])) as Record<Role, number>,
    Red: Object.fromEntries(roles.map((role) => [
      role, (slots.R4 as Record<Role, number>)[role] + (slots.R5 as Record<Role, number>)[role],
    ])) as Record<Role, number>,
  }
  const earlyHold = {
    Blue: Object.fromEntries(roles.map((role) => [
      role, (slots.B1 as Record<Role, number>)[role]
        + (slots.B2 as Record<Role, number>)[role]
        + (slots.B3 as Record<Role, number>)[role],
    ])) as Record<Role, number>,
    Red: Object.fromEntries(roles.map((role) => [
      role, (slots.R1 as Record<Role, number>)[role]
        + (slots.R2 as Record<Role, number>)[role]
        + (slots.R3 as Record<Role, number>)[role],
    ])) as Record<Role, number>,
  }
  return { blue_games: blueGames, red_games: redGames, slots, slot_games: slotGames,
    pick_order: pickOrder, pick_order_games: pickOrderGames, late_hold: lateHold, early_hold: earlyHold }
}

function makeMatrix(blueGames: number, redGames: number): DraftSlotRoleMatrix {
  const g1BlueGames = Math.ceil(blueGames * 0.58)
  const g1RedGames = Math.ceil(redGames * 0.58)
  const g1_2 = makeSlotCounts(g1BlueGames, g1RedGames, 0)
  const g3Plus = makeSlotCounts(blueGames - g1BlueGames, redGames - g1RedGames, 2)
  const addCounts = (left: DraftSlotRoleCounts, right: DraftSlotRoleCounts): DraftSlotRoleCounts => ({
    blue_games: left.blue_games + right.blue_games,
    red_games: left.red_games + right.red_games,
    slots: Object.fromEntries(Object.keys(left.slots).map((slot) => [
      slot,
      Object.fromEntries(roles.map((role) => [role, left.slots[slot][role] + right.slots[slot][role]])),
    ])) as DraftSlotRoleCounts['slots'],
    slot_games: Object.fromEntries(Object.keys(left.slot_games).map((slot) => [
      slot, left.slot_games[slot] + right.slot_games[slot],
    ])),
    pick_order: Object.fromEntries(Object.keys(left.pick_order).map((pick) => [
      pick,
      Object.fromEntries(roles.map((role) => [role, left.pick_order[pick][role] + right.pick_order[pick][role]])),
    ])) as DraftSlotRoleCounts['pick_order'],
    pick_order_games: Object.fromEntries(Object.keys(left.pick_order_games).map((pick) => [
      pick, left.pick_order_games[pick] + right.pick_order_games[pick],
    ])),
    early_hold: {
      Blue: Object.fromEntries(roles.map((role) => [role, (left.early_hold?.Blue[role] ?? 0) + (right.early_hold?.Blue[role] ?? 0)])) as Record<Role, number>,
      Red: Object.fromEntries(roles.map((role) => [role, (left.early_hold?.Red[role] ?? 0) + (right.early_hold?.Red[role] ?? 0)])) as Record<Role, number>,
    },
    late_hold: {
      Blue: Object.fromEntries(roles.map((role) => [role, left.late_hold.Blue[role] + right.late_hold.Blue[role]])) as Record<Role, number>,
      Red: Object.fromEntries(roles.map((role) => [role, left.late_hold.Red[role] + right.late_hold.Red[role]])) as Record<Role, number>,
    },
  })
  return {
    ...addCounts(g1_2, g3Plus),
    game_number_buckets: { all_games: addCounts(g1_2, g3Plus), g1_2, g3_plus: g3Plus },
  }
}

function makeMatchupRecord(games: number, wins: number) {
  const blueGames = Math.ceil(games / 2)
  const redGames = games - blueGames
  const blueWins = Math.min(blueGames, Math.round(wins * blueGames / Math.max(1, games)))
  const redWins = Math.min(redGames, wins - blueWins)
  const adjustedBlueWins = wins - redWins
  return {
    overall: { games, wins },
    sides: {
      Blue: { games: blueGames, wins: adjustedBlueWins },
      Red: { games: redGames, wins: redWins },
    },
  }
}

const champions: Champion[] = championNames.map((name, index) => {
  const picks2025 = 60 + (index % 5) * 10
  const picks2026 = 30 + (index % 4) * 10
  const picks = picks2025 + picks2026
  const wins = Math.round(picks * (0.45 + (index % 4) * 0.02))
  const championRole = roles[index % roles.length] as Role
  const wins2026 = Math.round(picks2026 * (0.45 + (index % 4) * 0.02))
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
    roleSplits: {
      all: roleStatsFor(championRole, picks, wins),
      y2026: roleStatsFor(championRole, picks2026, wins2026),
    },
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
  const totalGames = games2025 + games2026
  const totalWins = 38 + index * 4
  const wins2026 = Math.round(totalWins * games2026 / totalGames)
  const wins2025 = totalWins - wins2026
  return {
    id: `demo-team-${String(index + 1).padStart(2, '0')}`,
    name,
    gamesPlayed: games2025 + games2026,
    gamesPlayedByYear: { '2025': games2025, '2026': games2026 },
    winsBySide: { Blue: 20 + index * 2, Red: 18 + index * 2 },
    matchupRecord: {
      all: makeMatchupRecord(totalGames, wins2025 + wins2026),
      y2026: makeMatchupRecord(games2026, wins2026),
    },
    rolePools: Object.fromEntries((['all', 'y2026'] as YearSlice[]).map((slice) => [
      slice,
      Object.fromEntries(roles.map((role) => [role, Object.fromEntries(
        [0, 1, 2].map((offset) => {
          const champion = champions[(index * 3 + offset) % champions.length]
          const championRole = champion.allowedRoles[0]
          const count = (slice === 'all' ? 8 : 3) + ((index + offset) % 4)
          return [champion.key, championRole === role ? {
            games: count,
            wins: Math.round(count * 0.5),
            blue_games: Math.ceil(count / 2),
            red_games: Math.floor(count / 2),
          } : undefined]
        }).filter((entry): entry is [string, { games: number; wins: number; blue_games: number; red_games: number }] => entry[1] !== undefined),
      )])),
    ])) as NonNullable<Team['rolePools']>,
    draftSlotRoleMatrix: {
      all: makeMatrix(Math.ceil((games2025 + games2026) / 2), Math.floor((games2025 + games2026) / 2)),
      y2026: makeMatrix(Math.ceil(games2026 / 2), Math.floor(games2026 / 2)),
    },
    topPickedChampions: [0, 1, 2].map((offset) => {
      const champion = champions[(index * 3 + offset) % champions.length]
      return { key: champion.key, name: champion.name, picks: 20 + ((index + offset) % 4) * 5 }
    }),
  }
})

function makeObjectiveCounts(n: number, winRate: number): ObjectiveCounts {
  const aheadN = Math.floor(n * 0.36)
  const evenN = Math.floor(n * 0.36)
  const behindN = n - aheadN - evenN
  const aheadWins = Math.round(aheadN * Math.min(0.9, winRate + 0.08))
  const evenWins = Math.round(evenN * winRate)
  const behindWins = Math.round(behindN * Math.max(0.1, winRate - 0.08))
  return {
    ahead: { n: aheadN, wins: aheadWins },
    even: { n: evenN, wins: evenWins },
    behind: { n: behindN, wins: behindWins },
    total: { n, wins: aheadWins + evenWins + behindWins },
  }
}

function makeObjectiveSlice(year: YearSlice): ObjectiveData[YearSlice] {
  const leagueBase = year === 'all' ? 200 : 100
  const teamBase = year === 'all' ? 8 : 4
  return {
    league: Object.fromEntries(objectiveKeys.map((key, index) => [
      key, makeObjectiveCounts(leagueBase + index * 8, 0.5 + index * 0.01),
    ])) as ObjectiveData[YearSlice]['league'],
    teams: Object.fromEntries(teams.map((team, teamIndex) => [
      team.id,
      Object.fromEntries(objectiveKeys.map((key, objectiveIndex) => [
        key, makeObjectiveCounts(teamBase + teamIndex + objectiveIndex % 3, 0.48 + teamIndex * 0.01),
      ])),
    ])) as ObjectiveData[YearSlice]['teams'],
    team_games: Object.fromEntries(teams.map((team) => [
      team.id, year === 'all' ? team.gamesPlayed : team.gamesPlayedByYear['2026'],
    ])),
  }
}

const objectives: ObjectiveData = {
  meta: {
    gold_band: 1_000,
    excluded_mechanics: ['Atakhan', 'Blood Roses', 'Feats of Strength', 'Baron buff corruption'],
    objective_definitions: {
      baron: 'Each objective kill event.',
      elder_dragon: 'Each objective kill event.',
      elemental_drake: 'Specific elemental drake events only; generic dragon triggers are ignored.',
      rift_herald: 'Each objective kill event.',
      void_grubs: 'Each event counts one individual grub kill, not one spawn.',
    },
    sample_unit: 'n and wins count objective kill events.',
    void_grubs_counting: 'Each event counts one individual grub kill, not one spawn.',
  },
  all: makeObjectiveSlice('all'),
  y2026: makeObjectiveSlice('y2026'),
}

function makeSlice3YearSlice(year: YearSlice): Slice3YearSlice {
  const baselineGames = year === 'all' ? 200 : 80
  const blueWinsForBaseline = year === 'all' ? 108 : 44
  const redWinsForBaseline = baselineGames - blueWinsForBaseline
  const teamData = Object.fromEntries(teams.map((team, teamIndex) => {
    const teamGames = year === 'all' ? team.gamesPlayed : team.gamesPlayedByYear['2026']
    const makeBanBucket = (limit: number, offset: number) => ({
      games: teamGames,
      champions: [0, 1, 2].map((itemIndex) => {
        const champion = champions[(teamIndex * 3 + itemIndex + offset) % champions.length]
        return { champion_key: champion.key, champion_name: champion.name, n: Math.min(teamGames, limit + itemIndex) }
      }),
    })
    const duoGames = Math.min(teamGames, year === 'all' ? 12 + teamIndex : 4 + teamIndex % 4)
    const duoWins = Math.round(duoGames * (0.46 + (teamIndex % 4) * 0.02))
    const makeDuo = (offset: number) => {
      const championA = champions[(teamIndex * 3 + offset) % champions.length]
      const championB = champions[(teamIndex * 3 + offset + 1) % champions.length]
      const blueGames = Math.ceil(duoGames / 2)
      return {
        champion_a: { champion_key: championA.key, champion_name: championA.name },
        champion_b: { champion_key: championB.key, champion_name: championB.name },
        games: duoGames,
        wins: duoWins,
        blue_games: blueGames,
        red_games: duoGames - blueGames,
        baseline_rate: 0.5,
        delta_a: (teamIndex - 4) * 0.004,
        delta_b: (offset - 1) * 0.006,
        synergy: (teamIndex % 5 - 2) * 0.003,
      }
    }
    return [team.id, {
      id: team.id,
      name: team.name,
      games: teamGames,
      bans: {
        bp1_made: makeBanBucket(Math.min(3, Math.floor(teamGames / 3)), 0),
        bp1_faced: makeBanBucket(Math.min(3, Math.floor(teamGames / 3)), 1),
        bp2_made: makeBanBucket(Math.min(2, Math.floor(teamGames / 4)), 2),
        bp2_faced: makeBanBucket(Math.min(2, Math.floor(teamGames / 4)), 3),
      },
      duos: { 'JGL+MID': [makeDuo(0)], 'BOT+SUP': [makeDuo(2)] },
      verified_duos: { 'JGL+MID': [], 'BOT+SUP': [] },
    }]
  })) as Slice3YearSlice['teams']
  const blindability = champions.map((champion, index) => {
    const role = champion.allowedRoles[0] as Role
    const stats = champion.roleSplits?.[year]?.[role]
    const games = stats?.games ?? 0
    const wins = stats?.wins ?? 0
    const nextChampion = champions[(index + 1) % champions.length]
    const deltaEb = (index % 7 - 3) * 0.006
    const matchupGames = Math.min(games, 3)
    const expectedDelta = deltaEb - ((index + 1) % 7 - 3) * 0.006
    const excessDelta = matchupGames ? -0.018 : 0
    const rawPairDelta = expectedDelta + (matchupGames ? excessDelta * (matchupGames + 10) / matchupGames : 0)
    return {
      champion_key: champion.key,
      champion_name: champion.name,
      role,
      games,
      wins,
      blue_games: stats?.blue_games ?? 0,
      red_games: stats?.red_games ?? 0,
      delta_eb: deltaEb,
      downside: (index % 4) * 0.004,
      blind: deltaEb - (index % 4) * 0.004,
      observed_opponents: 6 + index % 3,
      total_opponents: 10,
      q_covered: 0.72 + (index % 3) * 0.06,
      top_matchups: [{
        opp: nextChampion.name,
        champion_key: nextChampion.key,
        champion_name: nextChampion.name,
        games: matchupGames,
        wins: Math.min(wins, 1),
        raw_pair_delta: rawPairDelta,
        e_delta: expectedDelta,
        excess_delta: excessDelta,
        delta: excessDelta,
      }],
    }
  })
  const responseN = year === 'all' ? 24 : 10
  const responsePatterns = champions.map((champion, index) => {
    const reply = champions[(index + 1) % champions.length]
    return {
      champion_key: champion.key,
      champion_name: champion.name,
      rotation: ['P1', 'P2-P3', 'P4-P5', 'P7', 'P8-P9'][index % 5],
      N: responseN,
      replies: [{
        champion_key: reply.key,
        champion_name: reply.name,
        n: Math.min(responseN, Math.max(1, Math.floor(responseN * (0.25 + (index % 3) * 0.1)))),
        N: responseN,
      }],
    }
  })
  const allReplies = responsePatterns.map((pattern, index) => {
    const reply = champions[(index + 1) % champions.length]
    const rate = pattern.replies[0].n / pattern.N
    const baselineRate = 0.1
    return {
      ...pattern,
      replies: [{
        ...pattern.replies[0],
        role: reply.allowedRoles[0] as Role,
        rate,
        baseline_N: responseN * 10,
        baseline_rate: baselineRate,
        lift: rate - baselineRate,
      }],
    }
  })
  const thisRoleOnly = champions.map((champion, index) => {
    const reply = champions[(index + 1) % champions.length]
    const role = champion.allowedRoles[0] as Role
    const replyRate = Math.min(responseN, Math.max(1, Math.floor(responseN * (0.25 + (index % 3) * 0.1)))) / responseN
    const baselineRate = 0.1
    return {
      champion_key: champion.key,
      champion_name: champion.name,
      role,
      N: responseN,
      replies: [{
        champion_key: reply.key,
        champion_name: reply.name,
        role,
        n: Math.round(replyRate * responseN),
        N: responseN,
        rate: replyRate,
        baseline_N: responseN * 10,
        baseline_rate: baselineRate,
        lift: replyRate - baselineRate,
      }],
    }
  })
  return {
    games: baselineGames,
    incomplete_ban_games: 0,
    team_games: baselineGames * 2,
    league_baseline: 0.5,
    baselines: {
      Blue: { games: baselineGames, wins: blueWinsForBaseline, p_base: blueWinsForBaseline / baselineGames },
      Red: { games: baselineGames, wins: redWinsForBaseline, p_base: redWinsForBaseline / baselineGames },
    },
    blindability,
    teams: teamData,
    response_patterns: responsePatterns,
    response_modes: { this_role_only: thisRoleOnly, all_replies: allReplies },
  }
}

const slice3: Slice3Data = {
  meta: {
    hyperparameters: { m: 20, m_pair: 10, m_syn: 10, beta: 1 },
    downside_method: 'Expected-centered excess; observed pairs only (n_pair >= 1), no extra floor; excess_delta = n_pair / (n_pair + m_pair) * (raw_pair_delta - e_delta); Downside = sqrt(sum(q(e) * min(0, excess_delta)^2)).',
  },
  all: makeSlice3YearSlice('all'),
  y2026: makeSlice3YearSlice('y2026'),
}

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
  slice2: {
    teamGames: games * 2,
    teamGamesByYear: { '2025': 240, '2026': 160 },
    priorDisagreements: 75,
    assignments: games * 10,
    priorDisagreementRate: 75 / (games * 10),
    deltaConfidence: { min: 0.05, p25: 0.7, p50: 1.4, p75: 2.1, p90: 3.2, p95: 4.1, max: 6.7 },
  },
}, objectives, slice3)