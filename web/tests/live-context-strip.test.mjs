import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'vite'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const vite = await createServer({
  configFile: './vite.config.ts',
  server: { middlewareMode: true },
  appType: 'custom',
})

try {
  const { getPaceCandidateScore } = await vite.ssrLoadModule('/src/lib/teamProfiles.ts')
  const { getDuoDisplay } = await vite.ssrLoadModule('/src/lib/duoPresentation.ts')
  const { getDraftDuoSuggestions, isViableRole, likelyPickRoles, rolePoolPresence } = await vite.ssrLoadModule('/src/lib/draftContext.ts')
  const { default: DraftContextStrip } = await vite.ssrLoadModule('/src/components/DraftContextStrip.tsx')
  const champions = JSON.parse(await readFile(new URL('../public/data/champions.json', import.meta.url), 'utf8'))
  const slice3 = JSON.parse(await readFile(new URL('../public/data/slice3.json', import.meta.url), 'utf8'))
  const teams = JSON.parse(await readFile(new URL('../public/data/teams.json', import.meta.url), 'utf8'))
  const championByNormalizedName = new Map(champions.flatMap((entry) => [
    [entry.name.toLowerCase().replace(/[^a-z0-9]/g, ''), entry],
    [entry.key.toLowerCase().replace(/[^a-z0-9]/g, ''), entry],
  ]))
  const championByKey = new Map(champions.map((entry) => [entry.key, entry]))
  const canonicalKey = (key) => championByNormalizedName.get(key.toLowerCase().replace(/[^a-z0-9]/g, ''))?.key ?? key

  for (const name of ['Nidalee', 'Ziggs']) {
    const champion = champions.find((entry) => entry.name === name)
    const splits = champion.roleSplits.all
    const totalRoleGames = Object.values(splits).reduce((total, role) => total + role.games, 0)
    assert.equal(getPaceCandidateScore(splits.TOP, totalRoleGames, 'all'), undefined,
      `${name} must not qualify for all-slice Pace TOP`)
  }

  const duo = (games, wins) => ({
    champion_a: { champion_key: 'a', champion_name: 'A' },
    champion_b: { champion_key: 'b', champion_name: 'B' },
    games, wins, blue_games: games, red_games: 0, baseline_rate: 0, delta_a: 0, delta_b: 0, synergy: 0,
    category: 'JGL+MID',
  })
  const fallback = getDuoDisplay([duo(3, 2)], false)
  assert.equal(fallback.fallback, true)
  assert.deepEqual(fallback.rows.map((row) => row.games), [3])
  assert.deepEqual(getDuoDisplay([duo(8, 4), duo(3, 2)], false).rows.map((row) => row.games), [8])
  assert.deepEqual(getDuoDisplay([duo(8, 4), duo(3, 2)], true).rows.map((row) => row.games), [3, 8])

  const pickOrder = { pick_order: { P1: { TOP: 3, JGL: 5, MID: 2, BOT: 4, SUP: 1 } }, pick_order_games: { P1: 10 } }
  assert.deepEqual(likelyPickRoles(pickOrder, 1, new Set(['TOP', 'JGL', 'BOT'])).map(({ role, rate }) => [role, rate]), [
    ['JGL', 0.5], ['BOT', 0.4],
  ])
  assert.equal(likelyPickRoles(undefined, 1, new Set(['TOP'])), null, 'missing pick-order denominator is unavailable')
  const pool = { one: { games: 12 }, two: { games: 4 } }
  assert.equal(rolePoolPresence(pool.one, pool), 0.75)
  assert.equal(rolePoolPresence(pool.one, {}), undefined, 'missing role-pool denominator is unavailable')

  const roleSample = { roleSplits: { all: { TOP: { games: 90 }, JGL: { games: 3 }, MID: { games: 0 }, BOT: { games: 0 }, SUP: { games: 0 } },
    y2026: { TOP: { games: 8 }, JGL: { games: 3 }, MID: { games: 0 }, BOT: { games: 0 }, SUP: { games: 0 } } } }
  assert.equal(isViableRole(roleSample, 'TOP', 'all'), true)
  assert.equal(isViableRole(roleSample, 'JGL', 'all'), false, 'fringe all-slice flex is excluded')
  assert.equal(isViableRole(roleSample, 'JGL', 'y2026'), true, 'qualifying 2026 flex remains available')

  const t1 = teams.find((team) => team.name === 'T1')
  const genG = teams.find((team) => team.name.startsWith('Gen.G'))
  assert.ok(t1 && genG, 'T1 and Gen.G team profiles are available')
  const getChampion = (name) => champions.find((champion) => champion.name === name)
  const getRolePick = (role, excluded) => champions.find((champion) => champion.roleSplits?.all?.[role]?.games > 0
    && !excluded.has(champion.key))
  const makeBoard = ({ yearSlice = 'all', includeLulu = true, phase = 'BAN PHASE 2', pickTurn = false,
    bannedChampionName, skipRedMid = false }) => {
    const excludedNames = ['Gwen', 'Rakan', 'Rell', 'Alistar', bannedChampionName,
      bannedChampionName === 'Azir' ? 'Orianna' : undefined]
    const used = new Set(excludedNames.map((name) => name && getChampion(name)?.key).filter(Boolean))
    const choose = (role, explicit) => {
      const champion = explicit ?? getRolePick(role, used)
      assert.ok(champion, `find ${role} pick`)
      used.add(champion.key)
      return { championKey: champion.key, championName: champion.name }
    }
    const redJgl = choose('JGL')
    const blueJgl = choose('JGL')
    const blueMid = choose('MID')
    const redMid = choose('MID')
    const yunara = choose('BOT', getChampion('Yunara'))
    const blueSup = choose('SUP', includeLulu ? getChampion('Lulu') : getRolePick('SUP', new Set([...used, getChampion('Lulu').key])))
    const picks = [
      { ...redJgl, side: 'Red', action: 'pick', role: 'JGL' },
      { ...blueJgl, side: 'Blue', action: 'pick', role: 'JGL' },
      { ...blueMid, side: 'Blue', action: 'pick', role: 'MID' },
      ...(!skipRedMid ? [{ ...redMid, side: 'Red', action: 'pick', role: 'MID' }] : []),
      { ...yunara, side: 'Red', action: 'pick', role: 'BOT' },
      ...(!pickTurn ? [{ ...blueSup, side: 'Blue', action: 'pick', role: 'SUP' }] : []),
    ]
    const bannedChampion = bannedChampionName ? getChampion(bannedChampionName) : undefined
    const currentDraft = [...picks, ...(bannedChampion ? [{ championKey: bannedChampion.key, championName: bannedChampion.name, side: 'Blue', action: 'ban' }] : [])]
    const currentTurn = pickTurn ? 'BLUE TO PICK · PICK · Pick 3' : `BLUE TO BAN · ${phase === 'BAN PHASE 1' ? 'BP1 · Ban 1' : 'BP2 · Ban 4'}`
    const slot = pickTurn
      ? { action: 'pick', side: 'Blue', phase: 'PICK', actionNumber: 3 }
      : { action: 'ban', side: 'Blue', phase, actionNumber: phase === 'BAN PHASE 1' ? 1 : 4 }
    const html = renderToStaticMarkup(React.createElement(DraftContextStrip, {
      champions, blueTeam: t1, redTeam: genG, slice3, yearSlice, currentDraft, nextSlot: slot, currentTurn,
      pickSide: 'Red', lockedChampionKeys: new Set(), onChampionAction() {}, onChampionHover() {},
    }))
    const column = (name) => {
      const match = html.match(new RegExp(`<div class="draft-context-items" data-context-column="${name}">([\\s\\S]*?)<\\/div>`))
      return match?.[1] ?? ''
    }
    const text = (markup) => markup.replace(/<span class="champion-monogram"[^>]*>[\s\S]*?<\/span>/g, ' ')
      .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
    const adviceRows = (markup) => [...markup.matchAll(/<button[^>]*class="draft-context-advice"[^>]*>([\s\S]*?)<\/button>/g)].map((match) => text(match[1]))
    const buttonNames = (markup) => [...markup.matchAll(/<button[^>]*class="draft-context-(?:advice|pick)[^"]*"[^>]*>([\s\S]*?)<\/button>/g)]
      .map((match) => match[1].match(/<strong>([^<]+)<\/strong>/)?.[1]).filter(Boolean)
    return { html, col1: column('Role Pinch'), col2: column('Live Enablers'), col3: column(pickTurn ? 'Replies' : 'Enemy Comfort'), text, adviceRows, buttonNames }
  }
  const boardAllWithLulu = makeBoard({ yearSlice: 'all', includeLulu: true })
  const boardAllOpen = makeBoard({ yearSlice: 'all', includeLulu: false })
  const board2026Open = makeBoard({ yearSlice: 'y2026', includeLulu: false })
  const stealBoard = makeBoard({ yearSlice: 'all', includeLulu: false, phase: 'PICK', pickTurn: true })
  const symmetricBanBoard = makeBoard({ yearSlice: 'y2026', phase: 'BAN PHASE 1', bannedChampionName: 'Azir', skipRedMid: true })
  for (const board of [boardAllWithLulu, boardAllOpen, board2026Open, stealBoard, symmetricBanBoard]) {
    assert.equal((board.html.match(/<section class="draft-context-column"/g) ?? []).length, 3, 'three direct context columns')
    assert.match(board.html, /<button type="button" class="draft-context-(?:advice|pick)/, 'full-row button action target')
    const names = [board.col1, board.col2, board.col3].flatMap(board.buttonNames)
    assert.equal(names.length, new Set(names).size, 'no champion is repeated across context columns')
  }
  assert.match(boardAllWithLulu.col1, /<strong>TOP<\/strong>/)
  assert.match(boardAllWithLulu.col1, /<strong>SUP<\/strong>/)
  assert.match(boardAllWithLulu.col3, /Gwen|Rakan|Rell|Alistar/, 'BP2 comfort targets Gen.G open roles')
  assert.match(boardAllWithLulu.col2, /No high-lift Yunara partner open/)
  assert.ok(boardAllWithLulu.col2.indexOf('No high-lift Yunara partner open') < boardAllWithLulu.col2.indexOf('<button'),
    'honest silence precedes any lower-tier response rows')
  assert.doesNotMatch(boardAllWithLulu.col2, /Bard[^<]*0–2|Nami[^<]*1–0|Alistar[^<]*(?:1\.3×|1\.89×)/)

  for (const [sliceName, board, expected] of [
    ['All', boardAllOpen, 'League · 28–31 · 8.6×'],
    ['2026', board2026Open, 'League · 26–31 · 5.2×'],
  ]) {
    const rows = board.adviceRows(board.col2)
    assert.match(rows[0] ?? '', /^Lulu /, `${sliceName} first breakup target is Lulu`)
    assert.match(rows[0], /Breakup/)
    assert.ok(rows[0].includes(expected), `${sliceName} exact W–L and affinity lift`)
    console.log(`${sliceName} BP2 without B3 Lulu: Col1 ${board.text(board.col1)} | Col2 ${rows.join(' / ')} | Col3 ${board.text(board.col3)}`)
  }
  assert.match(boardAllWithLulu.col2, /No high-lift Yunara partner open/)
  assert.ok(boardAllOpen.adviceRows(boardAllOpen.col2)[0].includes('Lulu'))
  assert.ok(board2026Open.adviceRows(board2026Open.col2)[0].includes('Lulu'))
  const stealRows = stealBoard.adviceRows(stealBoard.col2)
  assert.match(stealRows[0] ?? '', /^Lulu /)
  assert.match(stealRows[0], /Steal/)
  assert.match(symmetricBanBoard.col2, /Orianna.*Match ban/, 'BP1 finds the reverse Orianna → Azir response row')
  console.log(`BP2 with B3 Lulu: Col1 ${boardAllWithLulu.text(boardAllWithLulu.col1)} | Col2 ${boardAllWithLulu.text(boardAllWithLulu.col2)} | Col3 ${boardAllWithLulu.text(boardAllWithLulu.col3)}`)
  console.log(`Pick vs R3 Yunara: Col2 ${stealRows.join(' / ')}`)
  console.log(`BP1 Azir match ban: ${symmetricBanBoard.text(symmetricBanBoard.col2)}`)

  const kaiSa = getChampion("Kai'Sa")
  const poppy = getChampion('Poppy')
  const directional = (yearSlice, anchor, role, partnerRole) => getDraftDuoSuggestions({
    pairStats: slice3[yearSlice].pair_stats, roleTotals: slice3[yearSlice].role_totals, yearSlice,
    phase: 'PICK', action: 'pick', actingSide: 'Blue', picks: [{ side: 'Blue', key: anchor.key, role }],
    openRoles: new Set([partnerRole]), unavailableKeys: new Set([anchor.key]), canonicalKey,
    canPlay: (key, targetRole) => {
      const champion = championByKey.get(canonicalKey(key))
      return Boolean(champion && isViableRole(champion, targetRole, yearSlice))
    },
  })
  assert.ok(kaiSa && poppy)
  const kaisaLocks = directional('all', kaiSa, 'BOT', 'SUP')
  const poppyLocks = directional('all', poppy, 'SUP', 'BOT')
  assert.equal(kaisaLocks.some((entry) => entry.championKey === poppy.key), false, "Kai'Sa's reverse 8% share cannot qualify Poppy")
  assert.ok(poppyLocks.some((entry) => entry.championKey === kaiSa.key), 'Poppy-anchored 19% share qualifies Kai\'Sa')
  console.log(`Direction: Kai'Sa → Poppy ${kaisaLocks.some((entry) => entry.championKey === poppy.key) ? 'shown' : 'suppressed'}; Poppy SUP → Kai'Sa ${poppyLocks.some((entry) => entry.championKey === kaiSa.key) ? 'shown' : 'missing'}`)

  const kaisaPoppyPair = slice3.all.pair_stats.find((row) => row.champ_a_key === canonicalKey(kaiSa.key)
    && row.champ_b_key === canonicalKey(poppy.key))
  assert.ok(kaisaPoppyPair)
  const localDuo = {
    champion_a: { champion_key: kaisaPoppyPair.champ_a_key, champion_name: kaisaPoppyPair.champ_a_name },
    champion_b: { champion_key: kaisaPoppyPair.champ_b_key, champion_name: kaisaPoppyPair.champ_b_name },
    games: 6, wins: 4, blue_games: 3, red_games: 3, baseline_rate: 0.5, delta_a: 0, delta_b: 0, synergy: 0.01,
  }
  const localTeam = { rolePools: { all: {
    BOT: { [kaisaPoppyPair.champ_a_key]: { games: 15, wins: 8, blue_games: 8, red_games: 7 } },
    SUP: { [kaisaPoppyPair.champ_b_key]: { games: 10, wins: 5, blue_games: 5, red_games: 5 } },
  } } }
  const teamSignature = getDraftDuoSuggestions({
    pairStats: slice3.all.pair_stats, roleTotals: slice3.all.role_totals, teamStats: {
      duos: { 'BOT+SUP': [localDuo], 'JGL+MID': [] },
    }, team: localTeam, teamName: 'Sample Team', yearSlice: 'all', phase: 'PICK', action: 'pick', actingSide: 'Blue',
    picks: [{ side: 'Blue', key: poppy.key, role: 'SUP' }], openRoles: new Set(['BOT']),
    unavailableKeys: new Set([poppy.key]), canonicalKey,
    canPlay: (key, role) => Boolean(championByKey.get(canonicalKey(key)) && isViableRole(championByKey.get(canonicalKey(key)), role, 'all')),
  }).find((entry) => entry.championKey === kaiSa.key)
  assert.ok(teamSignature, '6 team games and a 60% team anchor share clear the signature gate')
  assert.equal(teamSignature.source, 'team')
  assert.equal(teamSignature.games, 6)
  assert.equal(teamSignature.wins, 4)
  assert.equal(teamSignature.share, 0.6)
  assert.equal(teamSignature.leagueShare, kaisaPoppyPair.games / kaisaPoppyPair.champ_b_games)

  const legacyRows = getDraftDuoSuggestions({ yearSlice: 'all', phase: 'PICK', action: 'pick', actingSide: 'Blue', picks: [],
    openRoles: new Set(['BOT', 'SUP']), unavailableKeys: new Set() })
  assert.deepEqual(legacyRows, [], 'legacy fixtures without pair_stats/role_totals remain safe')
  console.log('PASS live Context Strip: acting-side focus, directional pair gates, role pools, cross-column targets, and legacy-safe data')
} finally {
  await vite.close()
}