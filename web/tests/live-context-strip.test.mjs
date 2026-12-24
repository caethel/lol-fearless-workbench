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
  const { getDraftDuoSuggestions, isPickableInRole, isViableRole, likelyPickRoles, rolePoolPresence } = await vite.ssrLoadModule('/src/lib/draftContext.ts')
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
  const hundredThieves = teams.find((team) => team.name === '100 Thieves')
  assert.ok(t1 && genG && hundredThieves, 'T1, Gen.G and 100 Thieves team profiles are available')
  assert.equal(hundredThieves.gamesPlayedByYear['2026'], 0, 'zero-data 100 Thieves 2026 case is included')
  assert.equal(Object.values(hundredThieves.rolePools.y2026).reduce((sum, rolePool) => sum + Object.keys(rolePool).length, 0), 0,
    'zero-data 100 Thieves 2026 has no role-pool rows')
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
    ['All', boardAllOpen, 'League 28–31 · 8.6×'],
    ['2026', board2026Open, 'League 26–31 · 5.2×'],
  ]) {
    const rows = board.adviceRows(board.col2)
    assert.match(rows[0] ?? '', /^Lulu /, `${sliceName} first breakup target is Lulu`)
    assert.match(rows[0], /Breakup/)
    assert.ok(rows[0].includes(expected) || /Team \d+–\d+ · Lg \d+\.\d×/.test(rows[0]),
      `${sliceName} W–L and league lift have explicit scopes: ${rows[0]}`)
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

  const bnk = teams.find((team) => team.name === 'BNK FearX')
  const c9 = teams.find((team) => team.name === 'Cloud9 Kia')
  const bnkPicks = [
    ['Sion', 'Blue', 'TOP'], ['Corki', 'Red', 'BOT'], ['Maokai', 'Red', 'JGL'],
    ['Nami', 'Blue', 'SUP'], ['Lucian', 'Blue', 'BOT'], ['Yone', 'Red', 'MID'],
  ].map(([name, side, role]) => {
    const champion = getChampion(name)
    assert.ok(champion, `find ${name}`)
    return { championKey: champion.key, championName: champion.name, side, action: 'pick', role }
  })
  const bnkHtml = renderToStaticMarkup(React.createElement(DraftContextStrip, {
    champions, blueTeam: bnk, redTeam: c9, slice3, yearSlice: 'all', currentDraft: bnkPicks,
    nextSlot: { action: 'pick', side: 'Red', phase: 'PICK PHASE 2', actionNumber: 8 },
    currentTurn: 'RED TO PICK · R4 · P8', pickSide: 'Blue', lockedChampionKeys: new Set(),
    onChampionAction() {}, onChampionHover() {},
  }))
  const columnSections = (html) => {
    const sections = new Map()
    const stack = []
    const tags = /<\/?section\b[^>]*>/g
    for (const match of html.matchAll(tags)) {
      const closing = match[0].startsWith('</')
      if (!closing) {
        const title = match[0].match(/class="draft-context-column"[^>]*aria-label="([^"]+)"/)?.[1]
        stack.push({ start: match.index, title })
      } else {
        const opened = stack.pop()
        if (opened?.title) sections.set(opened.title, html.slice(opened.start, match.index + match[0].length))
      }
    }
    return sections
  }
  const bnkCols = ['Priority Role', 'Live Enablers', 'Replies'].map((name) => columnSections(bnkHtml).get(name) ?? '')
  const bnkText = (markup) => markup.replace(/<span class="champion-monogram"[^>]*>[\s\S]*?<\/span>/g, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
  const divBlocks = (markup, className) => [...markup.matchAll(new RegExp(`<div class="${className}"[^>]*>`, 'g'))].flatMap((start) => {
    let depth = 0
    const body = markup.slice(start.index)
    for (const tag of body.matchAll(/<\/?div\b[^>]*>/g)) {
      depth += tag[0].startsWith('</') ? -1 : 1
      if (depth === 0) return [body.slice(0, tag.index + tag[0].length)]
    }
    return []
  })

  const kSante = getChampion("K'Sante")
  assert.ok(kSante)
  const representativeG1Locks = ['Rumble', 'Poppy', 'Taliyah', 'Corki', 'Gnar', 'Hwei', 'Rell', 'Skarner', 'Vi', 'Wukong']
    .map((name) => getChampion(name)?.key).filter(Boolean)
  const g2Html = renderToStaticMarkup(React.createElement(DraftContextStrip, {
    champions, blueTeam: bnk, redTeam: c9, slice3, yearSlice: 'all',
    currentDraft: [{ championKey: kSante.key, championName: kSante.name, side: 'Blue', action: 'pick', role: 'TOP' }],
    nextSlot: { action: 'pick', side: 'Red', phase: 'PICK PHASE 1', actionNumber: 2 },
    currentTurn: 'RED TO PICK · R1 · P2', pickSide: 'Blue',
    lockedChampionKeys: new Set(representativeG1Locks), onChampionAction() {}, onChampionHover() {},
  }))
  const g2Sections = columnSections(g2Html)
  const g2Col1 = g2Sections.get('Priority Role') ?? ''
  const g2Col2 = g2Sections.get('Live Enablers') ?? ''
  const g2Col3 = g2Sections.get('Safe Openers') ?? ''
  const asheSeraphineRows = divBlocks(g2Col2, 'draft-context-duo-row').filter((row) =>
    /data-context-key="ashe"/.test(row) && /data-context-key="seraphine"/.test(row))
  assert.equal(asheSeraphineRows.length, 1, 'Ashe + Seraphine renders once as one unordered open-duo row')
  for (const key of ['ashe', 'seraphine']) {
    assert.match(asheSeraphineRows[0], new RegExp(`<button type="button" class="draft-context-advice"(?![^>]*disabled)[^>]*data-context-key="${key}"`),
      `${key} remains independently clickable in the duo row`)
  }
  assert.match(asheSeraphineRows[0], /<em>Open duo<\/em>/, 'Open duo badge is separate from the champion targets')
  assert.equal((asheSeraphineRows[0].match(/class="draft-role-icon /g) ?? []).length, 2,
    'each open-duo target shows its assigned role icon')
  assert.match(asheSeraphineRows[0], /Team record \d+–\d+ · Team anchor share \d+\.\d% · League record \d+–\d+ · League lift 15\.73× · League anchor share \d+\.\d%/,
    'team record and league lift/share are separately scoped in the hover title')
  assert.match(g2Col2, /Team \d+–\d+ · Lg 15\.7×/, 'team W–L is not presented as the scope of league lift')
  const rakanRow = [...g2Col3.matchAll(/<button[^>]*data-context-key="rakan"[^>]*>([\s\S]*?)<\/button>/g)][0]
  assert.ok(rakanRow, 'Cloud9 Rakan appears in safe openers')
  assert.match(rakanRow[0], /data-context-label="Team pool"/, 'Team marks pool membership only')
  assert.match(rakanRow[0], /class="draft-role-icon /, 'safe opener shows its assigned role icon')
  assert.match(bnkText(rakanRow[1]), /League 207–171/, 'Rakan W–L is explicitly league-wide')
  assert.doesNotMatch(rakanRow[0], /Team · 207–171|Team · League/, 'no misleading or duplicate Team record labels')
  assert.match(bnkText(g2Col3), /No qualifying K'Sante reply · Safe Openers/, 'safe opener fallback names the prior enemy pick')
  assert.equal((g2Html.match(/<section class="draft-context-column"/g) ?? []).length, 3)
  console.log(`G2 R1/P2 before: mirrored Ashe ↔ Seraphine rows; Team-tagged league safe-opener W–L; mixed-scope lift.`)
  console.log(`G2 R1/P2 after: Col1 ${bnkText(g2Col1)} | Col2 ${bnkText(g2Col2)} | Col3 ${bnkText(g2Col3)}`)

  const bnkCol2Rows = [...bnkCols[1].matchAll(/<button[^>]*class="draft-context-advice"[^>]*>([\s\S]*?)<\/button>/g)]
    .map((match) => bnkText(match[1]))
  assert.equal(bnkCols[1].match(/Milio|Braum/)?.[0], undefined,
    'enemy SUP is filled by Nami, so Lucian Steal candidates must be closed')
  assert.match(bnkCols[1], /Open pool fallback|Enemy BP2 bans|Open meta staples/,
    'Col 2 remains useful after all qualifying duos are role-closed')
  assert.match(bnkCols[1], /data-context-label="Open pool"/, 'pick fallback rows have an honest non-duo label')
  assert.match(bnkCols[2], /\d+\/\d+ · \+\d+ pp/, 'reply rows show numerator and denominator')
  assert.doesNotMatch(bnkCols[2], /Pro reply · \d+ replies/, 'reply rows do not hide the denominator')
  assert.match(bnkCols[0], /<strong>TOP<\/strong>/, 'priority roles include the open Red TOP role')
  assert.match(bnkCols[0], /<strong>SUP<\/strong>/, 'priority roles include the open Red SUP role')
  assert.match(bnkCols[0], /\d+% of all P\d+/, 'pick-order shares state their all-slot denominator')
  console.log(`BNK R4/P8: Col1 ${bnkText(bnkCols[0])} | Col2 ${bnkCol2Rows.join(' / ') || bnkText(bnkCols[1])} | Col3 ${bnkText(bnkCols[2])}`)

  const bnkBanHtml = renderToStaticMarkup(React.createElement(DraftContextStrip, {
    champions, blueTeam: bnk, redTeam: c9, slice3, yearSlice: 'all', currentDraft: bnkPicks,
    nextSlot: { action: 'ban', side: 'Red', phase: 'BAN PHASE 2', actionNumber: 4 },
    currentTurn: 'RED TO BAN · BP2 · Ban 4', pickSide: 'Blue', lockedChampionKeys: new Set(),
    onChampionAction() {}, onChampionHover() {},
  }))
  const bnkBanCol2 = columnSections(bnkBanHtml).get('Live Enablers') ?? ''
  assert.doesNotMatch(bnkBanCol2, /data-context-label="Breakup"[^>]*>[\s\S]*?<strong>(?:Milio|Braum)<\/strong>/,
    'BP2 must not recommend breaking a lane whose BOT and SUP are both filled')

  const fallbackUsed = new Set()
  const fallbackPicks = ['JGL', 'MID', 'BOT', 'SUP'].map((role) => {
    const champion = champions.find((candidate) => isViableRole(candidate, role, 'all') && !fallbackUsed.has(candidate.key))
    assert.ok(champion, `find ${role} fixture pick`)
    fallbackUsed.add(champion.key)
    return { championKey: champion.key, championName: champion.name, side: 'Red', action: 'pick', role }
  })
  const renderBanFallback = (phase, fallbackSlice = slice3) => {
    const html = renderToStaticMarkup(React.createElement(DraftContextStrip, {
      champions, blueTeam: t1, redTeam: c9, slice3: fallbackSlice, yearSlice: 'all', currentDraft: fallbackPicks,
      nextSlot: { action: 'ban', side: 'Blue', phase: `BAN PHASE ${phase === 'BP1' ? '1' : '2'}`, actionNumber: phase === 'BP1' ? 1 : 4 },
      currentTurn: `BLUE TO BAN · ${phase} · Ban`, pickSide: 'Red', lockedChampionKeys: new Set(),
      onChampionAction() {}, onChampionHover() {},
    }))
    return columnSections(html).get('Live Enablers') ?? ''
  }
  for (const phase of ['BP1', 'BP2']) {
    const rows = renderBanFallback(phase)
    assert.match(rows, new RegExp(`Enemy ${phase} bans|Open meta staples`), `${phase} selects a labeled ban fallback rung`)
    assert.match(rows, /class="draft-context-advice"/, `${phase} ban fallback rows are non-empty`)
  }
  const noBanFallbackData = structuredClone(slice3)
  for (const bucket of Object.values(noBanFallbackData.all.teams[c9.id].bans)) bucket.champions = []
  for (const phase of ['BP1', 'BP2']) {
    const rows = renderBanFallback(phase, noBanFallbackData)
    assert.match(rows, /Open meta staples/, `${phase} falls from absent ban counts to league staples`)
    assert.match(rows, /class="draft-context-advice"/, `${phase} league staple fallback is non-empty`)
  }

  const roleSet = new Set(['TOP', 'JGL', 'MID', 'BOT', 'SUP'])
  const duoOptions = (picks, phase = 'PICK', action = 'pick', actingSide = 'Blue') => ({
    pairStats: slice3.all.pair_stats, roleTotals: slice3.all.role_totals, yearSlice: 'all', phase, action, actingSide,
    picks, openRoles: roleSet, unavailableKeys: new Set(), canonicalKey,
    canPlay: (key, role) => isViableRole(championByKey.get(canonicalKey(key)), role, 'all'),
  })
  const flexPartnerKeys = (rolePair, anchorKey) => new Set(slice3.all.pair_stats
    .filter((row) => row.role_pair === rolePair && (row.champ_a_key === anchorKey || row.champ_b_key === anchorKey))
    .map((row) => row.champ_a_key === anchorKey ? row.champ_b_key : row.champ_a_key))
  const flexCases = [
    { anchor: 'Poppy', role: 'TOP', pair: 'BOT+SUP', side: 'Blue', label: 'Pairs' },
    { anchor: 'Corki', role: 'MID', pair: 'BOT+SUP', side: 'Red', label: 'Steal' },
    { anchor: 'Maokai', role: 'SUP', pair: 'JGL+MID', side: 'Blue', label: 'Pairs' },
  ]
  for (const testCase of flexCases) {
    const anchor = getChampion(testCase.anchor)
    const partners = flexPartnerKeys(testCase.pair, anchor.key)
    assert.ok(partners.size, `cached ${testCase.pair} rows exist for ${testCase.anchor}`)
    const oppositeSide = testCase.side === 'Blue' ? 'Red' : 'Blue'
    const scenarios = [
      { label: 'Pairs', picks: [{ key: anchor.key, role: testCase.role, side: 'Blue' }], phase: 'PICK', action: 'pick', actingSide: 'Blue' },
      { label: 'Steal', picks: [{ key: anchor.key, role: testCase.role, side: 'Red' }], phase: 'PICK', action: 'pick', actingSide: 'Blue' },
      { label: 'Breakup', picks: [{ key: anchor.key, role: testCase.role, side: 'Red' }], phase: 'BP2', action: 'ban', actingSide: 'Blue' },
    ]
    for (const scenario of scenarios) {
      const result = getDraftDuoSuggestions(duoOptions(scenario.picks, scenario.phase, scenario.action, scenario.actingSide))
      assert.equal(result.some((row) => partners.has(row.championKey) && row.label === scenario.label), false,
        `${testCase.anchor} ${testCase.role} must not activate ${scenario.label} on a ${testCase.pair} row (${oppositeSide})`)
    }
  }
  assert.equal(isPickableInRole('poppy', 'SUP', roleSet, new Set(['poppy']), () => true), false,
    'role pickability rejects unavailable candidates')

  const buttonRecords = (markup) => [...markup.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].flatMap((match) => {
    const attr = (name) => match[1].match(new RegExp(`${name}="([^"]*)"`))?.[1]
    const className = attr('class') ?? ''
    if (!className.includes('draft-context-advice') && !className.includes('draft-context-pick')) return []
    return [{
      key: attr('data-context-key'), role: attr('data-context-role'), label: attr('data-context-label'),
      anchorKey: attr('data-context-anchor-key'), anchorRole: attr('data-context-anchor-role'),
      n: attr('data-context-n') === undefined ? undefined : Number(attr('data-context-n')),
      denominator: attr('data-context-denominator') === undefined ? undefined : Number(attr('data-context-denominator')),
      lift: attr('data-context-lift') === undefined ? undefined : Number(attr('data-context-lift')),
      liftUnit: attr('data-context-lift-unit'), staggered: attr('data-context-staggered'), title: attr('title'),
      name: match[2].match(/<strong>([^<]+)<\/strong>/)?.[1], className,
    }]
  })
  const sweepRoles = ['TOP', 'JGL', 'MID', 'BOT', 'SUP']
  const firstPickOrder = (first) => (first === 'Blue'
    ? ['Blue', 'Red', 'Red', 'Blue', 'Blue', 'Red', 'Red', 'Blue', 'Blue', 'Red']
    : ['Red', 'Blue', 'Blue', 'Red', 'Red', 'Blue', 'Blue', 'Red', 'Red', 'Blue'])
  const sweepTurns = [
    { label: 'BP1', action: 'ban', phase: 'BAN PHASE 1', picks: 0, bans: 0 },
    { label: 'P1', action: 'pick', phase: 'PICK', picks: 0, bans: 6 },
    ...[2, 3, 4, 5, 6].map((n) => ({ label: `P${n}`, action: 'pick', phase: 'PICK', picks: n - 1, bans: 6 })),
    { label: 'BP2', action: 'ban', phase: 'BAN PHASE 2', picks: 6, bans: 6 },
    ...[7, 8, 9, 10].map((n) => ({ label: `P${n}`, action: 'pick', phase: 'PICK', picks: n - 1, bans: 10 })),
  ]
  let sweepCount = 0
  const violations = []
  const assertState = ({ firstSide, yearSlice, game, turn, blueTeam, redTeam }) => {
    const order = firstPickOrder(firstSide)
    const blocked = new Set(game === 2 ? champions.slice(20, 30).map((champion) => champion.key) : [])
    const currentPicks = []
    const used = new Set(blocked)
    const sideCounts = { Blue: 0, Red: 0 }
    for (let index = 0; index < turn.picks; index += 1) {
      const side = order[index]
      const role = sweepRoles[sideCounts[side]++]
      const champion = champions.find((candidate) => candidate.roleSplits?.[yearSlice]?.[role]?.games > 0
        && isViableRole(candidate, role, yearSlice) && !used.has(candidate.key))
      assert.ok(champion, `${yearSlice} has a candidate for ${role}`)
      used.add(champion.key)
      currentPicks.push({ championKey: champion.key, championName: champion.name, side, action: 'pick', role })
    }
    const currentBans = []
    for (let index = 0; index < turn.bans; index += 1) {
      const champion = champions.find((candidate) => !used.has(candidate.key))
      assert.ok(champion, 'find an unused ban candidate')
      used.add(champion.key)
      currentBans.push({ championKey: champion.key, championName: champion.name, side: index % 2 ? 'Red' : 'Blue', action: 'ban' })
    }
    const currentDraft = [...currentBans, ...currentPicks]
    const side = turn.action === 'pick' ? order[turn.picks] : firstSide
    const lockedChampionKeys = game === 2 ? blocked : new Set()
    const html = renderToStaticMarkup(React.createElement(DraftContextStrip, {
      champions, blueTeam, redTeam, slice3, yearSlice, currentDraft,
      nextSlot: { action: turn.action, side, phase: turn.phase, actionNumber: turn.action === 'pick' ? turn.picks + 1 : turn.label === 'BP1' ? 1 : 4 },
      currentTurn: `${side.toUpperCase()} TO ${turn.action.toUpperCase()} · ${turn.label}`,
      pickSide: firstSide, lockedChampionKeys, onChampionAction() {}, onChampionHover() {},
    }))
    const sections = columnSections(html)
    if (sections.size !== 3) violations.push(`${turn.label}: expected 3 columns, got ${sections.size}`)
    const recordsByColumn = [...sections].map(([title, markup]) => [title, buttonRecords(markup)])
    const seen = new Map()
    const filledBySide = (targetSide) => new Set(currentPicks.filter((pick) => pick.side === targetSide).map((pick) => pick.role))
    const enemy = side === 'Blue' ? 'Red' : 'Blue'
    const open = (targetSide, role) => !filledBySide(targetSide).has(role)
    const pickByKey = (key) => currentPicks.find((pick) => canonicalKey(pick.championKey) === canonicalKey(key))
    for (const [title, records] of recordsByColumn) for (const record of records) {
      if (!record.key || !record.role) {
        violations.push(`${turn.label}: row missing key/role (${record.name ?? 'unnamed'})`)
        continue
      }
      const champion = championByKey.get(canonicalKey(record.key))
      if (used.has(canonicalKey(record.key))) violations.push(`${turn.label}: unavailable ${record.name}`)
      if (!champion || !isViableRole(champion, record.role, yearSlice)) violations.push(`${turn.label}: non-viable ${record.name}/${record.role}`)
      const previous = seen.get(canonicalKey(record.key))
      if (previous && previous !== title) violations.push(`${turn.label}: duplicate ${record.name} in ${previous}/${title}`)
      seen.set(canonicalKey(record.key), title)
      if (!record.label) continue
      if (record.n !== undefined) {
        const replyFloor = yearSlice === 'all' ? 8 : 4
        if (record.n < replyFloor || !record.denominator || record.n > record.denominator)
          violations.push(`${turn.label}: reply sample ${record.n}/${record.denominator} misses its floor`)
        if (record.liftUnit === 'pp' && (record.lift ?? -1) < 0.05)
          violations.push(`${turn.label}: reply lift ${(record.lift ?? -1) * 100} pp misses +5 pp`)
      }
      if (['Pairs', 'Steal', 'Breakup', 'Open duo'].includes(record.label)) {
        const targetSide = record.label === 'Breakup' || (record.label === 'Open duo' && turn.label === 'BP1')
          ? enemy : side
        if (record.label === 'Open duo') {
          const partner = record.anchorKey && championByKey.get(canonicalKey(record.anchorKey))
          if (!partner || !record.anchorRole || !isViableRole(partner, record.anchorRole, yearSlice)
            || used.has(canonicalKey(record.anchorKey)) || !open(targetSide, record.anchorRole))
            violations.push(`${turn.label}: Open duo has an unavailable, non-viable, or closed partner`)
          if (!open(targetSide, record.role)) violations.push(`${turn.label}: Open duo uses a filled target role`)
          if (turn.action === 'pick') {
            const localPick = currentPicks.filter((pick) => pick.side === side).length + 1
            const shouldStagger = (side === 'Red' && localPick === 2) || (side === 'Blue' && [3, 5].includes(localPick))
            if ((record.staggered === 'true') !== shouldStagger) violations.push(`${turn.label}: incorrect staggered Open duo flag`)
            if (shouldStagger && !record.title?.includes('Staggered — enemy can steal half'))
              violations.push(`${turn.label}: staggered Open duo tooltip is missing`)
          }
          continue
        }
        const anchor = record.anchorKey && pickByKey(record.anchorKey)
        if (!anchor || anchor.role !== record.anchorRole) {
          violations.push(`${turn.label}: ${record.label} lacks exact-role anchor ${record.anchorKey ?? 'missing'}/${record.anchorRole ?? 'missing'}`)
          continue
        }
        if (record.label === 'Pairs' && anchor.side !== side) violations.push(`${turn.label}: Pairs anchor is not ours`)
        if (record.label === 'Steal' && (anchor.side !== enemy || !open(side, record.role) || !open(enemy, record.role)))
          violations.push(`${turn.label}: Steal role is not open on both teams`)
        if (record.label === 'Breakup' && (anchor.side !== enemy || !open(enemy, record.role)))
          violations.push(`${turn.label}: Breakup partner role is closed`)
        if (record.label === 'Pairs' && !open(side, record.role)) violations.push(`${turn.label}: Pairs partner role is closed`)
      } else if (record.label === 'Match ban' && !open(enemy, record.role)) {
        violations.push(`${turn.label}: Match ban role is closed`)
      } else if (record.label === 'Answer') {
        const targetSide = turn.label === 'BP2' ? enemy : side
        if (!open(targetSide, record.role)) violations.push(`${turn.label}: Answer role is closed`)
      } else if (['Open pool', 'Viable Blind', 'Team', 'Team pool', 'Meta'].includes(record.label) && turn.action === 'pick'
        && !open(side, record.role)) {
        violations.push(`${turn.label}: pick fallback role is closed`)
      } else if (record.label === 'Comfort' && turn.action === 'ban' && !open(enemy, record.role)) {
        violations.push(`${turn.label}: comfort role is closed`)
      }
    }
    sweepCount += 1
  }
  for (const firstSide of ['Blue', 'Red']) for (const yearSlice of ['all', 'y2026']) for (const game of [1, 2]) {
    for (const turn of sweepTurns) assertState({ firstSide, yearSlice, game, turn, blueTeam: t1, redTeam: genG })
  }
  assertState({ firstSide: 'Blue', yearSlice: 'y2026', game: 2, turn: sweepTurns[9],
    blueTeam: hundredThieves, redTeam: c9 })
  assert.equal(sweepCount, 97)
  assert.deepEqual(violations, [], `role-closure invariant sweep (${sweepCount} states): ${violations.slice(0, 10).join('; ')}`)
  console.log(`Invariant sweep: ${sweepCount} states checked, violations: ${violations.length}`)

  const cloud9Kia = teams.find((team) => team.name === 'Cloud9 Kia')
  const b2Wukong = getChampion('Wukong')
  const b2Taliyah = getChampion('Taliyah')
  const b2XinZhao = getChampion('Xin Zhao')
  assert.ok(hundredThieves && cloud9Kia && b2Wukong && b2Taliyah && b2XinZhao)
  const b2html = renderToStaticMarkup(React.createElement(DraftContextStrip, {
    champions, blueTeam: hundredThieves, redTeam: cloud9Kia, slice3, yearSlice: 'all',
    currentDraft: [
      { championKey: b2Wukong.key, championName: b2Wukong.name, side: 'Blue', action: 'pick', role: 'JGL' },
      { championKey: b2Taliyah.key, championName: b2Taliyah.name, side: 'Red', action: 'pick', role: 'MID' },
      { championKey: b2XinZhao.key, championName: b2XinZhao.name, side: 'Red', action: 'pick', role: 'JGL' },
    ],
    nextSlot: { action: 'pick', side: 'Blue', phase: 'PICK PHASE 1', actionNumber: 4 },
    currentTurn: 'BLUE TO PICK · PICK · B2', pickSide: 'Blue', lockedChampionKeys: new Set(),
    onChampionAction() {}, onChampionHover() {},
  }))
  const b2Column = (name) => b2html.match(new RegExp(`<div class="draft-context-items" data-context-column="${name}">([\\s\\S]*?)<\\/div>`))?.[1] ?? ''
  const b2Col1 = b2Column('Priority Role')
  const b2Col2 = b2Column('Live Enablers')
  const b2Col3 = b2Column('Replies')
  const b2Text = (markup) => markup.replace(/<span class="champion-monogram"[^>]*>[\s\S]*?<\/span>/g, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
  assert.match(b2html, /100 Thieves · P4 \(B2\)/, 'priority roles use the global P4 matrix slot, not team-local P2')
  assert.match(b2Col2, /Open duo/, 'open BOT+SUP pairs remain available after other lanes are picked')
  assert.match(b2Col2, /data-context-key="(?:aphelios|thresh)"/, 'open pair starters remain represented as actionable champion targets')
  assert.match(b2Col3, /Taliyah|Viable Blind/, 'replies search earlier enemy picks or fall back to viable blinds')
  const b2Names = [b2Col1, b2Col2, b2Col3].flatMap((column) => [...column.matchAll(/<button[^>]*class="draft-context-(?:advice|pick)[^"]*"[^>]*>([\s\S]*?)<\/button>/g)]
    .map((match) => match[1].match(/<strong>([^<]+)<\/strong>/)?.[1]).filter(Boolean))
  assert.ok(b2Names.length > 0, 'B2 renders champion suggestions')
  assert.equal(b2Names.length, new Set(b2Names).size, 'B2 has no cross-column champion duplicates')
  console.log(`B2 P4: Col1 ${b2Text(b2Col1)} | Col2 ${b2Text(b2Col2)} | Col3 ${b2Text(b2Col3)}`)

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