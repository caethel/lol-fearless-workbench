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
  const { buildDraftLensPairCards, evaluateDraftLens, findLiveDuoTrigger, getDraftLensResetKey, matchesDraftLensFilter, resolveDraftLens } = await vite.ssrLoadModule('/src/lib/draftLenses.ts')
  const { buildChampionPresence } = await vite.ssrLoadModule('/src/lib/presence.ts')
  const { default: DraftLensBar } = await vite.ssrLoadModule('/src/components/DraftLensBar.tsx')
  const champions = JSON.parse(await readFile(new URL('../public/data/champions.json', import.meta.url), 'utf8'))
  const teams = JSON.parse(await readFile(new URL('../public/data/teams.json', import.meta.url), 'utf8'))
  const slice3 = JSON.parse(await readFile(new URL('../public/data/slice3.json', import.meta.url), 'utf8'))
  const css = await readFile(new URL('../src/overhaul.css', import.meta.url), 'utf8')
  const appSource = await readFile(new URL('../src/App.tsx', import.meta.url), 'utf8')
  const lensBarSource = await readFile(new URL('../src/components/DraftLensBar.tsx', import.meta.url), 'utf8')
  const presence = buildChampionPresence(champions, slice3)
  const t1 = teams.find((team) => team.name === 'T1')
  const geng = teams.find((team) => team.name.startsWith('Gen.G'))
  const oneHundredThieves = teams.find((team) => team.name.includes('100 Thieves'))
  const cloud9 = teams.find((team) => team.name.includes('Cloud9 Kia'))
  assert.ok(t1 && geng && oneHundredThieves && cloud9, 'real teams exist in teams.json')

  const champ = (name) => {
    const result = champions.find((entry) => entry.name === name)
    assert.ok(result, `champion ${name} exists`)
    return result
  }
  const action = (name, side, role, kind = 'pick') => ({
    championKey: champ(name).key, championName: name, side, role, action: kind,
  })
  const evaluate = (options) => evaluateDraftLens({
    champions,
    teams: { Blue: t1, Red: geng },
    slice3,
    presence,
    yearSlice: 'all',
    actingSide: 'Blue',
    action: 'ban',
    phase: 'BP2',
    draft: [],
    ...options,
  })

  const yunaraWithLulu = [action('Yunara', 'Red', 'BOT'), action('Lulu', 'Blue', 'SUP')]
  const enemyComfort = evaluate({ lensId: 'enemy_comfort', draft: yunaraWithLulu })
  assert.ok(enemyComfort.items.some((item) => item.championName === 'Gwen'))
  assert.ok(enemyComfort.items.some((item) => ['Rakan', 'Rell', 'Alistar'].includes(item.championName)))
  const breakupClosed = evaluate({ lensId: 'synergy', draft: yunaraWithLulu })
  assert.equal(breakupClosed.emptyReason, 'No high-lift Yunara partner open')
  assert.equal(breakupClosed.items.some((item) => ['Bard', 'Nami', 'Alistar'].includes(item.championName)), false)
  const closedCards = buildDraftLensPairCards(breakupClosed.items, 'ALL', '')
  assert.equal(closedCards.some((card) => card.kind === 'breakup' && card.target?.name === 'Lulu'), false)

  for (const [yearSlice, expectedLift] of [['all', 8.4], ['y2026', 5.2]]) {
    const result = evaluate({ yearSlice, lensId: 'synergy', action: 'ban', phase: 'BP2', draft: [action('Yunara', 'Red', 'BOT')] })
    const lulu = result.items.find((item) => item.championName === 'Lulu' && item.label === 'Breakup')
    assert.ok(lulu, `${yearSlice}: Lulu is the top high-lift Yunara breakup`)
    assert.equal(result.items[0].championName, 'Lulu', `${yearSlice}: Lulu is ranked first`)
    assert.equal(result.items[0].label, 'Breakup')
    assert.ok(Math.abs(lulu.lift - expectedLift) < 0.1, `${yearSlice}: expected ${expectedLift}x lift, got ${lulu.lift}`)
    assert.equal(result.hasUrgentSignal, true, `${yearSlice}: open breakup is board-triggered`)
    assert.equal(findLiveDuoTrigger(result.items, champ('Lulu').key.toUpperCase())?.label, 'Breakup',
      `${yearSlice}: normalized champion lookup exposes the existing Breakup trigger`)
    const card = buildDraftLensPairCards(result.items, 'ALL', '').find((entry) => entry.kind === 'breakup'
      && entry.target?.name === 'Lulu' && entry.anchor?.name === 'Yunara')
    assert.equal(card?.target?.name, 'Lulu')
    assert.equal(card?.anchor?.name, 'Yunara')
    assert.ok(Math.abs(card.lift - expectedLift) < 0.1)
  }
  assert.match(appSource, /Deny \$\{card\.anchor\.name\}'s partner/)
  assert.match(appSource, /Match \$\{card\.anchor\.name\} ban/)
  const bp1Duos = evaluate({ lensId: 'synergy', action: 'ban', phase: 'BP1', actingSide: 'Red',
    teams: { Blue: t1, Red: geng }, draft: [] })
  assert.equal(typeof findLiveDuoTrigger, 'function', 'live board badges have a dedicated lookup helper')
  assert.equal(bp1Duos.hasUrgentSignal, false, 'passive BP1 open pairs are not urgent')
  assert.equal(findLiveDuoTrigger(bp1Duos.items, champ('Lulu').key), undefined,
    'passive BP1 open pairs do not produce live tile badges')
  const bp1Cards = buildDraftLensPairCards(bp1Duos.items, 'ALL', '')
  assert.ok(bp1Cards.some((card) => card.kind === 'open_duo'), 'BP1 emits paired passive Duos cards')
  assert.ok(bp1Cards.every((card) => card.kind === 'open_duo' && card.pair?.length === 2 && !card.target),
    'passive relationships render as pairs, never split solo champion tiles')
  assert.ok(bp1Cards.every((card) => card.sourceName && card.title.includes('S(A,B)') && card.title.includes('n=')),
    'pair titles retain full organization and affinity audit values')
  const steal = evaluate({ lensId: 'synergy', action: 'pick', phase: 'PICK',
    teams: { Blue: t1, Red: geng }, draft: [action("K'Sante", 'Blue', 'TOP'), action('Yunara', 'Red', 'BOT')] })
  assert.ok(steal.items.some((item) => item.championName === 'Lulu' && item.label === 'Steal'), 'Lulu is stealable while our BOT is open')
  assert.equal(findLiveDuoTrigger(steal.items, champ('Lulu').key)?.label, 'Steal',
    'board-trigger lookup emits Steal for the open Yunara partner')

  const b2Board = [action('Wukong', 'Blue', 'JGL'), action('Taliyah', 'Red', 'MID'), action('Xin Zhao', 'Red', 'JGL')]
  const openPairs = evaluate({ lensId: 'synergy', action: 'pick', phase: 'PICK', teams: { Blue: oneHundredThieves, Red: cloud9 }, draft: b2Board })
  assert.ok(openPairs.items.some((item) => item.label === 'Open duo' && ['BOT', 'SUP'].includes(item.role)))
  const replies = evaluate({ lensId: 'replies', action: 'pick', phase: 'PICK', teams: { Blue: oneHundredThieves, Red: cloud9 }, draft: b2Board })
  assert.ok(replies.items.every((item) => item.role !== 'JGL'), 'filled roles never appear')

  const response = (anchor, role, target, n, lift, rotation) => ({
    champion_key: champ(anchor).key, champion_name: anchor, role, rotation, N: 100,
    replies: [{ champion_key: champ(target).key, champion_name: target, role, n, N: 100, lift }],
  })
  const replyData = (sameRole, allReplies) => ({ ...slice3, all: { ...slice3.all,
    response_modes: { this_role_only: sameRole, all_replies: allReplies } } })
  const replyBoard = [action('Yunara', 'Red', 'BOT')]
  const replyOptions = { lensId: 'replies', action: 'pick', phase: 'PICK', draft: replyBoard }
  const rotations = replyData([], [response('Yunara', 'SUP', 'Lulu', 8, 0.06, 'P1'),
    response('Yunara', 'SUP', 'Rell', 20, 0.2, 'P4-P5')])
  const rotationResult = evaluate({ ...replyOptions, slice3: rotations })
  assert.deepEqual(rotationResult.items.map((item) => item.championName), ['Rell', 'Lulu'],
    'all qualifying replies are included across rotations')
  assert.equal(rotationResult.items[0].denominator, 100)
  const gated = replyData([response('Yunara', 'BOT', 'Varus', 7, 0.2),
    response('Yunara', 'BOT', 'Ezreal', 8, 0.049), response('Yunara', 'BOT', 'Lucian', 8, 0.05)], [])
  assert.deepEqual(evaluate({ ...replyOptions, slice3: gated }).items.map((item) => item.championName), ['Lucian'],
    'same-role replies require both sample and lift floors, inclusive')
  assert.equal(evaluate({ ...replyOptions, slice3: gated, lockedChampionKeys: new Set([champ('Lucian').key]) }).items.length, 0,
    'fearless locks remove otherwise qualifying replies')
  const y2026Data = { ...slice3, y2026: { ...slice3.y2026, response_modes: { this_role_only: [
    response('Yunara', 'BOT', 'Varus', 3, 0.1), response('Yunara', 'BOT', 'Lucian', 4, 0.05),
  ], all_replies: [] } } }
  assert.deepEqual(evaluate({ ...replyOptions, yearSlice: 'y2026', slice3: y2026Data }).items.map((item) => item.championName), ['Lucian'],
    '2026 uses the four-game sample floor')
  const p6Board = [action('Taliyah', 'Blue', 'MID'), action('Wukong', 'Red', 'JGL'),
    action('Rumble', 'Red', 'TOP'), action('Varus', 'Blue', 'BOT'), action('Rell', 'Blue', 'SUP'),
    action('Yunara', 'Red', 'BOT')]
  const p6 = evaluate({ ...replyOptions, draft: p6Board, slice3: replyData([], [
    response('Yunara', 'JGL', 'Xin Zhao', 8, 0.1, 'P4-P5'),
  ]) })
  assert.equal(p6.items[0]?.championName, 'Xin Zhao', 'earlier rotation evidence remains available')
  const earlierBoard = [action('Yunara', 'Red', 'BOT'), action('Wukong', 'Blue', 'JGL'),
    action('Taliyah', 'Red', 'MID')]
  const earlier = evaluate({ ...replyOptions, draft: earlierBoard, slice3: replyData([], [
    response('Yunara', 'SUP', 'Lulu', 8, 0.1, 'P1'),
    response('Taliyah', 'SUP', 'Rell', 8, 0.06, 'P2-P3'),
  ]) })
  assert.deepEqual(earlier.items.map((item) => item.anchorName), ['Yunara', 'Taliyah'],
    'replies cover all enemy picks')
  const jayceBoard = [action('Jayce', 'Red', 'TOP'), action('Rumble', 'Blue', 'TOP'), action('Yunara', 'Red', 'BOT')]
  const jayceReplies = evaluate({ ...replyOptions, draft: jayceBoard, slice3: replyData([], [
    response('Jayce', 'SUP', 'Jayce', 10, 0.2), response('Jayce', 'JGL', 'Jayce', 10, 0.2),
    response('Jayce', 'SUP', 'Lulu', 10, 0.1), response('Yunara', 'BOT', 'Lucian', 10, 0.1),
  ]) })
  assert.deepEqual(jayceReplies.items.map((item) => item.championName).sort(), ['Lucian', 'Lulu'])
  assert.ok(jayceReplies.items.every((item) => item.role !== 'TOP'))
  const offRoleReplies = evaluate({ ...replyOptions, draft: [action('Yunara', 'Red', 'BOT'), action('Rumble', 'Blue', 'TOP')],
    slice3: replyData([], [response('Yunara', 'SUP', 'Jayce', 10, 0.1), response('Yunara', 'JGL', 'Jayce', 10, 0.1)]) })
  assert.equal(offRoleReplies.items.length, 0, 'unpicked Jayce is not viable as SUP or JGL')

  const { default: PrepView } = await vite.ssrLoadModule('/src/components/PrepView.tsx')
  const prep = (locks) => renderToStaticMarkup(React.createElement(PrepView, {
    data: { champions, teams, slice3 }, profiles: null, availableTeams: teams, yearSlice: 'all',
    blueTeam: oneHundredThieves, redTeam: cloud9, myTeam: oneHundredThieves, enemyTeam: cloud9,
    objectivePriority: null, lockedChampions: locks, activeGame: 2, seriesFormat: 3, setupOpen: false,
    setupSelection: {}, onStartMatchSetup() {}, onCancelMatchSetup() {},
  }))
  const duoHtml = prep({})
  const duoRow = duoHtml.match(/<div class="duo-preview-row"[^>]*>[\s\S]*?<\/div>/)?.[0]
  assert.ok(duoRow, 'enemy duo is displayed')
  const duoName = duoRow.match(/<span>([^<]+) \+ /)?.[1]
  const key = champions.find((entry) => entry.name === duoName)?.key
  assert.ok(key, 'duo champion key is available')
  const lockedDuoHtml = prep({ [key]: 1 })
  assert.match(lockedDuoHtml, /class="duo-preview-row is-locked" tabindex="0" data-tooltip="Unavailable: [^"]+ locked \(G1\)" aria-label="Unavailable: [^"]+ locked \(G1\)"/)
  assert.match(lockedDuoHtml, /class="champion-portrait prep-duo-v2-portrait portrait-unavailable-slash"/)
  assert.match(lockedDuoHtml, /class="duo-detail-row is-locked" tabindex="0" data-tooltip="Unavailable: [^"]+ locked \(G1\)" aria-label=/)
  assert.match(lockedDuoHtml, /class="champion-portrait prep-detail-portrait portrait-unavailable-slash"/)
  assert.doesNotMatch(lockedDuoHtml, /<(?:em|small)>Locked<\/(?:em|small)>/)
  const secondName = duoRow.match(/<span>[^<]+ \+ ([^<]+)<\/span>/)?.[1]
  const secondKey = champions.find((entry) => entry.name === secondName)?.key
  assert.ok(secondKey, 'second duo champion key is available')
  const firstLockedRow = lockedDuoHtml.match(/<div class="duo-preview-row is-locked"[^>]*>[\s\S]*?<\/div>/)?.[0]
  assert.equal((firstLockedRow?.match(/portrait-unavailable-slash/g) ?? []).length, 1)
  const bothLockedRow = prep({ [key]: 1, [secondKey]: 2 }).match(/<div class="duo-preview-row is-locked"[^>]*>[\s\S]*?<\/div>/)?.[0]
  assert.ok(bothLockedRow?.includes(`Unavailable: ${duoName} locked (G1); ${secondName} locked (G2)`))
  assert.equal((bothLockedRow?.match(/portrait-unavailable-slash/g) ?? []).length, 2)

  const metaAll = evaluate({ lensId: 'meta_pb', action: 'ban', phase: 'BP1', teams: { Blue: t1, Red: geng }, draft: [] })
  const meta2026 = evaluate({ lensId: 'meta_pb', action: 'pick', phase: 'PICK', teams: { Blue: t1, Red: geng }, yearSlice: 'y2026', draft: [] })
  const firstPosition = (items, name) => items.findIndex((item) => item.championName === name)
  const renderedMetaOrder = [...new Map(metaAll.items.map((item) => [item.championKey, item])).values()]
  assert.deepEqual(renderedMetaOrder.slice(0, 4).map((item) => item.championName), ['Varus', 'Vi', 'Azir', 'Rumble'])
  assert.deepEqual(renderedMetaOrder.slice(0, 4).map((item) => item.presence.presencePct.toFixed(1)), ['68.2', '60.9', '59.6', '56.5'])
  assert.ok(firstPosition(renderedMetaOrder, 'Xin Zhao') > firstPosition(renderedMetaOrder, 'Rumble'))
  assert.ok(firstPosition(renderedMetaOrder, 'Rell') > firstPosition(renderedMetaOrder, 'Rumble'))
  assert.ok(firstPosition(meta2026.items, 'Varus') < firstPosition(meta2026.items, 'Ezreal'))
  assert.equal(metaAll.items.find((item) => item.championName === 'Varus').presence.presencePct.toFixed(2), '68.18')
  assert.equal(meta2026.items.find((item) => item.championName === 'Varus').presence.presencePct.toFixed(2), '75.45')
  const topSix = renderedMetaOrder.slice(0, 6).map((item) => `${item.championName} ${item.presence.presencePct.toFixed(1)}%`)
  const excluded = evaluate({ lensId: 'meta_pb', action: 'pick', phase: 'PICK', teams: { Blue: t1, Red: geng },
    lockedChampionKeys: new Set([champ('Rumble').key]), draft: [action("Kai'Sa", 'Blue', undefined, 'ban'), action('Lucian', 'Red', 'BOT')] })
  assert.equal(excluded.items.some((item) => ['Rumble', "Kai'Sa", 'Lucian'].includes(item.championName)), false)

  const sampleItem = { championKey: champ('Lulu').key, role: 'SUP' }
  assert.equal(matchesDraftLensFilter([sampleItem], champ('Lulu'), 'SUP', 'lul', true), true)
  assert.equal(matchesDraftLensFilter([sampleItem], champ('Lulu'), 'BOT', 'lul', true), false)
  assert.equal(matchesDraftLensFilter([sampleItem], champ('Lulu'), 'BOT', 'Lulu', true), true,
    'exact-name lookup overrides role and lens restrictions')
  const reset = getDraftLensResetKey(1, 4, { phase: 'PICK', action: 'pick', side: 'Blue', actionNumber: 4 })
  assert.equal(resolveDraftLens(null, reset), 'meta_pb', 'initial/default lens is Meta')
  assert.equal(resolveDraftLens({ lens: 'synergy', resetKey: reset }, reset), 'synergy')
  const postLockReset = getDraftLensResetKey(1, 5, { phase: 'PICK', action: 'pick', side: 'Red', actionNumber: 5 })
  const resetSelection = { lens: 'meta_pb', resetKey: reset }
  assert.equal(resolveDraftLens(resetSelection, postLockReset), 'meta_pb', 'lock/turn change resets to Meta')
  assert.equal(resolveDraftLens(resetSelection, reset), 'meta_pb', 'undo cannot restore the prior lens')
  assert.notEqual(getDraftLensResetKey(1, 5, { phase: 'PICK', action: 'pick', side: 'Red', actionNumber: 5 }), reset)
  assert.notEqual(getDraftLensResetKey(2, 4, { phase: 'PICK', action: 'pick', side: 'Blue', actionNumber: 4 }), reset)
  assert.equal(getDraftLensResetKey(1, 4, { phase: 'PICK', action: 'pick', side: 'Blue', actionNumber: 4 }), reset,
    'yearSlice is not part of the reset signature')

  const pillHtml = renderToStaticMarkup(React.createElement(DraftLensBar, {
    action: 'pick', activeLens: 'meta_pb', results: { synergy: bp1Duos }, repliesDisabled: true, onSelect() {},
  }))
  const pickOrder = ['Meta (P+B)', 'Our Comfort', 'Enemy Comfort', 'Duos', 'Replies']
  assert.deepEqual(pickOrder.map((label) => pillHtml.indexOf(label)).sort((a, b) => a - b),
    pickOrder.map((label) => pillHtml.indexOf(label)))
  assert.match(pillHtml, /draft-lens-pill is-active[^\"]*" aria-pressed="true"[^>]*>[^<]*<span>Meta \(P\+B\)<\/span>/)
  assert.equal(pillHtml.includes('draft-lens-count'), false, 'passive BP1 pairs do not create an urgency badge')
  assert.equal(pillHtml.includes('Holding'), false, 'Draft lens pills do not include the redundant Holding role option')
  assert.match(lensBarSource, /Duos separates live board triggers/)
  const banHtml = renderToStaticMarkup(React.createElement(DraftLensBar, {
    action: 'ban', activeLens: 'meta_pb', results: { synergy: bp1Duos }, repliesDisabled: true, onSelect() {},
  }))
  const banOrder = ['Meta (P+B)', 'Enemy Comfort', 'Our Comfort', 'Duos']
  assert.deepEqual(banOrder.map((label) => banHtml.indexOf(label)).sort((a, b) => a - b),
    banOrder.map((label) => banHtml.indexOf(label)))
  assert.equal(banHtml.includes('Replies'), false)
  const repliesSignalHtml = renderToStaticMarkup(React.createElement(DraftLensBar, {
    action: 'pick', activeLens: 'meta_pb', results: { synergy: bp1Duos, replies: rotationResult },
    repliesDisabled: false, onSelect() {},
  }))
  const repliesSignalPill = repliesSignalHtml.match(/<button[^>]*has-signal[^>]*>[\s\S]*?<\/button>/g)?.find((html) => html.includes('Replies'))
  assert.match(repliesSignalPill ?? '', /<span>Replies<\/span><span class="draft-lens-count">2<\/span>/,
    'enabled Replies with items shows its signal count')
  const repliesDisabledHtml = renderToStaticMarkup(React.createElement(DraftLensBar, {
    action: 'pick', activeLens: 'meta_pb', results: { synergy: bp1Duos, replies: rotationResult },
    repliesDisabled: true, onSelect() {},
  }))
  const disabledRepliesPill = repliesDisabledHtml.match(/<button[^>]*disabled[^>]*>[\s\S]*?<\/button>/g)?.find((html) => html.includes('Replies'))
  assert.ok(disabledRepliesPill)
  assert.equal(disabledRepliesPill.includes('has-signal'), false, 'disabled Replies stay matte without urgency count')
  assert.match(css, /\.draft-lens-pill[^}]*font-size: 12px/)
  assert.doesNotMatch(css.match(/\.draft-lens-bar \{[^}]+\}/)?.[0] ?? '', /168px/)
  assert.match(css, /@media \(max-width: 1023px\)[\s\S]*?\.draft-lens-pills \{ flex-wrap: wrap; \}/)
  assert.match(css, /champion-list\.is-duo-list \{\s*display: grid;[\s\S]*?grid-template-columns: repeat\(2/)
  assert.match(css, /@media \(max-width: 1023px\)[\s\S]*?champion-list\.is-duo-list \{ grid-template-columns: minmax\(0, 1fr\); \}/)
  assert.match(appSource, /!draftComplete && <DraftLensBar/)
  assert.match(appSource, /useState<\{ lens: DraftLensId; resetKey: string \}>\(\{ lens: 'meta_pb', resetKey: '' \}\)/)
  assert.match(appSource, /resolveDraftLens\(lensSelection, draftLensResetKey\)/)
  assert.equal([...appSource.matchAll(/setLensSelection\(\(current\) => \(\{ \.\.\.current, lens: 'meta_pb' \}\)\)/g)].length, 2,
    'lock and undo mutations persist Meta so returning to an old reset key cannot restore a previous lens')
  assert.match(appSource, /if \(lens && !exactChampionMatch\)[\s\S]*?lensRank\.get\(left\.key\)/)
  assert.match(appSource, /draftComplete && <LiveContextStrip/)
  console.log(`BP1 · Ban 1 Meta (P+B) top-6: ${topSix.join(' | ')}`)
  console.log(`Duos urgency: BP1 ${bp1Duos.hasUrgentSignal}; BP2 Yunara ${evaluate({ lensId: 'synergy', action: 'ban', phase: 'BP2', draft: [action('Yunara', 'Red', 'BOT')] }).hasUrgentSignal}`)
  console.log('Draft lenses: pair cards, resets, ranking, filters and pill order passed')
} finally {
  await vite.close()
}