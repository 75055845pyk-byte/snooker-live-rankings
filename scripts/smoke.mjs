#!/usr/bin/env node
/**
 * Lightweight browser smoke test for the built site (or dev server).
 *
 *   npm run build && npm run preview -- --host 127.0.0.1 --port 4173
 *   npm run smoke                      # default BASE_URL=http://127.0.0.1:4173/
 *
 * Expectations are derived from the current data/*.json snapshot (players, events,
 * cut-line gaps, bracket slots …), so the checks stay valid as the pipeline refreshes
 * data.  Covers the 4-tab information architecture (榜单 / 待扣 / 三大赛 / 赛程),
 * expandable search, What-If drawer, data-status modal, mobile first-screen density,
 * mobile frozen matrix columns and the PWA/iOS shell.
 * Requires a local Chrome/Chromium (playwright-core uses channel "chrome" by default,
 * override with CHROME_CHANNEL=msedge).  No browser is downloaded.
 */
import fs from 'node:fs'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173/'
const CHANNEL = process.env.CHROME_CHANNEL || 'chrome'
const READ_DIR = process.env.DATA_DIR || path.resolve('data')

const rankings = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'rankings.json'), 'utf-8'))
const oneYear = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'one_year.json'), 'utf-8'))
const meta = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'meta.json'), 'utf-8'))
const schedule = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'schedule.json'), 'utf-8'))
const invDoc = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'invitationals.json'), 'utf-8'))
const matchesDoc = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'matches.json'), 'utf-8'))
const oddsDoc = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'odds.json'), 'utf-8'))
const matchCount = matchesDoc.matches.length
const nextIsoDate = (iso) => {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + 1))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}
const matchTomorrow = nextIsoDate(matchesDoc.today)
const isTodayMatch = (m) => {
  if (m.dateBeijing === matchesDoc.today) return true
  if (m.dateBeijing !== matchTomorrow) return false
  const h = Number((m.timeBeijing || '').split(':')[0])
  return Number.isFinite(h) && h >= 0 && h < 5
}
const matchTodayCount = matchesDoc.matches.filter(isTodayMatch).length
const matchMastersCount = matchesDoc.matches.filter((m) => m.seriesKey === 'masters').length
const matchGermanCount = matchesDoc.matches.filter((m) => m.seriesKey === 'german-masters').length
const matchCompletedCount = matchesDoc.matches.filter((m) => m.status === 'completed').length
const matchUndatedCompleted = matchesDoc.matches.filter((m) => m.status === 'completed' && !m.scheduledUtc)
const firstRowMatch = matchesDoc.matches[0]
const firstPendingMatch = matchesDoc.matches.find((m) => m.status === 'live') || matchesDoc.matches.find((m) => m.status === 'pending') || null
const matchMetaLabel = (m) => `${[m.eventShortZh, m.stageZh, m.roundZh].filter(Boolean).join(' · ')}${m.bestOf ? ` · BO${m.bestOf}` : ''}`
const shortNameOf = (p) => {
  const n = p?.nameZh || p?.nameEn || ''
  return n.includes('·') ? n.split('·').pop() : n
}
const heroKickoffExpected = firstPendingMatch
  ? (firstPendingMatch.status === 'live' ? 'LIVE' : (firstPendingMatch.timeBeijing || '—'))
  : '完赛'
const heroStrapExpected = firstPendingMatch
  ? (firstPendingMatch.status === 'live' ? 'LIVE SCOREBOARD' : 'NEXT MATCH')
  : 'LATEST RESULT'
// ---- data-driven focus selection (mirrors ScheduleView agendaGroups + focus memo) ----
const scheduleItems = [...schedule.current, ...schedule.remaining]
const phaseLabelOf = (phase) => ({ in_progress: '进行中', today_start: '今日开赛', upcoming: '未开赛', completed: '已完赛', finished: '已完赛' })[phase] || ''
const itemPhaseOf = (it) => {
  if (it.status === 'finished') return 'finished'
  const me = matchesDoc.events.find((e) => Number(e.id) === Number(it.id))
  if (me?.status) return me.status
  if (it.status === 'in_progress') return 'in_progress'
  if (it.start <= matchesDoc.today && matchesDoc.today <= it.end) return 'in_progress'
  if (it.start > matchesDoc.today) return 'upcoming'
  return 'completed'
}
const phaseScoreOf = (phase) => (phase === 'in_progress' ? 0 : phase === 'today_start' ? 1 : phase === 'upcoming' ? 2 : 3)
const agendaGroupData = (() => {
  const map = new Map()
  for (const it of scheduleItems) {
    const key = it.slug === 'championship-league' ? 'championship-league' : `event:${it.id}`
    if (!map.has(key)) map.set(key, [])
    map.get(key).push(it)
  }
  const groups = []
  for (const [key, raw] of map) {
    const items = [...raw].sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id)
    const isSeries = key === 'championship-league'
    const active = isSeries
      ? items.find((it) => ['in_progress', 'today_start'].includes(itemPhaseOf(it))) ||
        items.find((it) => itemPhaseOf(it) === 'upcoming') ||
        items[items.length - 1]
      : items[0]
    groups.push({ key, series: isSeries, items, target: active, start: items[0].start })
  }
  return groups
})()
const focusGroupData = agendaGroupData
  .map((g) => {
    const target = g.series ? g.target : g.items[0]
    const phase = itemPhaseOf(target)
    return { g, target, phase, score: phaseScoreOf(phase) }
  })
  .sort((a, b) => a.score - b.score || a.g.start.localeCompare(b.g.start))[0] || null
const focusTarget = focusGroupData?.target || null
const focusPhase = focusGroupData?.phase || 'completed'
const focusPhaseText = phaseLabelOf(focusPhase)
const focusStageLabel = (focusTarget?.nameZh.match(/(第\s*\d+\s*组|冠军组)/) || [])[0] || ''
const focusSeriesBase = (focusTarget?.nameZh || '').replace(/\s*(第\s*\d+\s*组|冠军组)\s*$/, '').trim()
const focusExpectedTitle = focusGroupData?.g.series && focusStageLabel ? `${focusSeriesBase} · ${focusStageLabel}` : (focusTarget?.nameZh || '')
const focusVenueParts = [focusTarget?.venue, focusTarget?.city].filter(Boolean)
const focusIsSeries = !!focusGroupData?.g.series
const whatIfTarget = rankings.currentEvent
const focusSimLabel = whatIfTarget && focusTarget && whatIfTarget.slug !== focusTarget.slug ? `推演${whatIfTarget.shortZh || '下站'}` : '推演本站'
const focusEventMatches = focusTarget ? matchesDoc.matches.filter((m) => Number(m.eventId) === Number(focusTarget.id)) : []
const focusDoneMatches = focusEventMatches.filter((m) => m.status === 'completed')
const focusPendingCount = focusEventMatches.filter((m) => m.status === 'pending').length
const focusLiveCount = focusEventMatches.filter((m) => m.status === 'live').length
const focusLiveMatches = focusEventMatches.filter((m) => m.status === 'live')
const heroLive = focusLiveMatches[0] || null
const focusExpectProgress = focusLiveCount > 0 || (focusDoneMatches.length > 0 && focusPendingCount > 0)
const recentFocusDone = [...focusDoneMatches].reverse().slice(0, 4)
const clGroupData = agendaGroupData.find((g) => g.series)
const clItemsData = clGroupData?.items || []
const clCount = clItemsData.length
const clTarget = clGroupData?.target || clItemsData[0] || null
const clPhase = clTarget ? itemPhaseOf(clTarget) : 'completed'
const clPhaseText = phaseLabelOf(clPhase)
const clFirst = clItemsData[0] || null
const clSecond = clItemsData[1] || null
const clLast = clItemsData[clItemsData.length - 1] || null
const clStageLabel = (it) => (it?.nameZh.match(/(第\s*\d+\s*组|冠军组)/) || [])[0] || ''
const clVenueParts = [clTarget?.venue, clTarget?.city].filter(Boolean)
const clCollapsedSummary = focusIsSeries ? `冠军联赛系列 · 其余 ${Math.max(0, clCount - 1)} 组` : `共 ${clCount} 组`
const nonCompletedCount = matchesDoc.matches.filter((m) => m.status !== 'completed').length
const compactUpcomingExpected = recentFocusDone.length > 0 ? Math.min(4, nonCompletedCount) : Math.min(8, matchCount)
const defaultAllRowCount = recentFocusDone.length > 0 ? compactUpcomingExpected + recentFocusDone.length : Math.min(8, matchCount)

const gbp = (n) => '£' + Math.round(n).toLocaleString('en-US')
const sgbp = (n) => (!n ? '£0' : (n > 0 ? '+' : '-') + '£' + Math.abs(Math.round(n)).toLocaleString('en-US'))
const compact = (n) => {
  if (!n) return '0'
  const a = Math.abs(n)
  const s = n < 0 ? '-' : ''
  if (a >= 1_000_000) return s + (a / 1_000_000).toFixed(2).replace(/\.?0+$/, '') + 'M'
  if (a >= 100_000) return s + Math.round(a / 1000) + 'k'
  if (a >= 1000) return s + (a / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return s + a
}
const pname = (p) => p.nameZh || p.nameEn
const shortName = (p) => {
  const n = pname(p)
  return n.includes('·') ? n.split('·').pop() : n
}
const norm = (s) => s.replace(/\s+/g, ' ').trim()

// ---- dual-mode helpers (mirror src/App.tsx + RankingsView + MatrixView)
const ceDoc = rankings.currentEvent
const autoMode = ceDoc?.inProgress ? 'temporary' : 'official'
const otherMode = autoMode === 'official' ? 'temporary' : 'official'
const modeTestId = (m) => (m === 'official' ? 'mode-official' : 'mode-preview')
const baseTotal = (p, mode) => (mode === 'official' ? (p.officialTotal ?? p.liveTotal) : p.liveTotal)
const baseRank = (p, mode) => (mode === 'official' ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank)
const defShown = (p, mode) => (mode === 'official' ? p.defendingTotal + (p.activeDefending ?? 0) : p.defendingTotal)
const topOf = (mode, list = rankings.players) =>
  [...list].sort((a, b) => baseRank(a, mode) - baseRank(b, mode) || pname(a).localeCompare(pname(b), 'zh-Hans-CN'))[0]
const top16Count = (mode) => rankings.players.filter((p) => baseRank(p, mode) <= 16).length
const top16n = top16Count(autoMode)
const baseColCount = rankings.events.length + (autoMode === 'official' ? 1 : 0)
const nodeCount = baseColCount + 1
const discSlugs = rankings.events.filter((e) => e.discontinued).map((e) => e.slug)
const simSlugs = rankings.events
  .filter((e) => !e.discontinued && (e.status ?? 'upcoming') === 'upcoming' && (e.prizeTable?.length ?? 0) > 0)
  .map((e) => e.slug)

const CHECK_LABELS = {
  player_sets_match: '预览榜 / 赛季末榜球员集合一致',
  official_player_sets_match: '预览榜 / 正式榜球员集合一致',
  remaining_events_mapped_to_prev_season: '剩余排名赛均已映射到两年前同站',
  t35_sorted_by_total: '预览榜按积分降序',
  t42_sorted_by_total: '赛季末榜按积分降序',
  official_total_identity: '预览总分 − 积分变动 = 正式总分',
  official_rank_identity: '官方排名与名次变动自洽',
  official_window_identity: '正式 / 预览双口径恒等（£0）',
  live_cutoff_identity: '本站结算口径：积分变动 = 本站所得 − 两年前同站已扣',
}

let passed = 0
const failures = []
function check(name, cond, extra = '') {
  if (cond) {
    passed += 1
    console.log(`  ok  ${name}`)
  } else {
    failures.push(name)
    console.error(`FAIL  ${name} ${extra}`)
  }
}

const browser = await chromium.launch({ channel: CHANNEL, headless: true })
const errors = []

async function newPage(viewport, extra = {}) {
  const ctx = await browser.newContext({ viewport, ...extra })
  const page = await ctx.newPage()
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console] ${m.text()}`) })
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`))
  return { ctx, page }
}

async function pickPlayer(page, name) {
  const changeBtn = page.locator('button[aria-label="更换球员"]')
  if ((await changeBtn.count()) > 0) {
    await changeBtn.first().click()
    await page.waitForTimeout(100)
  }
  await page.getByLabel('搜索并选择球员').fill(name)
  await page.waitForTimeout(260)
  await page.locator('div.absolute button', { hasText: name }).first().click()
}

async function readSearchPanel(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="search-panel"]')
    const input = document.querySelector('#player-search')
    return {
      open: panel?.dataset.open ?? null,
      h: panel ? panel.getBoundingClientRect().height : -1,
      tab: input ? input.tabIndex : null,
      value: input ? input.value : null,
      fs: input ? parseFloat(getComputedStyle(input).fontSize) : 0,
      activeId: document.activeElement?.id || '',
      expanded: document.querySelector('[data-testid="search-toggle"]')?.getAttribute('aria-expanded') || '',
    }
  })
}

try {
  // ================================================================== desktop 1440×900
  const { ctx, page } = await newPage({ width: 1440, height: 900 })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="schedule-view"]')
  await page.waitForTimeout(260)
  const rows = page.locator('[data-testid="rankings-list"] .rank-row')

  // ---- topbar: unified 4 tabs (01 赛程 first) + default landing 赛程 + focus band
  const navLabels = (await page.locator('nav[aria-label="视图切换"] button').allInnerTexts()).map((s) => norm(s))
  check(
    'desktop topbar has 4 primary tabs in order 01 赛程 / 02 榜单 / 03 待扣 / 04 三大赛 and lands on 赛程 by default',
    navLabels.join('|') === '01 赛程|02 榜单|03 待扣|04 三大赛' &&
      (await page.locator('[data-testid="nav-schedule"]').getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="schedule-view"]').isVisible()) &&
      (await page.locator('[data-testid="rankings-list"]').count()) === 0,
    navLabels.join('|'),
  )
  // ---- Swiss 7:5 hero + 近期对阵秩序表 + merged CL series
  const focusBox = await page.locator('[data-testid="schedule-focus"]').boundingBox()
  const focusText = norm(await page.locator('[data-testid="schedule-focus"]').innerText())
  const heroKickoffText = norm(await page.locator('[data-testid="hero-kickoff"]').innerText())
  const heroStrapText = norm(await page.locator('[data-testid="hero-strap"]').innerText())
  check(
    `赛程 Hero band (7:5 Swiss grid, ≤360px): nearest focus ${focusExpectedTitle} ${focusPhaseText} + 查看世界排名 / ${focusSimLabel}`,
    !!focusBox && focusBox.height <= 360 && focusText.includes(focusExpectedTitle) &&
      focusText.includes(focusPhaseText) &&
      focusVenueParts.every((part) => focusText.includes(part)) &&
      (await page.locator('[data-testid="schedule-go-rankings"]').innerText()).includes('查看世界排名') &&
      norm(await page.locator('[data-testid="schedule-simulate"]').innerText()) === focusSimLabel &&
      focusSimLabel === `推演${whatIfTarget.shortZh}` && !focusText.includes('推演本站') &&
      (await page.locator('[data-testid="schedule-simulate"]').getAttribute('title')).includes(whatIfTarget.shortZh) &&
      !(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth)),
    JSON.stringify({ h: focusBox?.height, text: focusText.slice(0, 160), focusExpectedTitle, focusPhaseText, focusSimLabel }),
  )
  check(
    `Hero 焦点对阵 picks live > next upcoming (${heroKickoffText} · ${heroStrapText}), never an older completed fixture as NEXT MATCH`,
    heroKickoffText === heroKickoffExpected && heroStrapText.includes(heroStrapExpected) &&
      (heroStrapExpected !== 'NEXT MATCH' || !heroStrapText.includes('LATEST RESULT')) &&
      (firstPendingMatch && firstPendingMatch.dateBeijing === matchesDoc.today
        ? focusText.includes(`今日 · ${matchesDoc.today.slice(5)}`)
        : true),
    JSON.stringify({ heroKickoffText, heroKickoffExpected, heroStrapText, heroStrapExpected }),
  )
  const heroProgressLoc = page.locator('[data-testid="schedule-focus"] [data-testid="hero-progress"]')
  const heroProgressText = (await heroProgressLoc.count()) ? norm(await heroProgressLoc.innerText()) : ''
  const expectedProgressText = [
    focusDoneMatches.length > 0 ? `已完 ${focusDoneMatches.length} 场` : null,
    focusPendingCount > 0 ? `待赛 ${focusPendingCount} 场` : null,
    focusLiveCount > 0 ? `进行中 ${focusLiveCount} 场` : null,
  ].filter(Boolean).join(' · ')
  check(
    `Hero 标题副行 shows focus event progress: ${expectedProgressText || '(none)'}`,
    focusExpectProgress
      ? (await heroProgressLoc.count()) === 1 &&
        (focusDoneMatches.length === 0 || heroProgressText.includes(`已完 ${focusDoneMatches.length} 场`)) &&
        (focusPendingCount === 0 || heroProgressText.includes(`待赛 ${focusPendingCount} 场`)) &&
        (focusLiveCount === 0 || heroProgressText.includes(`进行中 ${focusLiveCount} 场`))
      : (await heroProgressLoc.count()) === 0,
    heroProgressText,
  )
  const heroScoreLoc = page.locator('[data-testid="schedule-focus"] [data-testid="hero-score"]')
  const heroScoreCount = await heroScoreLoc.count()
  const heroScoreText = heroScoreCount ? norm(await heroScoreLoc.innerText()) : ''
  const heroScoreBg = heroScoreCount ? await heroScoreLoc.evaluate((el) => getComputedStyle(el).backgroundColor) : ''
  check(
    `Hero live scoreboard (crimson X : Y + LIVE / IN PLAY NOW / LIVE SCOREBOARD + 进度条 进行中 ${focusLiveCount} 场)`,
    focusLiveCount === 0 || (
      heroKickoffText === 'LIVE' && heroStrapText.includes('LIVE SCOREBOARD') &&
      heroScoreCount === 1 && heroScoreText === `${heroLive.score1} : ${heroLive.score2}` &&
      (await heroScoreLoc.getAttribute('data-live')) === 'true' &&
      heroScoreBg === 'rgb(163, 32, 25)' &&
      focusText.includes('IN PLAY NOW') && focusText.includes('实时更新中') &&
      heroProgressText.includes(`进行中 ${focusLiveCount} 场`)
    ),
    JSON.stringify({ heroLive: heroLive?.id, heroKickoffText, heroStrapText, heroScoreText, heroScoreBg }),
  )

  const matchRows = page.locator('[data-testid="match-row"]')
  const upcomingRows = page.locator('[data-testid="match-row"]:not([data-recent="true"])')
  const recentRows = page.locator('[data-testid="match-row"][data-recent="true"]')
  const recentBox = page.locator('[data-testid="match-recent-results"]')
  const firstMatchText = norm(await matchRows.first().innerText())
  const firstGroupHeadText = norm(await page.locator('[data-testid="match-group-head"]').first().innerText())
  const firstTimeHeadText = norm(await page.locator('[data-testid="match-time-head"]').first().innerText())
  const firstMatchBox = await matchRows.first().boundingBox()
  const firstTimeExpect = firstRowMatch.timeBeijing || (firstRowMatch.status === 'live' ? '进行中' : '完赛')
  const firstDateExpect = firstRowMatch.dateBeijing
    ? (isTodayMatch(firstRowMatch) ? '今日' : `${Number(firstRowMatch.dateBeijing.slice(5, 7))}/${Number(firstRowMatch.dateBeijing.slice(8, 10))}`)
    : (firstRowMatch.status === 'live' ? '进行中' : '已完赛')
  check(
    `近期对阵秩序表 is the schedule home core: ${matchCount} fixtures, default shows ${compactUpcomingExpected} upcoming${recentFocusDone.length ? ` + ${recentFocusDone.length} latest results` : ''} (${defaultAllRowCount} rows) grouped by date/stage + time rail`,
    matchCount > 8 && (await matchRows.count()) === defaultAllRowCount && (await upcomingRows.count()) === compactUpcomingExpected &&
      !!firstMatchBox && firstMatchBox.height >= 36 && firstMatchBox.height <= 72 &&
      firstGroupHeadText.includes(firstDateExpect) && firstGroupHeadText.includes(matchMetaLabel(firstRowMatch)) &&
      firstTimeHeadText.includes(firstTimeExpect) &&
      firstMatchText.includes(shortNameOf(firstRowMatch.player1)) && firstMatchText.includes(shortNameOf(firstRowMatch.player2)) &&
      (firstRowMatch.status !== 'pending' || firstMatchText.includes('VS')) &&
      (await page.locator('[data-testid="match-odds"]').count()) === 0 && oddsDoc.matches.length === 0,
    `${firstGroupHeadText} | ${firstTimeHeadText} || ${firstMatchText} | h=${firstMatchBox?.height}`,
  )
  const recentBoxBox = recentFocusDone.length ? await recentBox.boundingBox() : null
  const recentFirst = recentFocusDone[0]
  const recentFirstText = recentFirst ? norm(await page.locator(`[data-testid="match-row"][data-recent="true"][data-match-id="${recentFirst.id}"]`).innerText()) : ''
  const recentAllText = (await page.locator('[data-testid="match-recent-all"]').count()) ? norm(await page.locator('[data-testid="match-recent-all"]').innerText()) : ''
  const recentHeadText = (await page.locator('[data-testid="match-recent-head"]').count()) ? norm(await page.locator('[data-testid="match-recent-head"]').innerText()) : ''
  const liveRowsDefault = page.locator('[data-testid="match-row"][data-status="live"]:not([data-recent="true"])')
  const liveDefaultCount = await liveRowsDefault.count()
  const firstLiveText = liveDefaultCount ? norm(await liveRowsDefault.first().innerText()) : ''
  const firstLiveShadow = liveDefaultCount ? await liveRowsDefault.first().evaluate((el) => getComputedStyle(el).boxShadow) : ''
  check(
    `秩序表 IN PLAY / 进行中 行置顶并高亮（${Math.min(focusLiveCount, compactUpcomingExpected)} 场 live：红底 + IN PLAY + 实时局分）`,
    focusLiveCount === 0 || (
      liveDefaultCount === Math.min(focusLiveCount, compactUpcomingExpected) &&
      (await upcomingRows.first().getAttribute('data-status')) === 'live' &&
      firstLiveText.includes('IN PLAY') && firstLiveText.includes('进行中') &&
      firstLiveText.includes(`${heroLive.score1} - ${heroLive.score2}`) &&
      firstLiveShadow !== 'none'
    ),
    JSON.stringify({ liveDefaultCount, firstLiveText: firstLiveText.slice(0, 120), firstLiveShadow }),
  )
  check(
    `默认全部视图露出 已完赛 · 最新赛果：${recentFocusDone.length} 场真实比分 + 查看全部 ${matchCompletedCount} 场 →，桌面首屏可见`,
    recentFocusDone.length === 0 || (
      (await recentBox.count()) === 1 && (await recentBox.isVisible()) &&
      (await recentRows.count()) === recentFocusDone.length &&
      recentHeadText.includes('已完赛 · 最新赛果') && recentAllText.includes(`查看全部 ${matchCompletedCount} 场 →`) &&
      recentFirstText.includes(`${recentFirst.score1} - ${recentFirst.score2}`) && recentFirstText.includes('完赛') &&
      recentFirstText.includes(shortNameOf(recentFirst.player1)) && recentFirstText.includes(shortNameOf(recentFirst.player2)) &&
      (await recentRows.evaluateAll((els) => els.map((e) => e.dataset.matchId))).join(',') === recentFocusDone.map((m) => m.id).join(',') &&
      (await recentRows.evaluateAll((els) => els.map((e) => e.dataset.status))).every((s) => s === 'completed') &&
      !!recentBoxBox && recentBoxBox.y >= 0 && recentBoxBox.y + recentBoxBox.height <= 900
    ),
    JSON.stringify({ recentBoxBox, recentAllText, recentFirstText: recentFirstText.slice(0, 90) }),
  )
  const completedTab = page.locator('[data-testid="match-filter-completed"]')
  const completedTabText = (await completedTab.count()) ? norm(await completedTab.innerText()) : ''
  check(
    `近期对阵 filters carry counts: 全部 ${matchCount} / 今日 ${matchTodayCount}${matchCompletedCount > 0 ? ` / 已完赛 ${matchCompletedCount}` : ''} / 大师赛 ${matchMastersCount} / 德国赛 ${matchGermanCount}`,
    norm(await page.locator('[data-testid="match-filter-all"]').innerText()).includes(`全部 ${matchCount}`) &&
      norm(await page.locator('[data-testid="match-filter-today"]').innerText()).includes(`今日 ${matchTodayCount}`) &&
      (matchCompletedCount > 0 ? (await completedTab.count()) === 1 && completedTabText.includes(`已完赛 ${matchCompletedCount}`) : (await completedTab.count()) === 0) &&
      norm(await page.locator('[data-testid="match-filter-masters"]').innerText()).includes(`大师赛 ${matchMastersCount}`) &&
      norm(await page.locator('[data-testid="match-filter-german"]').innerText()).includes(`德国赛 ${matchGermanCount}`),
  )
  if (matchCompletedCount > 0) {
    await page.locator('[data-testid="match-recent-all"]').click()
    await page.waitForTimeout(240)
    const completedDefault = Math.min(8, matchCompletedCount)
    const completedActive = await page.locator('[data-testid="match-filter-completed"]').getAttribute('data-active')
    const completedStatuses = await matchRows.evaluateAll((els) => els.map((e) => e.dataset.status))
    check(
      `已完赛 · 最新赛果 查看全部 → switches to 已完赛 filter: compact hidden, ${completedDefault} completed rows default + 展开全部 ${matchCompletedCount} 场`,
      completedActive === 'true' && (await recentBox.count()) === 0 &&
        (await matchRows.count()) === completedDefault && completedStatuses.every((s) => s === 'completed') &&
        norm(await page.locator('[data-testid="match-expand"]').innerText()).includes(`展开全部 ${matchCompletedCount} 场`),
      JSON.stringify({ completedActive, rows: await matchRows.count(), hasRecent: await recentBox.count() }),
    )
    await page.locator('[data-testid="match-expand"]').click()
    await page.waitForTimeout(240)
    check(
      `已完赛 filter 展开全部 lists all ${matchCompletedCount} finished scores (all data-status=completed)`,
      (await matchRows.count()) === matchCompletedCount &&
        (await matchRows.evaluateAll((els) => els.map((e) => e.dataset.status))).every((s) => s === 'completed'),
    )
    await page.locator('[data-testid="match-filter-all"]').click()
    await page.waitForTimeout(240)
    check(
      `switching back to 全部 restores ${compactUpcomingExpected} upcoming + 已完赛 · 最新赛果 ${recentFocusDone.length} rows`,
      (await recentBox.count()) === 1 && (await upcomingRows.count()) === compactUpcomingExpected && (await recentRows.count()) === recentFocusDone.length,
    )
  }
  // filter 今日 (includes next-day 00:00–05:00 late-night UK session)
  await page.locator('[data-testid="match-filter-today"]').click()
  await page.waitForTimeout(200)
  const todayDates = await matchRows.evaluateAll((els) => els.map((el) => el.dataset.date))
  const todayShown = Math.min(8, matchTodayCount)
  check(
    `match filter 今日 shows today + next-day 00:00–05:00 fixtures (${matchTodayCount} total, ${todayShown} shown)`,
    (await matchRows.count()) === todayShown &&
      todayDates.every((d) => d === matchesDoc.today || d === matchTomorrow),
    JSON.stringify({ count: todayDates.length, matchTodayCount, todayDates }),
  )
  // filter 大师赛
  await page.locator('[data-testid="match-filter-masters"]').click()
  await page.waitForTimeout(200)
  const mastersRowText = norm(await matchRows.first().innerText())
  const mastersGroupHeadText = norm(await page.locator('[data-testid="match-group-head"]').first().innerText())
  const mastersSeries = await matchRows.evaluateAll((els) => els.map((el) => el.dataset.series))
  const mastersTimeHeadText = norm(await page.locator('[data-testid="match-time-head"]').first().innerText())
  check(
    `match filter 大师赛 shows ${matchMastersCount} Masters R1 fixtures from invitationals.json (16 强 · BO11 · 1/10 21:00)`,
    (await matchRows.count()) === matchMastersCount && mastersSeries.every((s) => s === 'masters') &&
      mastersGroupHeadText.includes('1/10') && mastersTimeHeadText.includes('21:00') && mastersGroupHeadText.includes('大师赛 · 16 强 · BO11') &&
      mastersRowText.includes('吴宜泽') && mastersRowText.includes('卡特'),
    `${mastersGroupHeadText} | ${mastersTimeHeadText} || ${mastersRowText}`,
  )
  // filter 德国赛 (16 > 8 -> collapsed to 8 + 展开全部)
  await page.locator('[data-testid="match-filter-german"]').click()
  await page.waitForTimeout(200)
  const germanRowText = norm(await matchRows.first().innerText())
  const germanSeries = await matchRows.evaluateAll((els) => els.map((el) => el.dataset.series))
  const germanGroupHeadText = norm(await page.locator('[data-testid="match-group-head"]').first().innerText())
  const germanTimeHeadText = norm(await page.locator('[data-testid="match-time-head"]').first().innerText())
  check(
    `match filter 德国赛 collapses ${matchGermanCount} Berlin held-over R1 fixtures from draws.json to 8 rows + 展开`,
    (await matchRows.count()) === 8 && germanSeries.every((s) => s === 'german-masters') &&
      germanGroupHeadText.includes('1/25') && germanTimeHeadText.includes('22:00') && germanGroupHeadText.includes('德国赛 · 64 强 · BO9') &&
      germanRowText.includes('特鲁姆普') && germanRowText.includes('奥唐纳') &&
      norm(await page.locator('[data-testid="match-expand"]').innerText()).includes(`展开全部 ${matchGermanCount} 场`),
    `${germanGroupHeadText} | ${germanTimeHeadText} || ${germanRowText}`,
  )
  await page.locator('[data-testid="match-expand"]').click()
  await page.waitForTimeout(220)
  check(
    `展开全部 reveals all ${matchGermanCount} German fixtures and toggles to 收起`,
    (await matchRows.count()) === matchGermanCount && norm(await page.locator('[data-testid="match-expand"]').innerText()).includes('收起'),
  )
  await page.locator('[data-testid="match-filter-all"]').click()
  await page.waitForTimeout(220)
  check(
    `switching filter back to 全部 resets to default ${defaultAllRowCount} rows (${compactUpcomingExpected} upcoming${recentFocusDone.length ? ` + ${recentFocusDone.length} latest results` : ''})`,
    (await matchRows.count()) === defaultAllRowCount && (await upcomingRows.count()) === compactUpcomingExpected &&
      (recentFocusDone.length === 0 || (await recentBox.count()) === 1),
  )
  await page.locator('[data-testid="match-expand"]').click()
  await page.waitForTimeout(250)
  check(
    `match 展开全部 shows all ${matchCount} fixtures (kickoff-sorted upcoming first, then completed results at group end; compact block folded in)`,
    (await matchRows.count()) === matchCount &&
      (await recentBox.count()) === 0 &&
      norm(await page.locator('[data-testid="match-expand"]').innerText()).includes('收起') &&
      norm(await page.locator('[data-testid="match-time-head"]').first().innerText()).includes(firstTimeExpect),
  )
  const doneRows = page.locator('[data-testid="match-row"][data-status="completed"]')
  const groupHeadsAll = (await page.locator('[data-testid="match-group-head"]').allInnerTexts()).map(norm)
  const timeHeadsAll = (await page.locator('[data-testid="match-time-head"]').allInnerTexts()).map(norm)
  const firstDone = matchesDoc.matches.find((m) => m.status === 'completed')
  const firstDoneText = firstDone ? norm(await page.locator(`[data-testid="match-row"][data-match-id="${firstDone.id}"]`).innerText()) : ''
  check(
    `completed results render inside the order table with scores (${matchCompletedCount} completed, first ${firstDone ? `${firstDone.score1} - ${firstDone.score2}` : '—'})`,
    (await doneRows.count()) === matchCompletedCount &&
      (matchUndatedCompleted.length === 0 || (groupHeadsAll.some((t) => t.includes('已完赛')) && timeHeadsAll.some((t) => t.includes('完赛')))) &&
      (!firstDone || (
        firstDoneText.includes(`${firstDone.score1} - ${firstDone.score2}`) && firstDoneText.includes('完赛') &&
        firstDoneText.includes(shortNameOf(firstDone.player1)) && firstDoneText.includes(shortNameOf(firstDone.player2)) &&
        (firstDone.scheduledUtc ? true : (await page.locator(`[data-testid="match-row"][data-match-id="${firstDone.id}"]`).getAttribute('data-date')) === '')
      )),
    JSON.stringify({ done: await doneRows.count(), matchCompletedCount, firstDone: firstDone?.id, firstDoneText: firstDoneText.slice(0, 80) }),
  )
  await page.locator('[data-testid="match-expand"]').click()
  await page.waitForTimeout(240)
  check(
    `collapsing 全部 restores compact 已完赛 · 最新赛果 block (${defaultAllRowCount} default rows, 展开全部 ${matchCount} 场)`,
    (await matchRows.count()) === defaultAllRowCount &&
      (recentFocusDone.length === 0 || ((await recentBox.count()) === 1 && (await recentRows.count()) === recentFocusDone.length)) &&
      norm(await page.locator('[data-testid="match-expand"]').innerText()).includes(`展开全部 ${matchCount} 场`),
  )

  // ---- station agenda v2: dedup dates/venues, micro badges, merged CL series, precise phases ----
  const agendaText = norm(await page.locator('[data-testid="schedule-agenda"]').innerText())
  const series = page.locator('[data-testid="schedule-series-championship-league"]')
  const seriesHead = norm(await page.locator('[data-testid="series-toggle-championship-league"]').innerText())
  check(
    `站级赛程 folds 冠军联赛 into compact series row (${clCollapsedSummary}) without repeating hero stage`,
    agendaText.includes('站级赛程') && !agendaText.includes('邀请赛 · 不计/不扣积分') &&
      seriesHead.includes('冠军联赛（邀请赛版）') && seriesHead.includes('邀请') && seriesHead.includes(clPhaseText) &&
      seriesHead.includes(clCollapsedSummary) &&
      clVenueParts.every((part) => seriesHead.includes(part)) &&
      seriesHead.includes(`展开全部 ${clCount} 组`) &&
      (await series.locator('.series-stage-row').count()) === 0,
    seriesHead.slice(0, 180),
  )
  await page.locator('[data-testid="series-toggle-championship-league"]').click()
  await page.waitForTimeout(240)
  const seriesExpandedText = norm(await series.innerText())
  const clSecondPhaseText = clSecond ? phaseLabelOf(itemPhaseOf(clSecond)) : ''
  check(
    `clicking the CL parent card expands all ${clCount} active-season groups (${clStageLabel(clFirst)} ${clPhaseText} … 冠军组) with venue shown only once`,
    (await series.locator('.series-stage-row').count()) === clCount &&
      seriesExpandedText.includes(clStageLabel(clFirst)) && seriesExpandedText.includes('冠军组') &&
      (!clVenueParts[0] || (seriesExpandedText.match(new RegExp(clVenueParts[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length === 1) &&
      (await series.locator(`[data-testid="agenda-${clFirst.id}"]`).getAttribute('data-status')) === clPhase &&
      (!clSecond || (
        (await series.locator(`[data-testid="agenda-${clSecond.id}"]`).getAttribute('data-status')) === itemPhaseOf(clSecond) &&
        (await series.locator(`[data-testid="agenda-${clSecond.id}"]`).innerText()).includes(clSecondPhaseText)
      )) &&
      (await series.locator(`[data-testid="agenda-${clLast.id}"]`).innerText()).includes('冠军组'),
    seriesExpandedText.slice(0, 220),
  )
  await page.locator('[data-testid="series-toggle-championship-league"]').click()
  await page.waitForTimeout(200)
  check('collapsing the CL parent card returns to collapsed compact summary (0 expanded rows)', (await series.locator('.series-stage-row').count()) === 0)

  const mastersRow = norm(await page.locator('[data-testid="agenda-2560"]').innerText())
  const germanRow = norm(await page.locator('[data-testid="agenda-2763"]').innerText())
  check(
    'single agenda rows use left date column only (no repeated full dates), micro badges & precise status (未开赛), venue once, legend folded',
    agendaText.includes('图例') && !agendaText.includes('微标：') &&
      mastersRow.includes('1/10') && mastersRow.includes('大师赛') && mastersRow.includes('三大赛') && mastersRow.includes('未开赛') &&
      mastersRow.includes('Alexandra Palace · London') && !mastersRow.includes('2027年1月10日') &&
      (await page.locator('[data-testid="agenda-2560"]').getAttribute('data-status')) === 'upcoming' &&
      germanRow.includes('1/25') && germanRow.includes('德国大师赛') && germanRow.includes('排名') && germanRow.includes('未开赛') &&
      germanRow.includes('Tempodrom · Berlin') && !germanRow.includes('2027年1月25日') &&
      (agendaText.match(/Tempodrom/g) || []).length === 1 &&
      !agendaText.includes('下一站'),
    `${mastersRow} | ${germanRow}`,
  )
  check(
    `CL phase is data-driven: event_phase=${clPhase} shown as ${clPhaseText} (no stale 今日开赛 before/after start)`,
    seriesHead.includes(clPhaseText) &&
      (clPhase !== 'in_progress' || seriesHead.includes('进行中')) &&
      norm(await page.locator('[data-testid="schedule-focus"]').innerText()).includes(focusPhaseText),
  )

  // quick button 看榜单 → rankings view + #rankings anchor
  await page.locator('[data-testid="schedule-go-rankings"]').click()
  await page.waitForSelector('[data-testid="rankings-list"] .rank-row')
  await page.waitForTimeout(240)
  check(
    'focus strip 看榜单 jumps to 榜单 (#rankings) and marks nav-rankings active',
    (await page.evaluate(() => location.hash)) === '#rankings' &&
      (await page.locator('[data-testid="nav-rankings"]').getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="rankings-view"]').isVisible()),
  )
  const headText = norm(await page.locator('header').innerText())
  check(
    'topbar right side is lightweight: status pill + search icon + 推演 + theme toggle',
    headText.includes('斯诺克秩序册') &&
      (await page.locator('[data-testid="status-pill"]').isVisible()) &&
      (await page.locator('[data-testid="status-pill"]').innerText()).trim() === (meta.reconciliation.ok ? '已校' : '待核') &&
      (await page.locator('[data-testid="status-pill"]').getAttribute('data-state')) === (meta.reconciliation.ok ? 'ok' : 'warn') &&
      (await page.locator('[data-testid="search-toggle"]').isVisible()) &&
      (await page.locator('[data-testid="open-whatif"]').isVisible()) &&
      (await page.locator('header button[aria-label="切换深浅色主题"]').isVisible()) &&
      !headText.includes('对账'),
    headText.slice(0, 120),
  )
  const searchClosed = await readSearchPanel(page)
  check(
    'search is collapsed by default: magnifier only, no permanent row',
    searchClosed.open === 'false' && searchClosed.h <= 1 && searchClosed.tab === -1 && searchClosed.expanded === 'false',
    JSON.stringify(searchClosed),
  )

  // ---- rankings first screen: compact 2-line rows
  check(
    `rankings defaults to Top 16 filter in automatic ${autoMode} mode (${top16n} rows)`,
    (await rows.count()) === top16n &&
      (await page.locator('[data-testid="filter-top16"]').getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="rankings-list"]').getAttribute('data-mode')) === autoMode,
    `rows=${await rows.count()} mode=${await page.locator('[data-testid="rankings-list"]').getAttribute('data-mode')}`,
  )
  const p0 = topOf(autoMode)
  const firstRow = norm(await rows.first().innerText())
  const firstTitle = (await page.locator(`[data-testid="rank-row-${p0.id}"]`).getAttribute('title')) || ''
  const p0Def = defShown(p0, autoMode)
  const p0Transition = autoMode === 'official' && ((p0.activeDefending ?? 0) > 0 || (p0.activeLocked ?? 0) > 0)
  check(
    `top row: ${pname(p0)} · ${gbp(baseTotal(p0, autoMode))} · 待扣/底盘 subline (${autoMode})`,
    firstRow.includes(pname(p0)) && firstRow.includes(p0.nameEn) && firstRow.includes(gbp(baseTotal(p0, autoMode))) &&
      firstRow.includes('底盘 ' + gbp(p0.floorTotal)) &&
      (p0Def > 0 ? firstRow.includes('待扣 ' + compact(p0Def)) : true) &&
      firstTitle.includes('未来待扣 ' + gbp(p0Def)) && firstTitle.includes('赛季末底盘 ' + gbp(p0.floorTotal)) &&
      (p0Transition ? firstTitle.includes('开打后→ ' + gbp(p0.liveTotal)) : true),
    `${firstRow.slice(0, 140)} | ${firstTitle.slice(0, 120)}`,
  )
  const stageJargon = await page.evaluate(() => {
    const t = document.querySelector('main')?.innerText || ''
    return { template: /template=\d+/.test(t), t31: /\bT31\b|\bT35\b/.test(t), reconcile: t.includes('对账') }
  })
  check('engineering banners (T31/T35 / template / 对账) are folded out of the main rankings UI', !stageJargon.template && !stageJargon.t31 && !stageJargon.reconcile, JSON.stringify(stageJargon))

  // next-stop micro strip
  const strip = norm(await page.locator('[data-testid="next-stop-strip"]').innerText())
  check(
    `next stop is compressed into a single-line micro strip: ${ceDoc.inProgress ? '进行中' : '下一站'} · ${ceDoc.nameZh}`,
    strip.includes(ceDoc.inProgress ? '进行中' : '下一站') && strip.includes(ceDoc.nameZh) && strip.includes(ceDoc.datesLabel) &&
      (await page.locator('[data-testid="next-strip-simulate"]').isVisible()),
    strip.slice(0, 120),
  )

  // filters (Top 16 / 中国 / 全部)
  const nPlayers = rankings.players.length
  const chinaN = rankings.players.filter((p) => p.country === 'China').length
  await page.locator('[data-testid="filter-all"]').click()
  await page.waitForTimeout(180)
  check(`filter 全部 lists all ${nPlayers} players`, (await rows.count()) === nPlayers, `count=${await rows.count()}`)
  await page.locator('[data-testid="filter-china"]').click()
  await page.waitForTimeout(180)
  check(`filter 中国 lists ${chinaN} Chinese players`, (await rows.count()) === chinaN, `count=${await rows.count()}`)
  await page.locator('[data-testid="filter-top16"]').click()
  await page.waitForTimeout(180)
  check(`filter Top 16 restores ${top16n} rows`, (await rows.count()) === top16n, `count=${await rows.count()}`)

  // ---- search: icon expands smoothly, covers all 128, font-size, Escape / clear
  await page.locator('[data-testid="search-toggle"]').click()
  await page.waitForTimeout(330)
  const searchOpenInfo = await readSearchPanel(page)
  check(
    'clicking the magnifier smoothly expands the search panel and auto-focuses the input',
    searchOpenInfo.open === 'true' && searchOpenInfo.h > 30 && searchOpenInfo.activeId === 'player-search' && searchOpenInfo.expanded === 'true' && searchOpenInfo.tab === 0,
    JSON.stringify(searchOpenInfo),
  )
  const searchInput = page.locator('#player-search')
  await searchInput.fill('wyz')
  await page.waitForTimeout(220)
  const wyzText = norm(await page.locator('[data-testid="rankings-view"]').innerText())
  check(
    'search "wyz" (pinyin initials) finds 吴宜泽 and shows a result count line',
    (await rows.count()) === 1 && (await rows.first().innerText()).includes('吴宜泽') && wyzText.includes('搜索「wyz」：1 人'),
    wyzText.slice(0, 160),
  )
  const low = [...rankings.players].sort((a, b) => baseRank(b, autoMode) - baseRank(a, autoMode))[0]
  await searchInput.fill(low.nameEn)
  await page.waitForTimeout(240)
  check(
    `search covers all ${nPlayers} players (finds #${baseRank(low, autoMode)} ${low.nameEn} outside Top 16)`,
    (await rows.count()) >= 1 && (await rows.first().innerText()).includes(low.nameEn),
    `${low.nameEn} → rows=${await rows.count()} ${(await rows.first().innerText()).slice(0, 80)}`,
  )
  await searchInput.fill('特鲁姆普')
  await page.waitForTimeout(220)
  check('search 中文 "特鲁姆普" finds Judd Trump', (await rows.count()) === 1 && (await rows.first().innerText()).includes('Judd Trump'))
  await searchInput.press('Escape')
  await page.waitForTimeout(480)
  const afterEsc = await readSearchPanel(page)
  check(
    'Escape collapses search, clears the query and restores the filtered list',
    afterEsc.open === 'false' && afterEsc.h <= 1 && afterEsc.value === '' && (await rows.count()) === top16n,
    JSON.stringify({ open: afterEsc.open, h: afterEsc.h, value: afterEsc.value, rows: await rows.count() }),
  )
  await page.locator('[data-testid="search-toggle"]').click()
  await page.waitForTimeout(300)
  await searchInput.fill('trump')
  await page.waitForTimeout(220)
  check('search "trump" (English) finds Judd Trump', (await rows.first().innerText()).includes('Judd Trump'))
  await page.locator('button[aria-label="清空搜索"]').click()
  await page.waitForTimeout(200)
  check('clear button empties the query and restores Top 16 rows', (await rows.count()) === top16n && (await searchInput.inputValue()) === '')
  await page.locator('button[aria-label="收起搜索"]').click()
  await page.waitForTimeout(480)
  const collapsedAgain = await readSearchPanel(page)
  check('收起 collapses the search panel back into the icon', collapsedAgain.open === 'false' && collapsedAgain.h <= 1, JSON.stringify(collapsedAgain))

  // ---- mode capsule 正式 | 预览 (+ follow auto)
  check(
    `automatic mode follows the current window: ${autoMode === 'official' ? '正式' : '预览'}`,
    (await page.locator(`[data-testid="${modeTestId(autoMode)}"]`).getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="mode-follow"]').count()) === 0 &&
      norm(await page.locator('[data-testid="mode-capsule"]').innerText()).includes('正式') &&
      norm(await page.locator('[data-testid="mode-capsule"]').innerText()).includes('预览'),
  )
  await page.locator(`[data-testid="${modeTestId(otherMode)}"]`).click()
  await page.waitForTimeout(240)
  const pOther = topOf(otherMode)
  const otherRow = norm(await rows.first().innerText())
  check(
    `switching to ${otherMode === 'official' ? '正式' : '预览'} re-sorts and re-totals rows (${pname(pOther)} ${gbp(baseTotal(pOther, otherMode))})`,
    otherRow.includes(pname(pOther)) && otherRow.includes(gbp(baseTotal(pOther, otherMode))) &&
      (await page.locator(`[data-testid="${modeTestId(otherMode)}"]`).getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="mode-follow"]').count()) === 1,
    otherRow.slice(0, 120),
  )
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('[data-testid="rankings-list"] .rank-row')
  check(
    'manual capsule choice persists across reload (localStorage)',
    (await page.locator(`[data-testid="${modeTestId(otherMode)}"]`).getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="mode-follow"]').count()) === 1,
  )
  await page.locator('[data-testid="mode-follow"]').click()
  await page.waitForTimeout(240)
  check(
    `跟随自动 restores the automatic ${autoMode} mode`,
    (await page.locator(`[data-testid="${modeTestId(autoMode)}"]`).getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="mode-follow"]').count()) === 0,
  )

  // ---- player drawer
  await page.locator(`[data-testid="rank-row-${p0.id}"]`).click()
  await page.waitForSelector('[data-testid="player-drawer"]')
  await page.waitForTimeout(300)
  const drawer = page.locator('[data-testid="player-drawer"]')
  const drawerText = norm(await drawer.innerText())
  check(
    'player drawer opens with official→preview bridge, stats, honours, deduction list and timeline',
    drawerText.includes('官方 → 预览') && drawerText.includes('快速推演该球员') && drawerText.includes('三大赛荣誉') &&
      drawerText.includes('未来逐站待扣清单') && drawerText.includes('扣分时间轴') && drawerText.includes('赛季末底盘') &&
      (await page.locator('[data-testid="drawer-window-bridge"]').isVisible()) &&
      (await page.locator('[data-testid="drawer-simulate"]').isVisible()) &&
      (await page.locator('[data-testid="drawer-honours"]').isVisible()),
    drawerText.slice(0, 140),
  )
  const officialTotal0 = p0.officialTotal ?? p0.liveTotal
  const bridge = norm(await page.locator('[data-testid="drawer-window-bridge"]').innerText())
  check(
    `drawer bridge shows 官方 → 预览 diff (${pname(p0)} ${gbp(officialTotal0)} → ${gbp(p0.liveTotal)} ${sgbp(p0.liveTotal - officialTotal0)})`,
    bridge.includes(gbp(officialTotal0)) && bridge.includes(gbp(p0.liveTotal)) && bridge.includes(sgbp(p0.liveTotal - officialTotal0)) &&
      (ceDoc ? bridge.includes(ceDoc.nameZh) && bridge.includes('扣 ' + gbp(p0.activeDefending ?? 0)) && bridge.includes('计 ' + gbp(p0.activeLocked ?? 0)) : true),
    bridge.slice(0, 160),
  )
  const p0Honour = invDoc.tripleCrown.players.find((x) => x.pid === p0.id)
  const honoursText = norm(await page.locator('[data-testid="drawer-honours"]').innerText())
  const expectedHonourLine = p0Honour
    ? p0Honour.status === 'grand_slam'
      ? '大满贯达成'
      : p0Honour.status === 'one_away'
        ? '差 1 冠听牌：缺'
        : `三大赛共 ${p0Honour.total} 冠`
    : '三大赛'
  check(
    'drawer honours block shows 3 Grand Slam dot badges (英锦 / 大师 / 世锦)',
    (await page.locator('[data-testid="drawer-honours"] .gs-dot-wrap').count()) === (p0Honour ? 3 : 0) &&
      honoursText.includes('英锦') && honoursText.includes('大师') && honoursText.includes('世锦') && honoursText.includes(expectedHonourLine),
    honoursText.slice(0, 140),
  )
  await page.keyboard.press('Escape')
  await page.waitForTimeout(280)
  check('Escape closes the player drawer', (await page.locator('[data-testid="player-drawer"]').count()) === 0)

  // ---- What-If drawer (topbar → sliding drawer, badge, clear, next-strip entry)
  await page.locator('[data-testid="open-whatif"]').click()
  await page.waitForSelector('[data-testid="whatif-drawer"]')
  await page.waitForTimeout(320)
  const wfBase = norm(await page.locator('[data-testid="whatif-baseline"]').innerText())
  check(
    `What-If opens as a drawer from the topbar 推演 button with baseline 基准 · ${autoMode === 'official' ? '正式' : '预览'}`,
    wfBase.includes(`基准 · ${autoMode === 'official' ? '正式' : '预览'}`) && wfBase.includes(ceDoc?.nameZh || '') &&
      (await page.locator('[data-testid="whatif-drawer"]').getAttribute('aria-label')) === '情景推演',
    wfBase.slice(0, 140),
  )
  const firstOptLabel = norm(await page.locator('select[aria-label="选择赛事"] option').first().innerText())
  check(
    'what-if current event option explains the baseline (下一待扣 · … 当前正式未结算 under official)',
    autoMode !== 'official' || (firstOptLabel.includes('下一待扣') && firstOptLabel.includes(ceDoc.nameZh)),
    firstOptLabel,
  )
  const wfOpts = await page.locator('select[aria-label="选择赛事"] option').evaluateAll((els) => els.map((e) => e.value))
  check(
    'what-if event options include current + upcoming ranked events, never discontinued columns',
    wfOpts.includes('current') && simSlugs.every((s) => wfOpts.includes(s)) && discSlugs.every((s) => !wfOpts.includes(s)),
    JSON.stringify({ wfOpts, discSlugs }),
  )
  const csText = norm(await page.locator('[data-testid="constraint-status"]').innerText())
  check(
    'What-If top states live bracket constraints: 已按 128 人签表实时校验 · 8 轮 127 场 (no quota hint)',
    (await page.locator('[data-testid="constraint-status"]').getAttribute('data-mode')) === 'bracket' &&
      norm(await page.locator('[data-testid="constraint-mode-pill"]').innerText()).includes('已按 128 人签表实时校验') &&
      csText.includes(`${ceDoc.nameZh} · 8 轮 127 场`) &&
      (await page.locator('[data-testid="constraint-hint"]').count()) === 0,
    csText.slice(0, 160),
  )
  const champ = ceDoc.prizeTable.find((st) => st.key === 'champion').points
  const ding = rankings.players.find((p) => p.id === 224 && (p.activeLocked ?? 0) > 0) || rankings.players.find((p) => (p.activeLocked ?? 0) > 0)
  if (ding && champ > 0) {
    const dingName = pname(ding)
    let expLive, expFloor, liveDelta, floorDelta
    if (autoMode === 'official') {
      expLive = (ding.officialTotal ?? ding.liveTotal) + champ - (ding.activeDefending ?? 0)
      expFloor = ding.floorTotal + champ - (ding.activeLocked ?? 0)
      liveDelta = expLive - (ding.officialTotal ?? ding.liveTotal)
      floorDelta = expFloor - ding.floorTotal
    } else {
      const counted = ding.currentEvent.points ?? 0
      expLive = ding.liveTotal + champ - counted
      expFloor = ding.floorTotal + champ - counted
      liveDelta = champ - counted
      floorDelta = champ - counted
    }
    await pickPlayer(page, dingName)
    await page.selectOption('select[aria-label="选择赛事"]', 'current')
    await page.waitForTimeout(170)
    await page.locator('[data-testid="stage-option-champion"]').click()
    await page.waitForTimeout(140)
    check(
      'stage picker marks the selected option pressed and feasible for a lone champion assumption',
      (await page.locator('[data-testid="stage-option-champion"]').getAttribute('aria-pressed')) === 'true' &&
        (await page.locator('[data-testid="stage-option-champion"]').getAttribute('data-feasible')) === 'true',
    )
    await page.getByRole('button', { name: '添加假设' }).click()
    await page.waitForTimeout(430)
    const impactRow = norm(await page.locator('[data-testid="whatif-impact-table"] tbody tr', { hasText: dingName }).first().innerText())
    check(
      `what-if ${dingName} wins ${ceDoc.nameZh}: live ${gbp(expLive)} & floor ${gbp(expFloor)} (${sgbp(liveDelta)} / ${sgbp(floorDelta)})`,
      impactRow.includes(gbp(expLive)) && impactRow.includes(gbp(expFloor)) && impactRow.includes(sgbp(liveDelta)) && impactRow.includes(sgbp(floorDelta)),
      impactRow,
    )
    const countPill = norm(await page.locator('[data-testid="whatif-drawer-count"]').innerText())
    check(
      'adding an assumption shows drawer count pill and topbar 推演 badge',
      countPill.includes('1 条假设') && (await page.locator('[data-testid="whatif-count"]').count()) === 1 && norm(await page.locator('[data-testid="whatif-count"]').innerText()) === '1',
      countPill,
    )
    await page.getByRole('button', { name: '关闭推演' }).click()
    await page.waitForTimeout(300)
    check(
      'closing the What-If drawer keeps assumptions as a topbar badge (count 1)',
      (await page.locator('[data-testid="whatif-drawer"]').count()) === 0 && norm(await page.locator('[data-testid="whatif-count"]').innerText()) === '1',
    )
    await page.locator('[data-testid="next-strip-simulate"]').click()
    await page.waitForSelector('[data-testid="whatif-drawer"]')
    await page.waitForTimeout(300)
    check(
      'next-stop strip 推演 reopens the drawer with the existing assumption',
      (await page.locator('[data-testid="whatif-drawer-count"]').count()) === 1 && (await page.locator('[data-testid="whatif-impact-table"] tbody tr', { hasText: dingName }).count()) >= 1,
    )
    await page.getByRole('button', { name: '清空全部假设' }).click()
    await page.waitForTimeout(300)
    check(
      '清空全部假设 clears the impact table, drawer pill and topbar badge in one click',
      (await page.locator('[data-testid="whatif-count"]').count()) === 0 && (await page.locator('[data-testid="whatif-drawer-count"]').count()) === 0 && (await page.locator('[data-testid="whatif-impact-table"]').count()) === 0,
    )
  }
  // ---- bracket feasibility checks (real German Masters 2027 draw)
  if ((await page.getByRole('button', { name: '清空全部假设' }).count()) > 0) {
    await page.getByRole('button', { name: '清空全部假设' }).click()
    await page.waitForTimeout(260)
  }
  const trump = rankings.players.find((p) => p.id === 12)
  const selby = rankings.players.find((p) => p.id === 17)
  const zhao = rankings.players.find((p) => p.id === 946)
  if (trump && selby && zhao) {
    const tShort = shortName(trump)
    const sShort = shortName(selby)
    const halfReason = `与${tShort}同在上半区，最多 1 人进决赛`
    await pickPlayer(page, pname(trump))
    await page.selectOption('select[aria-label="选择赛事"]', 'current')
    await page.waitForTimeout(150)
    await page.locator('[data-testid="stage-option-champion"]').click()
    await page.waitForTimeout(120)
    await page.getByRole('button', { name: '添加假设' }).click()
    await page.waitForTimeout(420)
    check(
      `bracket constraints: ${pname(trump)} 夺冠 alone is feasible`,
      (await page.locator('[data-testid="conflict-banner"]').count()) === 0 &&
        (await page.locator('[data-testid="whatif-result-section"]').getAttribute('data-feasible')) === 'true',
    )

    await pickPlayer(page, pname(selby))
    await page.selectOption('select[aria-label="选择赛事"]', 'current')
    await page.waitForTimeout(150)
    await page.locator('[data-testid="stage-option-champion"]').click()
    await page.waitForTimeout(220)
    const selbyChampOpt = await page.locator('[data-testid="stage-option-champion"]').evaluate((el) => ({
      feasible: el.dataset.feasible, reason: el.dataset.reason, dimmed: el.dataset.dimmed,
    }))
    const stageReasonText = norm(await page.locator('[data-testid="stage-conflict-reason"]').innerText())
    check(
      `conflict stage options are dimmed with 1-line reason: ${halfReason}`,
      selbyChampOpt.feasible === 'false' && selbyChampOpt.dimmed === 'true' && selbyChampOpt.reason === halfReason &&
        stageReasonText === halfReason &&
        (await page.locator('[data-testid="stage-conflict-reason"]').getAttribute('data-conflict')) === 'true' &&
        (await page.locator('[data-testid="stage-option-runnerUp"]').getAttribute('data-feasible')) === 'false' &&
        (await page.locator('[data-testid="stage-option-sf"]').getAttribute('data-feasible')) === 'true',
      JSON.stringify({ selbyChampOpt, stageReasonText }),
    )
    await page.locator('[data-testid="stage-option-runnerUp"]').click()
    await page.waitForTimeout(140)
    await page.getByRole('button', { name: '添加假设' }).click()
    await page.waitForTimeout(450)
    const bannerText = norm(await page.locator('[data-testid="conflict-banner"]').innerText())
    check(
      'adding conflicting 一冠一亚 marks 当前组合不可行 with conflict reason, highlighted chips/rows and one-click fixes',
      bannerText.includes('当前组合不可行') && bannerText.includes('1 项冲突') &&
        bannerText.includes(`与${sShort}同在上半区，最多 1 人进决赛`) &&
        (await page.locator('[data-testid="constraint-infeasible"]').isVisible()) &&
        (await page.locator('[data-testid="result-infeasible"]').isVisible()) &&
        (await page.locator('[data-testid="whatif-result-section"]').getAttribute('data-feasible')) === 'false' &&
        (await page.locator('[data-testid="assumption-chip"][data-conflict="true"]').count()) === 2 &&
        (await page.locator(`[data-testid="impact-row-${trump.id}"]`).getAttribute('data-conflict')) === 'true' &&
        (await page.locator(`[data-testid="impact-row-${selby.id}"]`).getAttribute('data-conflict')) === 'true' &&
        (await page.locator(`[data-testid="fix-lower-${selby.id}"]`).count()) === 1 &&
        (await page.locator(`[data-testid="fix-clear-${selby.id}"]`).count()) === 1,
      bannerText.slice(0, 220),
    )
    check(
      'fix suggestions read 调至最高可行：4 强 and 清除冲突项',
      norm(await page.locator(`[data-testid="fix-lower-${selby.id}"]`).innerText()).includes('调至最高可行：4 强') &&
        norm(await page.locator(`[data-testid="fix-clear-${selby.id}"]`).innerText()).includes('清除冲突项'),
    )
    await page.locator(`[data-testid="fix-lower-${selby.id}"]`).click()
    await page.waitForTimeout(450)
    check(
      'one-click 调至最高可行：4 强 resolves the conflict and restores a feasible result',
      (await page.locator('[data-testid="conflict-banner"]').count()) === 0 &&
        (await page.locator('[data-testid="constraint-infeasible"]').count()) === 0 &&
        (await page.locator('[data-testid="whatif-result-section"]').getAttribute('data-feasible')) === 'true' &&
        norm(await page.locator('[data-testid="assumption-chip"]', { hasText: pname(selby) }).innerText()).includes('四强') &&
        (await page.locator(`[data-testid="impact-row-${selby.id}"]`).getAttribute('data-conflict')) === null,
      norm(await page.locator('[data-testid="assumption-chip"]', { hasText: pname(selby) }).innerText()),
    )

    // recreate the conflict and resolve it with 清除冲突项
    await pickPlayer(page, pname(selby))
    await page.selectOption('select[aria-label="选择赛事"]', 'current')
    await page.waitForTimeout(150)
    await page.locator('[data-testid="stage-option-runnerUp"]').click()
    await page.waitForTimeout(120)
    await page.getByRole('button', { name: '添加假设' }).click()
    await page.waitForTimeout(420)
    check('re-adding the conflicting runner-up flags 当前组合不可行 again', (await page.locator('[data-testid="conflict-banner"]').count()) === 1)
    await page.locator(`[data-testid="fix-clear-${selby.id}"]`).click()
    await page.waitForTimeout(420)
    check(
      'one-click 清除冲突项 removes the conflicting assumption and restores feasibility (1 assumption left)',
      (await page.locator('[data-testid="conflict-banner"]').count()) === 0 &&
        (await page.locator('[data-testid="whatif-result-section"]').getAttribute('data-feasible')) === 'true' &&
        (await page.locator('[data-testid="assumption-chip"]').count()) === 1 &&
        norm(await page.locator('[data-testid="whatif-drawer-count"]').innerText()).includes('1 条假设'),
    )

    // different halves: champion + runner-up is feasible
    await pickPlayer(page, pname(zhao))
    await page.selectOption('select[aria-label="选择赛事"]', 'current')
    await page.waitForTimeout(150)
    const zhaoRunnerFeasible = await page.locator('[data-testid="stage-option-runnerUp"]').getAttribute('data-feasible')
    await page.locator('[data-testid="stage-option-runnerUp"]').click()
    await page.waitForTimeout(120)
    await page.getByRole('button', { name: '添加假设' }).click()
    await page.waitForTimeout(420)
    check(
      `feasible combination: ${pname(trump)} 夺冠 + ${pname(zhao)} 亚军 (different halves) — no conflict banner`,
      zhaoRunnerFeasible === 'true' &&
        (await page.locator('[data-testid="conflict-banner"]').count()) === 0 &&
        (await page.locator('[data-testid="whatif-result-section"]').getAttribute('data-feasible')) === 'true' &&
        (await page.locator('[data-testid="assumption-chip"]').count()) === 2 &&
        (await page.locator('[data-testid="assumption-chip"][data-conflict="true"]').count()) === 0,
      `runnerUp feasible=${zhaoRunnerFeasible}`,
    )

    // eliminated player (walkover) cannot be assumed higher than the locked exit stage
    const maguire = rankings.players.find((p) => p.id === 2)
    if (maguire) {
      await pickPlayer(page, pname(maguire))
      await page.selectOption('select[aria-label="选择赛事"]', 'current')
      await page.waitForTimeout(150)
      const magChamp = await page.locator('[data-testid="stage-option-champion"]').evaluate((el) => ({ feasible: el.dataset.feasible, reason: el.dataset.reason }))
      await page.locator('[data-testid="stage-option-champion"]').click()
      await page.waitForTimeout(160)
      check(
        'eliminated player (Maguire w/o) cannot be assumed champion — reason cites 已实际止步 64 强',
        magChamp.feasible === 'false' && (magChamp.reason || '').includes('已实际止步 64 强') &&
          norm(await page.locator('[data-testid="stage-conflict-reason"]').innerText()).includes('已实际止步 64 强'),
        JSON.stringify(magChamp),
      )
    }
    // future event without a draw falls back to quota-only
    if (simSlugs.length > 0) {
      await page.selectOption('select[aria-label="选择赛事"]', simSlugs[0])
      await page.waitForTimeout(280)
      const qText = norm(await page.locator('[data-testid="constraint-status"]').innerText())
      check(
        'future event without draw falls back to quota-only + hint 签表未出，仅校验名额上限',
        (await page.locator('[data-testid="constraint-status"]').getAttribute('data-mode')) === 'quota' &&
          qText.includes('仅校验名额上限') &&
          norm(await page.locator('[data-testid="constraint-hint"]').innerText()).includes('签表未出，仅校验名额上限'),
        qText.slice(0, 140),
      )
      await page.selectOption('select[aria-label="选择赛事"]', 'current')
      await page.waitForTimeout(220)
    }
    if ((await page.getByRole('button', { name: '清空全部假设' }).count()) > 0) {
      await page.getByRole('button', { name: '清空全部假设' }).click()
      await page.waitForTimeout(260)
    }
  }
  await page.getByRole('button', { name: '关闭推演' }).click()
  await page.waitForTimeout(300)
  // seeded from player drawer
  await page.locator(`[data-testid="rank-row-${p0.id}"]`).click()
  await page.waitForSelector('[data-testid="player-drawer"]')
  await page.waitForTimeout(300)
  await page.locator('[data-testid="drawer-simulate"]').click()
  await page.waitForSelector('[data-testid="whatif-drawer"]')
  await page.waitForTimeout(320)
  const seedText = norm(await page.locator('[data-testid="whatif-drawer"]').innerText())
  check(
    'player drawer 快速推演该球员 opens What-If pre-seeded with that player',
    (await page.locator('[data-testid="player-drawer"]').count()) === 0 && seedText.includes(pname(p0)) &&
      (await page.locator('[data-testid="whatif-player-input"]').count()) === 0 &&
      (await page.locator('[data-testid="whatif-drawer"] button[aria-label="更换球员"]').count()) === 1,
    seedText.slice(0, 120),
  )
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  check('Escape closes the What-If drawer', (await page.locator('[data-testid="whatif-drawer"]').count()) === 0)

  // ---- 单赛季 view (inside 榜单)
  await page.locator('[data-testid="sub-oneyear"]').click()
  await page.waitForSelector('[data-testid="oneyear-view"]')
  await page.waitForTimeout(220)
  const oneYearRows = page.locator('[data-testid="oneyear-list"] ol li button')
  const cutText = norm(await page.locator('[data-testid="oneyear-cutlines"]').innerText())
  const gapKeys = ['tc', 'pc', 'wgp'].filter((k) => oneYear.cutLines[k]?.gap != null)
  check(
    '单赛季 switch shows the cut-line summary (前 12 / 16 / 32, edge gaps) and hides the next-stop strip',
    cutText.includes('前 12') && cutText.includes('巡回锦标赛') && cutText.includes('前 16') && cutText.includes('球员锦标赛') &&
      cutText.includes('前 32') && cutText.includes('世界大奖赛') && cutText.includes('边缘差额') &&
      gapKeys.every((k) => cutText.includes(gbp(oneYear.cutLines[k].gap))) &&
      (await page.locator('[data-testid="next-stop-strip"]').count()) === 0,
    cutText.slice(0, 180),
  )
  const oyTop16 = oneYear.players.filter((p) => p.rank <= 16).length
  check(`one-year list under Top 16 filter shows ${oyTop16} rows`, (await oneYearRows.count()) === oyTop16, `rows=${await oneYearRows.count()}`)
  await page.locator('[data-testid="filter-all"]').click()
  await page.waitForTimeout(240)
  const oyAllText = norm(await page.locator('[data-testid="oneyear-list"]').innerText())
  check(
    `one-year 全部 lists all ${oneYear.players.length} players with three qualification cut lines`,
    (await oneYearRows.count()) === oneYear.players.length &&
      oyAllText.includes('巡回锦标赛资格线（前 12）') && oyAllText.includes('球员锦标赛资格线（前 16）') &&
      oyAllText.includes('世界大奖赛资格线（前 32）') && oyAllText.includes(gbp(oneYear.cutLines.wgp.gap)),
    oyAllText.slice(0, 180),
  )
  await page.locator('[data-testid="filter-top16"]').click()
  await page.locator('[data-testid="sub-world"]').click()
  await page.waitForTimeout(240)
  check(
    'switching back to 世界 restores the world list, mode capsule filter and next-stop strip',
    (await rows.count()) === top16n && (await page.locator('[data-testid="next-stop-strip"]').count()) === 1,
  )

  // ---- 待扣 matrix (top-level tab)
  await page.locator('[data-testid="nav-matrix"]').click()
  await page.waitForSelector('[data-testid="matrix-view"]')
  await page.waitForTimeout(320)
  check(
    'topbar 待扣 tab routes to #matrix, marks nav active and keeps the window mode',
    (await page.evaluate(() => location.hash)) === '#matrix' &&
      (await page.locator('[data-testid="nav-matrix"]').getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="matrix-scope-current"]').getAttribute('data-active')) === 'true',
  )
  const chipTexts = (await page.locator('[data-testid="node-bar"] .node-chip').allInnerTexts()).map((s) => s.trim())
  check(
    `matrix node bar is a single chip row 当前 → … → 赛季末 (${nodeCount} nodes)`,
    chipTexts.length === nodeCount && chipTexts[0] === '当前' && chipTexts[chipTexts.length - 1] === '赛季末' &&
      (await page.locator('[data-testid="node-chip-0"]').getAttribute('data-active')) === 'true',
    chipTexts.join(' | '),
  )
  const matInfo = await page.evaluate(() => {
    const table = document.querySelector('[data-testid="matrix-table"]')
    const ths = [...table.querySelectorAll('thead th[data-col]')]
    return {
      cols: ths.map((th) => th.dataset.col),
      texts: ths.map((th) => th.innerText),
      active: ths.map((th) => th.dataset.activeOfficial || null),
      summary: document.querySelector('[data-testid="node-summary"]')?.innerText || '',
    }
  })
  check(
    `current-season matrix lists ${baseColCount} pending columns`,
    matInfo.cols.length === baseColCount && rankings.events.every((e) => matInfo.cols.includes(e.slug)),
    JSON.stringify(matInfo.cols),
  )
  if (autoMode === 'official') {
    const ed = ceDoc.deductedFrom
    const expectDeduct = `扣 ${ed ? `${ed.editionYear} ${ceDoc.shortZh}` : '—'}`
    check(
      `当前正式 first column re-includes ${ceDoc.nameZh} labelled 下一待扣 with 已含 N guarantee badge`,
      matInfo.cols[0] === ceDoc.slug && matInfo.active[0] === 'true' && norm(matInfo.texts[0]).includes('下一待扣') &&
        norm(matInfo.texts[0]).includes(expectDeduct) &&
        (rankings.players.some((p) => (p.activeLocked ?? 0) > 0) ? /已含 \d+/.test(norm(matInfo.texts[0])) : true),
      norm(matInfo.texts[0]).slice(0, 160),
    )
    check(
      'matrix header summary reports rank changes vs current official baseline',
      norm(matInfo.summary).includes('较当前正式：') && norm(matInfo.summary).includes('人位次变化'),
      matInfo.summary,
    )
  }
  const wuT = rankings.players.find((p) => p.id === 2469) || topOf('temporary')
  if (autoMode === 'official') {
    await page.locator('[data-testid="node-chip-1"]').click()
    await page.waitForTimeout(280)
    const node1Row = norm(await page.locator('[data-testid="matrix-table"] tbody tr', { hasText: pname(wuT) }).first().innerText())
    check(
      `当前正式 node 1 (德国后) converges to preview totals (${pname(wuT)} ${gbp(wuT.liveTotal)})`,
      node1Row.includes(gbp(wuT.liveTotal)),
      node1Row.slice(0, 160),
    )
    await page.locator('[data-testid="node-chip-0"]').click()
    await page.waitForTimeout(220)
  }
  const endIdx = nodeCount - 1
  await page.locator(`[data-testid="node-chip-${endIdx}"]`).click()
  await page.waitForTimeout(280)
  const endSummary = norm(await page.locator('[data-testid="node-summary"]').innerText())
  check(
    'matrix node 赛季末 shows ✓ 赛季末底盘一致 (template=42 parity at £0)',
    endSummary.includes('赛季末底盘一致') && (await page.locator(`[data-testid="node-chip-${endIdx}"]`).getAttribute('data-active')) === 'true',
    endSummary,
  )
  const endRow = norm(await page.locator('[data-testid="matrix-table"] tbody tr', { hasText: pname(wuT) }).first().innerText())
  check(`matrix 赛季末 row total equals floorTotal (${pname(wuT)} ${gbp(wuT.floorTotal)})`, endRow.includes(gbp(wuT.floorTotal)), endRow.slice(0, 160))
  await page.locator('[data-testid="node-chip-0"]').click()
  await page.waitForTimeout(220)

  // legend folded by default
  const legendInfo = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="matrix-view"] details')
    return d ? { open: d.open, summary: d.querySelector('summary')?.innerText || '' } : null
  })
  check(
    'matrix legend & rules are folded into a closed <details> by default',
    !!legendInfo && legendInfo.open === false && norm(legendInfo.summary).includes('图例与说明') && norm(legendInfo.summary).includes('0*'),
    JSON.stringify(legendInfo),
  )
  await page.locator('[data-testid="matrix-view"] details summary').first().click()
  await page.waitForTimeout(160)
  const legendText = norm(await page.locator('[data-testid="matrix-view"] details').first().innerText())
  check(
    'legend explains · / 0* / – / † / 停办 / 更名 / 待定 / locked guarantees',
    legendText.includes('无待扣') && legendText.includes('种子/高排位首轮出局只拿奖金不计积分') && legendText.includes('只扣不补') &&
      legendText.includes('更名续办') && legendText.includes('待确认到期') && legendText.includes('遗留特例') && legendText.includes('已提前锁定') && legendText.includes('积分重置'),
    legendText.slice(0, 160),
  )

  // matrix 正式 / 预览 capsule + 跟随自动
  await page.locator(`[data-testid="matrix-mode-${otherMode === 'official' ? 'official' : 'preview'}"]`).click()
  await page.waitForTimeout(320)
  const otherCols = rankings.events.length + (otherMode === 'official' ? 1 : 0)
  check(
    `matrix 正式/预览 capsule switches the column set (${otherMode === 'official' ? '正式' : '预览'}: ${otherCols} cols) and reveals 跟随自动`,
    (await page.locator('[data-testid="matrix-table"] thead th[data-col]').count()) === otherCols &&
      (await page.locator('[data-testid="matrix-mode-follow"]').count()) === 1,
    `cols=${await page.locator('[data-testid="matrix-table"] thead th[data-col]').count()}`,
  )
  await page.locator('[data-testid="matrix-mode-follow"]').click()
  await page.waitForTimeout(320)
  check(
    `matrix 跟随自动 restores automatic ${autoMode} columns (${baseColCount})`,
    (await page.locator('[data-testid="matrix-table"] thead th[data-col]').count()) === baseColCount &&
      (await page.locator('[data-testid="matrix-mode-follow"]').count()) === 0 &&
      (await page.locator(`[data-testid="matrix-mode-${autoMode === 'official' ? 'official' : 'preview'}"]`).getAttribute('data-active')) === 'true',
  )

  // next-season matrix columns & micro badges
  await page.locator('[data-testid="matrix-scope-next"]').click()
  await page.waitForSelector('[data-testid="matrix-next-table"]')
  await page.waitForTimeout(280)
  const nsInfo = await page.evaluate(() => {
    const table = document.querySelector('[data-testid="matrix-next-table"]')
    const ths = [...table.querySelectorAll('thead th[data-col]')]
    const info = Object.fromEntries(
      ths.map((th) => [th.dataset.col, { text: th.innerText, title: th.title, badge: th.querySelector('.pill')?.innerText || '' }]),
    )
    return { cols: ths.map((th) => th.dataset.col), info, note: document.querySelector('[data-testid="matrix-view"]')?.innerText || '' }
  })
  check(
    `next-season matrix lists all ${rankings.nextSeason.events.length} historical columns`,
    nsInfo.cols.length === rankings.nextSeason.events.length && rankings.nextSeason.events.every((e) => nsInfo.cols.includes(e.slug)),
    JSON.stringify(nsInfo.cols),
  )
  const nsDisc = rankings.nextSeason.events.filter((e) => e.discontinued)
  const nsRen = rankings.nextSeason.events.filter((e) => e.renamed && !e.discontinued)
  const nsEst = rankings.nextSeason.events.filter((e) => e.estimated && !e.renamed && !e.discontinued)
  if (nsDisc.length > 0) {
    check(
      `next-season flags ${nsDisc.length} discontinued column(s) with red 停办 micro badge (纯扣无补 in title)`,
      nsDisc.every((e) => nsInfo.info[e.slug].badge.includes('停办') && nsInfo.info[e.slug].title.includes('停办 · 纯扣无补') && /~\d+\.\d+ 到期/.test(norm(nsInfo.info[e.slug].text))),
      JSON.stringify(nsDisc.map((e) => [e.slug, nsInfo.info[e.slug].badge, nsInfo.info[e.slug].title.slice(0, 40)])),
    )
  }
  if (nsRen.length > 0) {
    check(
      `next-season flags ${nsRen.length} renamed column(s) with blue 更名 micro badge (更名续办（…） in title)`,
      nsRen.every((e) => nsInfo.info[e.slug].badge.includes('更名') && nsInfo.info[e.slug].title.includes('更名续办（') && (!e.successor?.nameZh || nsInfo.info[e.slug].title.includes(e.successor.nameZh))),
      JSON.stringify(nsRen.map((e) => [e.slug, nsInfo.info[e.slug].badge, nsInfo.info[e.slug].title.slice(0, 46)])),
    )
  }
  if (nsEst.length > 0) {
    check(
      `next-season flags ${nsEst.length} tentative column(s) with gold 待定 micro badge`,
      nsEst.every((e) => nsInfo.info[e.slug].badge.includes('待定') && nsInfo.info[e.slug].title.includes('待确认到期')),
      JSON.stringify(nsEst.map((e) => [e.slug, nsInfo.info[e.slug].badge])),
    )
  }
  check(
    'next-season view explains that 停办 columns only deduct and 更名 columns follow the successor date',
    norm(nsInfo.note).includes('历史列参考') && norm(nsInfo.note).includes('停办列只扣不补') && norm(nsInfo.note).includes('更名列'),
  )
  await page.locator('[data-testid="matrix-scope-current"]').click()
  await page.waitForTimeout(200)

  // ---- 三大赛 (first-class top-level tab)
  await page.locator('[data-testid="nav-majors"]').click()
  await page.waitForSelector('[data-testid="majors-view"]')
  await page.waitForTimeout(320)
  check(
    'topbar 三大赛 tab routes to #majors as a first-class entry',
    (await page.evaluate(() => location.hash)) === '#majors' &&
      (await page.locator('[data-testid="nav-majors"]').getAttribute('data-active')) === 'true',
  )
  const ukEv = invDoc.tripleCrown.events.find((e) => e.key === 'uk')
  const mastersEv = invDoc.tripleCrown.events.find((e) => e.key === 'masters')
  const worldEv = invDoc.tripleCrown.events.find((e) => e.key === 'world')
  const qfRound = mastersEv.rounds.find((r) => r.name === 'Quarterfinals')
  const qfTbdN = qfRound ? qfRound.matches.filter((m) => m.tbd).length : 0
  const oneAway = invDoc.tripleCrown.players.filter((p) => p.status === 'one_away')
  const grand = invDoc.tripleCrown.players.filter((p) => p.status === 'grand_slam')
  const focus = norm(await page.locator('[data-testid="majors-focus"]').innerText())
  const worldChamp = worldEv.defendingChampion?.nameZh || worldEv.defendingChampion?.nameEn || ''
  check(
    'majors focus hero: 2027 大师赛 dates, £1,015,000 pool / £350,000 winner, suspense bullets, 不计排名积分',
    focus.includes('2027 大师赛') && focus.includes(mastersEv.datesLabel) && focus.includes('£1,015,000') && focus.includes('£350,000') &&
      focus.includes('不计排名积分') && focus.includes('16 强签表已就位') && focus.includes(`全部待定（${qfTbdN} 场待定）`) &&
      focus.includes('听牌悬念') && oneAway.every((p) => focus.includes(p.nameZh || p.nameEn)) &&
      focus.includes('英锦赛已落幕') && focus.includes(ukEv.winner.nameZh) && focus.includes(ukEv.score) && focus.includes(ukEv.runnerUp.nameZh) &&
      (!worldChamp || focus.includes('世界冠军') && focus.includes(worldChamp)) && focus.includes('更新 '),
    focus.slice(0, 220),
  )

  const invInfo = await page.evaluate(() => {
    const byT = (t) => document.querySelector(`[data-testid="${t}"]`)
    const cards = ['uk', 'masters', 'world'].map((k) => byT(`triple-card-${k}`)?.innerText || '')
    const bracket = byT('masters-bracket')
    const bracketCards = bracket
      ? [...bracket.querySelectorAll('[data-slot]')].map((el) => ({
          slot: el.dataset.slot,
          tbd: el.dataset.tbd,
          status: el.dataset.matchStatus,
          text: el.innerText,
          flags: el.querySelectorAll('[style*="background-image"]').length,
          confirmedRows: el.querySelectorAll('[data-player-row][data-confirmed="true"]').length,
          tbdRows: el.querySelectorAll('[data-player-row][data-confirmed="false"]').length,
          tbdMarkers: el.querySelectorAll('[data-testid="tbd-marker"]').length,
          winnerIcons: el.querySelectorAll('[aria-label="胜者"]').length,
        }))
      : []
    const gs = [...document.querySelectorAll('[data-testid^="gs-player-"]')].map((el) => ({
      id: el.dataset.testid,
      status: el.dataset.status,
      text: el.innerText,
      tag: el.tagName,
      badges: Object.fromEntries(
        [...el.querySelectorAll('[data-testid^="gs-badge-"]')].map((b) => [
          b.dataset.testid.split('-').pop(),
          { lit: b.dataset.lit, year: b.querySelector('.gs-dot-year')?.textContent || '', label: b.innerText },
        ]),
      ),
    }))
    const gsSection = byT('grand-slam-section')
    return {
      disclaimer: byT('inv-disclaimer')?.innerText || '',
      errorCount: document.querySelectorAll('[data-testid="inv-error"]').length,
      cards,
      bracketCards,
      bracketScrollW: bracket?.scrollWidth || 0,
      bracketClientW: bracket?.clientWidth || 0,
      joinCount: document.querySelectorAll('[data-testid="bracket-join"]').length,
      roundHead: byT('bracket-round-head')?.innerText || '',
      halves: { upper: byT('bracket-half-upper')?.innerText || '', lower: byT('bracket-half-lower')?.innerText || '' },
      gs,
      gsSection: gsSection?.innerText || '',
      gsDetailsOpen: gsSection?.querySelector('details')?.open,
      gsHist: byT('grand-slam-history')?.innerText || '',
      cl: byT('cl-stages')?.innerText || '',
      clSection: byT('championship-league-section')?.innerText || '',
      clCount: document.querySelectorAll('[data-testid^="cl-stage-"]').length,
      honours: byT('inv-honours')?.innerText || '',
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })
  check(
    '三大赛 zone declares 不计入世界排名积分 · 不参与扣分 and renders without parse error',
    invInfo.disclaimer.includes('不计入世界排名积分') && invInfo.disclaimer.includes('不参与扣分') && invInfo.errorCount === 0,
    invInfo.disclaimer.slice(0, 100),
  )
  check(
    `triple-crown cards: UK done ${ukEv.winner.nameZh} ${ukEv.score} ${ukEv.runnerUp.nameZh}; Masters £1,015,000/£350,000; World 2027`,
    invInfo.cards[0].includes('英锦赛') && invInfo.cards[0].includes(ukEv.winner.nameZh) && invInfo.cards[0].includes(ukEv.score) && invInfo.cards[0].includes(ukEv.runnerUp.nameZh) && invInfo.cards[0].includes('已完赛') &&
      invInfo.cards[1].includes('大师赛') && invInfo.cards[1].includes('£1,015,000') && invInfo.cards[1].includes('£350,000') && invInfo.cards[1].includes('未开赛') &&
      invInfo.cards[2].includes('世锦赛') && invInfo.cards[2].includes('2027') && invInfo.cards[2].includes('吴宜泽'),
    JSON.stringify(invInfo.cards.map((c) => norm(c).slice(0, 70))),
  )
  const masterFieldCount = mastersEv.fieldIds?.length ?? 16
  const r1Cards = invInfo.bracketCards.filter((c) => c.slot.startsWith('R1-'))
  const qfCards = invInfo.bracketCards.filter((c) => c.slot.startsWith('QF'))
  const sfCards = invInfo.bracketCards.filter((c) => c.slot.startsWith('SF'))
  const fCards = invInfo.bracketCards.filter((c) => c.slot === 'F1')
  check(
    `Masters bracket tree: 8 R1 + 4 QF + 2 SF + 1 Final cards, R1 has ${masterFieldCount} seeded players, 7 connectors`,
    invInfo.bracketCards.length === 15 && r1Cards.length === 8 && qfCards.length === 4 && sfCards.length === 2 && fCards.length === 1 &&
      invInfo.joinCount === 7 && invInfo.roundHead.includes('16 强') && invInfo.roundHead.includes('决赛') &&
      r1Cards.every((c) => c.tbd === 'false' && c.confirmedRows === 2 && c.flags >= 2 && c.status === 'pending' && c.text.includes('未开赛')) &&
      r1Cards[0].text.includes('凯伦·威尔逊') && r1Cards[0].text.includes('罗尼·奥沙利文'),
    JSON.stringify({ total: invInfo.bracketCards.length, r1: r1Cards.length, qf: qfCards.length, sf: sfCards.length, f: fCards.length, joins: invInfo.joinCount }),
  )
  check(
    'unstarted Masters QF cards show TBD labels only — no flags, no promoted seeds or winner state',
    qfCards.every((c) => c.tbd === 'true' && c.status === 'pending' && c.flags === 0 && c.winnerIcons === 0 && c.confirmedRows === 0 && c.tbdRows === 2 && c.tbdMarkers === 2 &&
      c.text.includes('胜者') && c.text.includes('待定') && c.text.includes('北京时间') && c.text.includes('11 局 6 胜')) &&
      qfCards[0].text.includes('威尔逊 / 奥沙利文 胜者') && qfCards[0].text.includes('墨菲 / 艾伦 胜者') &&
      qfCards[1].text.includes('罗伯逊 / 韦克林 胜者') && qfCards[2].text.includes('赵心童 / 肖国栋 胜者') && qfCards[3].text.includes('吴宜泽 / 卡特 胜者'),
    JSON.stringify(qfCards.map((c) => [c.slot, c.tbd, c.flags, c.winnerIcons, c.confirmedRows, c.tbdRows, norm(c.text).slice(0, 90)])),
  )
  check(
    'Masters SF (2 cards) & Final (1 card) are structured TBD cards with Beijing time and 11/19-frame formats',
    sfCards.every((c) => c.tbd === 'true' && c.flags === 0 && c.tbdRows === 2 && c.tbdMarkers === 2 && c.text.includes('待定') && c.text.includes('胜者') && c.text.includes('北京时间') && c.text.includes('时间暂定') && c.text.includes('11 局 6 胜')) &&
      sfCards[0].text.includes('QF1 胜者') && sfCards[0].text.includes('QF2 胜者') && sfCards[1].text.includes('QF3 胜者') && sfCards[1].text.includes('QF4 胜者') &&
      fCards[0].tbd === 'true' && fCards[0].flags === 0 && fCards[0].tbdRows === 2 && fCards[0].tbdMarkers === 2 && fCards[0].text.includes('SF1 胜者') && fCards[0].text.includes('SF2 胜者') &&
      fCards[0].text.includes('19 局 10 胜（两阶段）') && fCards[0].text.includes('第一阶段'),
    JSON.stringify([...sfCards, ...fCards].map((c) => [c.slot, c.tbd, c.flags, norm(c.text).slice(0, 80)])),
  )
  check(
    "Masters bracket renders 上半区 / 下半区 separators (upper has Wilson/O'Sullivan half, lower has Wu Yize half)",
    invInfo.halves.upper.includes('上半区') && invInfo.halves.lower.includes('下半区') &&
      invInfo.halves.upper.includes('凯伦·威尔逊') && invInfo.halves.upper.includes('赵心童') === false &&
      invInfo.halves.lower.includes('吴宜泽') && invInfo.halves.lower.includes('常冰玉'),
    JSON.stringify({ u: norm(invInfo.halves.upper).slice(0, 70), l: norm(invInfo.halves.lower).slice(0, 70) }),
  )
  check(
    'Masters bracket fits or scrolls inside its card (no page overflow on desktop)',
    invInfo.bracketCards.length === 15 && !invInfo.overflow,
    JSON.stringify({ sw: invInfo.bracketScrollW, cw: invInfo.bracketClientW, overflow: invInfo.overflow }),
  )

  // Grand Slam dot badges
  const gsById = new Map(invInfo.gs.map((g) => [g.id, g]))
  const gsRonnie = gsById.get('gs-player-5')
  const gsKyren = gsById.get('gs-player-39')
  const gsZhao = gsById.get('gs-player-946')
  const gsAllen = gsById.get('gs-player-202')
  const gsDotConsistent = invDoc.tripleCrown.players.every((p) => {
    const card = gsById.get(`gs-player-${p.pid}`)
    if (!card || Object.keys(card.badges).length !== 3) return false
    return ['uk', 'masters', 'world'].every((k) => {
      const years = p[k] || []
      const b = card.badges[k]
      return b && b.lit === String(years.length > 0) && b.year.trim() === (years.length > 0 ? String(years.length) : '—')
    })
  })
  check(
    `Grand Slam cards: ${invInfo.gs.length} field players × 3 dot badges — gold filled = won, hollow = not (data-lit consistent)`,
    invInfo.gs.length === invDoc.tripleCrown.players.length && gsDotConsistent &&
      norm(invInfo.gsSection).includes(`满贯 ${grand.length} 人`) && norm(invInfo.gsSection).includes(`差 1 冠听牌 ${oneAway.length} 人`),
    JSON.stringify({ count: invInfo.gs.length, consistent: gsDotConsistent }),
  )
  check(
    "Grand Slam badges: O'Sullivan 满贯 23 all 3 lit; Kyren missing UK, Zhao missing Masters, Allen missing World → 差 1 冠听牌",
    gsRonnie?.status === 'grand_slam' && gsRonnie.text.includes('满贯') && gsRonnie.text.includes('23') && gsRonnie.text.includes('大满贯达成') &&
      ['uk', 'masters', 'world'].every((k) => gsRonnie.badges[k].lit === 'true') &&
      gsKyren?.status === 'one_away' && gsKyren.text.includes('差 1 冠听牌') && gsKyren.text.includes('只差英锦赛') && gsKyren.badges.uk.lit === 'false' && gsKyren.badges.masters.lit === 'true' && gsKyren.badges.world.lit === 'true' &&
      gsZhao?.status === 'one_away' && gsZhao.text.includes('只差大师赛') && gsZhao.badges.masters.lit === 'false' && gsZhao.badges.uk.lit === 'true' &&
      gsAllen?.status === 'one_away' && gsAllen.text.includes('只差世锦赛') && gsAllen.badges.world.lit === 'false' && gsAllen.badges.uk.lit === 'true',
    JSON.stringify([gsRonnie?.status, gsKyren?.text?.slice(0, 40), gsZhao?.text?.slice(0, 40), gsAllen?.text?.slice(0, 40)]),
  )
  const gsWu = gsById.get('gs-player-2469')
  check(
    'Grand Slam two-away card (吴宜泽) keeps 2 hollow dots and explains 还差 2 项',
    gsWu?.status === 'two_away' && gsWu.text.includes('还差 2 项') && gsWu.badges.uk.lit === 'false' && gsWu.badges.masters.lit === 'false' && gsWu.badges.world.lit === 'true',
    JSON.stringify(gsWu && { status: gsWu.status, text: gsWu.text.slice(0, 80) }),
  )
  check('Grand Slam criteria notes are folded in a closed <details> 亮灯口径', invInfo.gsDetailsOpen === false, `open=${invInfo.gsDetailsOpen}`)
  check(
    'Grand Slam history list shows 奥沙利文 23 / 亨德利 18 / 戴维斯 15',
    invInfo.gsHist.includes('奥沙利文') && invInfo.gsHist.includes('23') && invInfo.gsHist.includes('亨德利') && invInfo.gsHist.includes('史蒂夫·戴维斯'),
    norm(invInfo.gsHist).slice(0, 100),
  )
  check(
    `Championship League stages ${invDoc.invitationals.championshipLeague.stages.length} (第 1 组 … 冠军组) tagged 不计积分`,
    invInfo.clCount === invDoc.invitationals.championshipLeague.stages.length && invInfo.cl.includes('第 1 组') && invInfo.cl.includes('冠军组') && invInfo.clSection.includes('不计积分'),
    `count=${invInfo.clCount}`,
  )
  check(
    'invitational honours show every completed invitational (winner, score, prize)',
    invDoc.invitationals.honours.every((h) => invInfo.honours.includes(h.nameZh) && (!h.winner || invInfo.honours.includes(h.winner.nameZh || h.winner.nameEn)) && (!h.score || invInfo.honours.includes(h.score)) && (!h.prizeWinner || invInfo.honours.includes(gbp(h.prizeWinner)))) &&
      invInfo.honours.includes('上海大师赛') && invInfo.honours.includes('冠中冠'),
    norm(invInfo.honours).slice(0, 180),
  )
  const gsClickable = invDoc.tripleCrown.players.find((p) => p.pid === 5 && p.inCurrentRankings) || invDoc.tripleCrown.players.find((p) => p.inCurrentRankings)
  if (gsClickable) {
    await page.locator(`[data-testid="gs-player-${gsClickable.pid}"]`).click()
    await page.waitForSelector('[data-testid="player-drawer"]')
    await page.waitForTimeout(280)
    check(
      `clicking a Grand Slam card opens that player's drawer (${gsClickable.nameZh})`,
      norm(await page.locator('[data-testid="player-drawer"]').innerText()).includes(gsClickable.nameZh),
    )
    await page.keyboard.press('Escape')
    await page.waitForTimeout(260)
  }
  await page.evaluate(() => { window.location.hash = 'invitational' })
  await page.waitForTimeout(280)
  check(
    'legacy #invitational hash still resolves to the 三大赛 view',
    (await page.locator('[data-testid="majors-view"]').count()) === 1 &&
      (await page.locator('[data-testid="nav-majors"]').getAttribute('data-active')) === 'true',
  )

  // ---- 赛程 (monthly minimal agenda)
  await page.locator('[data-testid="nav-schedule"]').click()
  await page.waitForSelector('[data-testid="schedule-view"]')
  await page.waitForTimeout(280)
  check(
    'topbar 赛程 tab routes to #schedule',
    (await page.evaluate(() => location.hash)) === '#schedule' &&
      (await page.locator('[data-testid="nav-schedule"]').getAttribute('data-active')) === 'true',
  )
  const schText = norm(await page.locator('[data-testid="schedule-agenda"]').innerText())
  const nonClItems = [...schedule.current, ...schedule.remaining].filter((it) => it.slug !== 'championship-league')
  const rankNonCl = nonClItems.filter((it) => it.type === 'ranking')
  const nonClCounts = await Promise.all(nonClItems.map((it) => page.locator(`[data-testid="agenda-${it.id}"]`).count()))
  check(
    `站级赛程 lists ${nonClItems.length} single events under month headers with micro badges (排名 / 三大赛) and no long pills`,
    nonClItems.every((it) => schText.includes(it.nameZh)) && nonClCounts.every((c) => c === 1) &&
      schText.includes('2027年1月') && schText.includes('2027年2月') && schText.includes('站级赛程') &&
      !schText.includes('邀请赛 · 不计/不扣积分') && !schText.includes('排名赛') &&
      (await Promise.all(rankNonCl.map((it) => page.locator(`[data-testid="agenda-${it.id}"]`).innerText()))).every((t) => t.includes('排名')) &&
      norm(await page.locator('[data-testid="agenda-2560"]').innerText()).includes('三大赛') &&
      (await Promise.all(clItemsData.map((it) => page.locator(`[data-testid="agenda-${it.id}"]`).count()))).every((c) => c === 0),
    schText.slice(0, 180),
  )
  await page.locator('[data-testid="series-toggle-championship-league"]').click()
  await page.waitForTimeout(240)
  check(
    `expanding the CL parent on the schedule tab reveals all ${clCount} active-season group rows (${clStageLabel(clFirst)} … 冠军组)`,
    (await page.locator('[data-testid="schedule-series-championship-league"] .series-stage-row').count()) === clCount &&
      (await page.locator(`[data-testid="agenda-${clFirst.id}"]`).count()) === 1 &&
      (await page.locator(`[data-testid="agenda-${clLast.id}"]`).innerText()).includes('冠军组'),
  )
  await page.locator('[data-testid="series-toggle-championship-league"]').click()
  await page.waitForTimeout(200)
  // desktop quick button 推演德国赛 opens What-If (focus is CL Group 1, target is German Masters)
  await page.locator('[data-testid="schedule-simulate"]').click()
  await page.waitForSelector('[data-testid="whatif-drawer"]')
  await page.waitForTimeout(340)
  check(
    `赛程 focus strip ${focusSimLabel} opens the What-If drawer (German Masters target) with live bracket constraint status`,
    norm(await page.locator('[data-testid="schedule-simulate"]').innerText()) === focusSimLabel &&
      (await page.locator('[data-testid="constraint-status"]').getAttribute('data-mode')) === 'bracket' &&
      norm(await page.locator('[data-testid="constraint-mode-pill"]').innerText()).includes('已按 128 人签表实时校验'),
  )
  await page.locator('[data-testid="whatif-drawer"] button[aria-label="关闭推演"]').click()
  await page.waitForTimeout(300)
  const finInfo = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="schedule-finished"]')
    return d ? { open: d.open, summary: d.querySelector('summary')?.innerText || '' } : null
  })
  check(
    'finished events are collapsed inside <details> with count summary',
    !!finInfo && finInfo.open === false && finInfo.summary.includes(`已完赛（${schedule.finished.length}）`),
    JSON.stringify(finInfo),
  )
  await page.locator('[data-testid="schedule-finished"] summary').click()
  await page.waitForTimeout(220)
  const finishedText = norm(await page.locator('[data-testid="schedule-finished"]').innerText())
  check(
    'expanding 已完赛 reveals finished events (Scottish Open etc.)',
    finishedText.includes('苏格兰公开赛') && schedule.finished.slice(0, 5).every((it) => finishedText.includes(it.nameZh)),
    finishedText.slice(0, 140),
  )
  const nsDet = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="schedule-next-season"]')
    return d ? { open: d.open, summary: d.querySelector('summary')?.innerText || '' } : null
  })
  check(
    'next-season schedule is collapsed by default with published stop count',
    !!nsDet && nsDet.open === false && nsDet.summary.includes('赛季初赛程') && nsDet.summary.includes(`已公布 ${schedule.nextSeason.events.length} 站`),
    JSON.stringify(nsDet),
  )

  // ---- data status modal (quiet status pill → modal)
  await page.locator('[data-testid="status-pill"]').click()
  await page.waitForSelector('[data-testid="status-modal"]')
  await page.waitForTimeout(320)
  const statusModal = page.locator('[data-testid="status-modal"]')
  const statusText = norm(await statusModal.innerText())
  const updatedAfter = rankings.snapshot.officialListUpdatedAfter
  check(
    'status pill opens 数据状态 modal with snapshot time, official-list update and plain-language 正式 vs 预览',
    statusText.includes('数据状态') && statusText.includes('数据快照') && statusText.includes('官方榜最近更新') &&
      (updatedAfter ? statusText.includes(`${updatedAfter.nameZh}结束后`) : true) &&
      statusText.includes('两种口径，一句话看懂') && statusText.includes('不提前扣两年前同站分') && statusText.includes('按「打完之后」先算好'),
    statusText.slice(0, 180),
  )
  const g = meta.reconciliation.groups
  check(
    'status modal shows £0 reconciliation groups (Top 20 / Top 64 / 全部) + 双口径恒等 ✓',
    statusText.includes('£0 对账通过') && statusText.includes('双口径恒等 ✓') &&
      [`${g.top20.ok}/${g.top20.checked}`, `${g.top64.ok}/${g.top64.checked}`, `${g.all.ok}/${g.all.checked}`].every((x) => statusText.includes(x)) &&
      statusText.includes(`含积分重置 ${meta.reconciliation.pointsResetPlayers.length} 人`) &&
      statusText.includes(`特例覆盖 ${meta.reconciliation.overridesApplied.length} 条`),
    statusText.slice(0, 200),
  )
  const detailsInfo = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="status-modal"] details')].map((d) => ({
      open: d.open,
      summary: d.querySelector('summary')?.innerText || '',
    })),
  )
  check(
    'status modal folds self-checks and source docs into collapsed <details>',
    detailsInfo.length === 2 && detailsInfo.every((d) => d.open === false) &&
      detailsInfo[0].summary.includes(`全部自检项（${meta.reconciliation.checks.length}）`) &&
      detailsInfo[1].summary.includes(`数据来源与抓取记录（${meta.dataSource.docs.length} 个 API 响应）`),
    JSON.stringify(detailsInfo.map((d) => norm(d.summary))),
  )
  await page.locator('[data-testid="status-modal"] details summary').first().click()
  await page.waitForTimeout(180)
  const checksText = norm(await page.locator('[data-testid="status-modal"] details').first().innerText())
  check(
    'self-check details list plain-language labels incl. 正式 / 预览双口径恒等（£0）',
    checksText.includes('正式 / 预览双口径恒等（£0）') &&
      meta.reconciliation.checks.every((c) => checksText.includes(CHECK_LABELS[c.name] || c.name) && checksText.includes(c.ok ? '✓' : '✗')),
    checksText.slice(0, 200),
  )
  // refresh inside modal: cache-busting ?t= + toast
  const busted = []
  page.on('request', (r) => { if (r.url().includes('/data/') && r.url().includes('?t=')) busted.push(r.url()) })
  await page.locator('[data-testid="refresh-data"]').click()
  await page.waitForTimeout(1100)
  const toastText = norm(await page.locator('body').innerText())
  check(
    '刷新数据 bypasses cache (?t=), keeps the modal open and reports the snapshot time',
    busted.length >= 1 && toastText.includes('数据已刷新') && toastText.includes('快照') && toastText.includes('对账通过') &&
      (await page.locator('[data-testid="status-modal"]').isVisible()) && norm(await page.locator('[data-testid="refresh-data"]').innerText()).includes('刷新数据'),
    `busted=${busted.length}`,
  )
  await page.keyboard.press('Escape')
  await page.waitForTimeout(280)
  check('Escape closes 数据状态 modal', (await page.locator('[data-testid="status-modal"]').count()) === 0)

  // ---- PWA manifest + icons
  const pwa = await page.evaluate(async () => {
    const link = document.querySelector('link[rel="manifest"]')
    if (!link) return { ok: false, reason: 'no manifest link' }
    const href = link.getAttribute('href') || ''
    const res = await fetch(href)
    const m = await res.json()
    const iconSizes = (m.icons || []).map((i) => i.sizes + ':' + i.src)
    const statuses = []
    for (const src of ['pwa-192.png', 'pwa-512.png', 'pwa-maskable-512.png']) {
      const r = await fetch(new URL(src, res.url))
      statuses.push(r.status)
    }
    return { ok: res.ok, href, display: m.display, start: m.start_url, theme: m.theme_color, iconSizes, statuses }
  })
  check(
    'PWA manifest is linked with 192/512/maskable icons reachable',
    pwa.ok && pwa.display === 'standalone' && pwa.start === './' &&
      pwa.iconSizes.some((i) => i.startsWith('192x192')) &&
      pwa.iconSizes.some((i) => i.startsWith('512x512') && i.includes('maskable')) &&
      pwa.statuses.every((st) => st === 200),
    JSON.stringify(pwa),
  )

  // ---- iOS PWA metas, theme tokens (dark → light) & safe-top strip
  const iosMeta = await page.evaluate(() => {
    const q = (n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute('content') || null
    const st = document.querySelector('.safe-top')
    const sheet = document.querySelector('.sheet')
    return {
      capable: q('apple-mobile-web-app-capable'),
      title: q('apple-mobile-web-app-title'),
      statusBar: q('apple-mobile-web-app-status-bar-style'),
      format: q('format-detection'),
      safeBg: st ? getComputedStyle(st).backgroundColor : null,
      theme: document.documentElement.getAttribute('data-theme'),
      themeColor: q('theme-color'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      panelBg: sheet ? getComputedStyle(sheet).backgroundColor : null,
    }
  })
  check(
    'iOS PWA metas set (capable / short title / status-bar-style / format-detection)',
    iosMeta.capable === 'yes' && iosMeta.title === '斯诺克排名' && iosMeta.statusBar === 'black-translucent' && iosMeta.format === 'telephone=no',
    JSON.stringify(iosMeta),
  )
  check(
    'default light swiss theme tokens: cotton paper #F2EDE2, white card #FFFEFB, theme-color #F2EDE2, safe-top #0C4630',
    iosMeta.theme === 'light' && iosMeta.bodyBg === 'rgb(242, 237, 226)' && iosMeta.panelBg === 'rgb(255, 254, 251)' &&
      iosMeta.themeColor === '#F2EDE2' && iosMeta.safeBg === 'rgb(12, 70, 48)',
    JSON.stringify(iosMeta),
  )
  await page.getByRole('button', { name: '切换深浅色主题' }).click()
  await page.waitForTimeout(360)
  const darkInfo = await page.evaluate(() => {
    const sheet = document.querySelector('.sheet')
    return {
      theme: document.documentElement.getAttribute('data-theme'),
      safeBg: getComputedStyle(document.querySelector('.safe-top')).backgroundColor,
      themeColor: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
      panelBg: sheet ? getComputedStyle(sheet).backgroundColor : null,
    }
  })
  check(
    'toggled dark studio theme tokens: arena black #050807, panel #0E1311, theme-color #050807, safe-top matches bg',
    darkInfo.theme === 'dark' && darkInfo.bodyBg === 'rgb(5, 8, 7)' && darkInfo.panelBg === 'rgb(14, 19, 17)' &&
      darkInfo.themeColor === '#050807' && darkInfo.safeBg === 'rgb(5, 8, 7)',
    JSON.stringify(darkInfo),
  )
  await page.getByRole('button', { name: '切换深浅色主题' }).click()
  await page.waitForTimeout(320)

  // footer disclaimer (minimal)
  const footer = norm(await page.locator('footer').innerText())
  check(
    'footer keeps attribution + non-commercial + tribute disclaimer (no WST affiliation)',
    footer.includes('Data source: snooker.org') && footer.includes('非商业个人项目') && footer.includes('排名以 WST 官方公布为准') && footer.includes('并非 WST 官方网站'),
    footer,
  )

  // ---- desktop first screen density & zero horizontal overflow
  await page.locator('[data-testid="nav-rankings"]').click()
  await page.waitForSelector('[data-testid="rankings-list"] .rank-row')
  await page.waitForTimeout(300)
  const dFirst = await page.evaluate(() => {
    const rowsEls = [...document.querySelectorAll('[data-testid="rankings-list"] .rank-row')]
    const header = document.querySelector('header').getBoundingClientRect()
    const vis = rowsEls.filter((r) => {
      const b = r.getBoundingClientRect()
      return b.top >= header.bottom - 1 && b.bottom <= window.innerHeight + 1
    })
    return {
      total: rowsEls.length,
      visible: vis.length,
      rowH: rowsEls[0]?.getBoundingClientRect().height || 0,
      over: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })
  check(
    `desktop 1440×900 first screen shows ${dFirst.visible} fully visible compact player rows (Top 16)`,
    dFirst.total === top16n && dFirst.visible >= 6 && dFirst.rowH >= 44 && dFirst.rowH <= 68 && !dFirst.over,
    JSON.stringify(dFirst),
  )
  check('desktop has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth))
  await ctx.close()

  // ================================================================== mobile 390×844
  const { ctx: mctx, page: m } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
  const bustedM = []
  m.on('request', (r) => { if (r.url().includes('/data/') && r.url().includes('?t=')) bustedM.push(r.url()) })
  await m.goto(BASE, { waitUntil: 'networkidle' })
  await m.waitForSelector('[data-testid="schedule-view"]')
  await m.waitForTimeout(320)

  // bottom bar mirrors desktop 4 tabs (赛程 first) + default landing 赛程
  const bottomNav = m.locator('nav[aria-label="底部视图切换"]')
  const tabBtns = bottomNav.locator('button')
  const tabLabels = (await tabBtns.allInnerTexts()).map((s) => s.trim())
  check(
    'mobile lands on 赛程 by default; bottom bar mirrors desktop order: 赛程 / 榜单 / 待扣 / 三大赛',
    (await tabBtns.count()) === 4 && tabLabels.join('|') === '赛程|榜单|待扣|三大赛' &&
      (await m.locator('[data-testid="bottom-tab-schedule"]').getAttribute('aria-current')) === 'page' &&
      (await m.locator('[data-testid="schedule-view"]').isVisible()),
    tabLabels.join('|'),
  )
  const mFocusBox = await m.locator('[data-testid="schedule-focus"]').boundingBox()
  const mFocus = norm(await m.locator('[data-testid="schedule-focus"]').innerText())
  const mHeroKickoff = norm(await m.locator('[data-testid="hero-kickoff"]').innerText())
  check(
    `mobile 赛程 first screen: 7:5 poster Hero (≤440px) for ${focusExpectedTitle} ${focusPhaseText} with 查看世界排名 / ${focusSimLabel}, no overflow`,
    !!mFocusBox && mFocusBox.y < 260 && mFocusBox.height <= 440 && mFocusBox.y + mFocusBox.height <= 788 &&
      mFocus.includes(focusExpectedTitle) && mFocus.includes(focusPhaseText) &&
      focusVenueParts.every((part) => mFocus.includes(part)) &&
      mHeroKickoff === heroKickoffExpected &&
      (!focusExpectProgress || (mFocus.includes(`已完 ${focusDoneMatches.length} 场`) && mFocus.includes(`待赛 ${focusPendingCount} 场`) &&
        (focusLiveCount === 0 || mFocus.includes(`进行中 ${focusLiveCount} 场`)))) &&
      !mFocus.includes('Mat...') &&
      (await m.locator('[data-testid="schedule-go-rankings"]').isVisible()) &&
      (await m.locator('[data-testid="schedule-simulate"]').isVisible()) &&
      norm(await m.locator('[data-testid="schedule-simulate"]').innerText()) === focusSimLabel &&
      !mFocus.includes('推演本站') &&
      !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
    JSON.stringify({ mFocusBox, focus: mFocus.slice(0, 120), focusExpectedTitle, focusPhaseText, focusSimLabel, mHeroKickoff }),
  )
  const mMatchesFirst = await m.evaluate(() => {
    const rowsEls = [...document.querySelectorAll('[data-testid="match-row"]')]
    const header = document.querySelector('header').getBoundingClientRect()
    const bottom = document.querySelector('nav[aria-label="底部视图切换"]').getBoundingClientRect()
    const vis = rowsEls.filter((r) => {
      const b = r.getBoundingClientRect()
      return b.top >= header.bottom - 1 && b.bottom <= bottom.top + 1
    })
    return { total: rowsEls.length, visible: vis.length, rowH: rowsEls[0]?.getBoundingClientRect().height || 0, over: document.documentElement.scrollWidth > window.innerWidth }
  })
  check(
    `mobile 390×844 first screen shows ${mMatchesFirst.visible} concrete fixtures below the 7:5 Hero (target >= 1, row ≈ ${Math.round(mMatchesFirst.rowH)}px)`,
    mMatchesFirst.total === defaultAllRowCount && mMatchesFirst.visible >= 1 && mMatchesFirst.rowH >= 40 && mMatchesFirst.rowH <= 84 && !mMatchesFirst.over,
    JSON.stringify(mMatchesFirst),
  )
  const mLiveRows = m.locator('[data-testid="match-row"][data-status="live"]:not([data-recent="true"])')
  const mLiveCount = await mLiveRows.count()
  const mLiveText = mLiveCount ? norm(await mLiveRows.first().innerText()) : ''
  check(
    `mobile 秩序表 IN PLAY live rows: ${mLiveCount} 场 进行中 + 实时局分${heroLive ? ` (${heroLive.score1} - ${heroLive.score2})` : ''}`,
    focusLiveCount === 0 || (
      mLiveCount >= Math.min(focusLiveCount, compactUpcomingExpected) &&
      mLiveText.includes('IN PLAY') && mLiveText.includes('进行中') &&
      mLiveText.includes(`${heroLive.score1} - ${heroLive.score2}`)
    ),
    JSON.stringify({ mLiveCount, mLiveText: mLiveText.slice(0, 110) }),
  )
  const mFilterInfo = await m.evaluate(() => {
    const el = document.querySelector('[data-testid="match-filters"]')
    if (!el) return null
    const cs = getComputedStyle(el)
    return {
      tabs: [...el.querySelectorAll('button')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()),
      sw: el.scrollWidth, cw: el.clientWidth, ox: cs.overflowX, sbw: cs.scrollbarWidth,
      nativeH: el.offsetHeight - el.clientHeight,
      over: document.documentElement.scrollWidth > window.innerWidth,
    }
  })
  const expectedTabCount = matchCompletedCount > 0 ? 5 : 4
  check(
    `mobile filter rail holds ${expectedTabCount} tabs${matchCompletedCount > 0 ? ` incl 已完赛 ${matchCompletedCount}` : ''} with hidden-scrollbar horizontal scroll and no page overflow`,
    !!mFilterInfo && mFilterInfo.tabs.length === expectedTabCount &&
      (matchCompletedCount === 0 || mFilterInfo.tabs.some((t) => t.includes(`已完赛 ${matchCompletedCount}`))) &&
      mFilterInfo.ox === 'auto' && mFilterInfo.sbw === 'none' && mFilterInfo.nativeH === 0 && !mFilterInfo.over,
    JSON.stringify(mFilterInfo),
  )
  const mRecent = m.locator('[data-testid="match-recent-results"]')
  const mRecentRows = m.locator('[data-testid="match-row"][data-recent="true"]')
  check(
    `mobile default 全部 view carries 已完赛 · 最新赛果 compact block with ${recentFocusDone.length} real scores + 查看全部 ${matchCompletedCount} 场 →`,
    recentFocusDone.length === 0 || (
      (await mRecent.count()) === 1 && (await mRecent.isVisible()) && (await mRecentRows.count()) === recentFocusDone.length &&
      norm(await m.locator('[data-testid="match-recent-all"]').innerText()).includes(`查看全部 ${matchCompletedCount} 场 →`)
    ),
  )
  if (matchCompletedCount > 0) {
    await m.locator('[data-testid="match-recent-all"]').click()
    await m.waitForTimeout(280)
    await m.evaluate(() => window.scrollTo(0, 0))
    await m.waitForTimeout(160)
    const mCompletedActive = await m.locator('[data-testid="match-filter-completed"]').getAttribute('data-active')
    const mCompletedRows = await m.locator('[data-testid="match-row"]').count()
    const mCompletedStatuses = await m.locator('[data-testid="match-row"]').evaluateAll((els) => els.map((e) => e.dataset.status))
    const mRecentHidden = await m.locator('[data-testid="match-recent-results"]').count()
    check(
      `mobile 查看全部 → 已完赛 filter shows ${Math.min(8, matchCompletedCount)} completed rows by default, compact hidden, no overflow`,
      mCompletedActive === 'true' && mCompletedRows === Math.min(8, matchCompletedCount) &&
        mCompletedStatuses.every((s) => s === 'completed') && mRecentHidden === 0 &&
        !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
      JSON.stringify({ mCompletedActive, mCompletedRows, mRecentHidden }),
    )
    await m.locator('[data-testid="match-filter-all"]').click()
    await m.waitForTimeout(260)
    check(
      'mobile switching back to 全部 restores compact 已完赛 · 最新赛果 block',
      (await mRecent.count()) === 1 && (await mRecentRows.count()) === recentFocusDone.length,
    )
  }
  await m.locator('[data-testid="schedule-go-rankings"]').click()
  await m.waitForSelector('[data-testid="rankings-list"] .rank-row')
  await m.waitForTimeout(280)
  check(
    'mobile focus strip 看榜单 jumps to 榜单 (#rankings) with bottom tab active',
    (await m.evaluate(() => location.hash)) === '#rankings' &&
      (await m.locator('[data-testid="bottom-tab-rankings"]').getAttribute('aria-current')) === 'page',
  )
  const tabBoxes = await tabBtns.evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { h: r.height, w: r.width } }))
  const bottomBox = await bottomNav.boundingBox()
  check(
    'mobile bottom tabs are >= 44px touch targets and fixed to the bottom edge',
    tabBoxes.every((b) => b.h >= 44 && b.w >= 44) && !!bottomBox && Math.abs(bottomBox.y + bottomBox.height - 844) <= 1,
    JSON.stringify({ boxes: tabBoxes, bottomBox }),
  )
  const mHeaderText = norm(await m.locator('header').innerText())
  check(
    'mobile topbar stays compact: brand + status pill + search + 推演 + theme (desktop nav hidden)',
    !(await m.locator('nav[aria-label="视图切换"]').isVisible()) &&
      mHeaderText.includes('斯诺克') && !mHeaderText.includes('斯诺克秩序册') &&
      (await m.locator('[data-testid="status-pill"]').isVisible()) &&
      (await m.locator('[data-testid="search-toggle"]').isVisible()) &&
      (await m.locator('[data-testid="open-whatif"]').isVisible()) &&
      (await m.locator('header button[aria-label="切换深浅色主题"]').isVisible()),
    mHeaderText.slice(0, 120),
  )
  const mainPb = await m.evaluate(() => parseFloat(getComputedStyle(document.querySelector('main')).paddingBottom))
  check('main reserves bottom padding for the fixed tab bar', mainPb >= 70, `pb=${mainPb}`)

  // first screen density on 390×844
  const mFirst = await m.evaluate(() => {
    const rowsEls = [...document.querySelectorAll('[data-testid="rankings-list"] .rank-row')]
    const header = document.querySelector('header').getBoundingClientRect()
    const bottom = document.querySelector('nav[aria-label="底部视图切换"]').getBoundingClientRect()
    const vis = rowsEls.filter((r) => {
      const b = r.getBoundingClientRect()
      return b.top >= header.bottom - 1 && b.bottom <= bottom.top + 1
    })
    return {
      total: rowsEls.length,
      visible: vis.length,
      rowH: rowsEls[0]?.getBoundingClientRect().height || 0,
      firstTop: rowsEls[0]?.getBoundingClientRect().top || 0,
      bottomTop: bottom.top,
      over: document.documentElement.scrollWidth > window.innerWidth,
    }
  })
  check(
    `mobile 390×844 first screen shows ${mFirst.visible} fully visible player rows (target >= 8, row ≈ ${Math.round(mFirst.rowH)}px)`,
    mFirst.total === top16n && mFirst.visible >= 8 && mFirst.rowH >= 44 && mFirst.rowH <= 72 && !mFirst.over,
    JSON.stringify(mFirst),
  )
  check('mobile rankings has no horizontal overflow', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))

  // mobile search: icon expands, input font-size >= 16px
  await m.locator('[data-testid="search-toggle"]').click()
  await m.waitForTimeout(340)
  const mSearchOpen = await readSearchPanel(m)
  check(
    'mobile search icon expands the panel; input font-size >= 16px (no iOS zoom) and auto-focused',
    mSearchOpen.open === 'true' && mSearchOpen.h > 30 && mSearchOpen.fs >= 16 && mSearchOpen.activeId === 'player-search',
    JSON.stringify(mSearchOpen),
  )
  await m.locator('#player-search').fill('wyz')
  await m.waitForTimeout(240)
  check(
    'mobile search finds 吴宜泽 by pinyin initials "wyz" (1 row)',
    (await m.locator('[data-testid="rankings-list"] .rank-row').count()) === 1 &&
      (await m.locator('[data-testid="rankings-list"] .rank-row').first().innerText()).includes('吴宜泽'),
  )
  await m.locator('button[aria-label="清空搜索"]').click()
  await m.waitForTimeout(220)
  check('mobile clearing search restores Top 16 rows', (await m.locator('[data-testid="rankings-list"] .rank-row').count()) === top16n)
  await m.locator('button[aria-label="收起搜索"]').click()
  await m.waitForTimeout(480)
  const mSearchClosed = await readSearchPanel(m)
  check(
    'mobile 收起 collapses the search panel back into the topbar icon (no overflow)',
    mSearchClosed.open === 'false' && mSearchClosed.h <= 1 && !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
    JSON.stringify(mSearchClosed),
  )

  // mobile mode capsule 正式 | 预览 + follow auto
  const mTopOther = topOf(otherMode)
  await m.locator(`[data-testid="${modeTestId(otherMode)}"]`).click()
  await m.waitForTimeout(260)
  const mRowOther = norm(await m.locator('[data-testid="rankings-list"] .rank-row').first().innerText())
  check(
    `mobile 正式|预览 capsule switches rows (${otherMode === 'official' ? '正式' : '预览'}: ${pname(mTopOther)} ${gbp(baseTotal(mTopOther, otherMode))})`,
    mRowOther.includes(pname(mTopOther)) && mRowOther.includes(gbp(baseTotal(mTopOther, otherMode))) &&
      (await m.locator(`[data-testid="${modeTestId(otherMode)}"]`).getAttribute('data-active')) === 'true' &&
      (await m.locator('[data-testid="mode-follow"]').count()) === 1,
    mRowOther.slice(0, 120),
  )
  await m.locator('[data-testid="mode-follow"]').click()
  await m.waitForTimeout(260)
  check(
    `mobile 跟随自动 restores automatic ${autoMode} mode`,
    (await m.locator(`[data-testid="${modeTestId(autoMode)}"]`).getAttribute('data-active')) === 'true' &&
      (await m.locator('[data-testid="mode-follow"]').count()) === 0,
  )

  // all 4 tabs reachable from bottom bar
  for (const [view, label] of [['schedule', '赛程'], ['rankings', '榜单'], ['matrix', '待扣'], ['majors', '三大赛']]) {
    await m.locator(`[data-testid="bottom-tab-${view}"]`).click()
    await m.waitForTimeout(280)
    const active = await bottomNav.locator('button[aria-current="page"]').getAttribute('data-testid')
    const hash = await m.evaluate(() => location.hash)
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    check(`mobile tab ${label} reachable from bottom bar (active + #${view} + no overflow)`, active === `bottom-tab-${view}` && hash === `#${view}` && !overflow, `active=${active} hash=${hash} overflow=${overflow}`)
  }

  // ---- mobile matrix: frozen 122px cols, dots, micro badges, sticky header
  await m.locator('[data-testid="bottom-tab-matrix"]').click()
  await m.waitForSelector('[data-testid="matrix-table"]')
  await m.waitForTimeout(340)
  const mChips = (await m.locator('[data-testid="node-bar"] .node-chip').allInnerTexts()).map((s) => s.trim())
  check(
    `mobile matrix keeps the single-row node time bar (${nodeCount} chips: 当前 → … → 赛季末)`,
    mChips.length === nodeCount && mChips[0] === '当前' && mChips[mChips.length - 1] === '赛季末' && mChips.every((t) => t.length <= 6),
    mChips.join(' | '),
  )
  const mm = await m.evaluate(() => {
    const scroll = document.querySelector('[data-testid="matrix-scroll"]')
    const table = document.querySelector('[data-testid="matrix-table"]')
    if (!scroll || !table) return null
    const cs = getComputedStyle(scroll)
    const rankW = parseFloat(cs.getPropertyValue('--sticky-rank-w'))
    const nameW = parseFloat(cs.getPropertyValue('--sticky-name-w'))
    const thRank = table.querySelector('thead th[data-sticky="rank"]')
    const thName = table.querySelector('thead th[data-sticky="name"]')
    const tdRank = table.querySelector('tbody td.sticky-col-rank')
    const evThs = [...table.querySelectorAll('thead th[data-col]')]
    const evZ = getComputedStyle(evThs[0]).zIndex
    const thNameCs = getComputedStyle(thName)
    const scrollBox = scroll.getBoundingClientRect()
    const frozenRight = thName.getBoundingClientRect().right
    const clipped = evThs
      .filter((th) => th.scrollWidth > th.clientWidth + 1 || [...th.querySelectorAll('.th-deduct')].some((d) => d.scrollWidth > d.clientWidth + 1))
      .map((th) => th.dataset.col)
    const fullyVisible = evThs.filter((th) => {
      const r = th.getBoundingClientRect()
      return r.left >= frozenRight - 1 && r.right <= window.innerWidth + 1
    }).length
    const nameCells = [...table.querySelectorAll('tbody td.sticky-col-name')]
    return {
      rankW,
      nameW,
      frozen: rankW + nameW,
      rankLeft: thRank.getBoundingClientRect().left,
      nameLeft: thName.getBoundingClientRect().left,
      rankRight: thRank.getBoundingClientRect().right,
      scrollEdge: scrollBox.left,
      thNameZ: thNameCs.zIndex,
      evZ,
      thNameBg: thNameCs.backgroundColor,
      thNameOpacity: thNameCs.opacity,
      tdZ: getComputedStyle(tdRank).zIndex,
      clipped,
      fullyVisible,
      evCount: evThs.length,
      scrollW: scroll.scrollWidth,
      clientW: scroll.clientWidth,
      badge: evThs[0]?.innerText || '',
      headText: table.querySelector('thead')?.innerText || '',
      cols: evThs.map((th) => th.dataset.col),
      hasActiveMarker: !!table.querySelector('thead th[data-col][data-active-official="true"]'),
      shortNameOk: nameCells.every((td) => !td.innerText.includes('·')) && nameCells.length > 0 && table.querySelector('tbody td.sticky-col-name')?.getBoundingClientRect().width <= nameW + 1,
    }
  })
  check(
    'mobile matrix frozen columns are compact 34px rank + 98px short name = 132px (within 118–136px)',
    !!mm && mm.rankW === 34 && mm.nameW === 98 && mm.frozen >= 118 && mm.frozen <= 136,
    JSON.stringify(mm && { rankW: mm.rankW, nameW: mm.nameW, frozen: mm.frozen }),
  )
  check(
    'mobile matrix sticky offsets agree: name column starts right after rank column at the scroll edge',
    !!mm && Math.abs(mm.rankLeft - mm.scrollEdge) <= 1 && Math.abs(mm.nameLeft - mm.rankRight) <= 1,
    JSON.stringify(mm && { rankLeft: mm.rankLeft, rankRight: mm.rankRight, nameLeft: mm.nameLeft, edge: mm.scrollEdge }),
  )
  check(
    'mobile matrix header stacking: frozen header z-index above event header & body sticky cells, opaque bg',
    !!mm && Number(mm.thNameZ) > Number(mm.evZ) && Number(mm.evZ) > Number(mm.tdZ) && mm.thNameOpacity === '1' && /^rgb\(/.test(mm.thNameBg),
    JSON.stringify(mm && { thNameZ: mm.thNameZ, evZ: mm.evZ, tdZ: mm.tdZ, bg: mm.thNameBg }),
  )
  check(
    'mobile matrix headers fit their cells (no clipped / misaligned event headers)',
    !!mm && mm.clipped.length === 0 && mm.shortNameOk,
    JSON.stringify(mm && { clipped: mm.clipped, shortNameOk: mm.shortNameOk }),
  )
  check(
    `mobile matrix shows ${mm?.fullyVisible ?? 0} pending columns fully within 390px at scrollLeft=0 (>= 2, ${baseColCount} total)`,
    !!mm && mm.fullyVisible >= 2 && mm.evCount === baseColCount,
    JSON.stringify(mm && { fullyVisible: mm.fullyVisible, evCount: mm.evCount }),
  )
  check(
    'mobile matrix first column carries the 下一待扣 micro badge (not 下一站)',
    !!mm && mm.badge.includes('下一待扣') && !mm.headText.includes('下一站'),
    (mm?.badge || '').replace(/\n/g, ' | ').slice(0, 90),
  )
  if (autoMode === 'official') {
    check(
      `mobile matrix 当前正式 first column = ${ceDoc.nameZh} (${baseColCount} cols incl. active, 已含 N)`,
      !!mm && mm.cols[0] === ceDoc.slug && mm.evCount === baseColCount && mm.hasActiveMarker && /已含 \d+/.test(norm(mm.badge)),
      JSON.stringify(mm && { cols: mm.cols, evCount: mm.evCount, hasActive: mm.hasActiveMarker, badge: norm(mm.badge).slice(0, 90) }),
    )
  }
  check('mobile matrix scroller can scroll horizontally', !!mm && mm.scrollW > mm.clientW, JSON.stringify(mm && { scrollW: mm.scrollW, clientW: mm.clientW }))

  // scroll right: frozen header stays on top
  const mScroll = m.locator('[data-testid="matrix-scroll"]')
  await mScroll.evaluate((el) => { el.scrollLeft = 180 })
  await m.waitForTimeout(280)
  const afterScroll = await m.evaluate(() => {
    const scroll = document.querySelector('[data-testid="matrix-scroll"]')
    const thName = scroll.querySelector('thead th[data-sticky="name"]')
    const box = thName.getBoundingClientRect()
    const hit = document.elementFromPoint(Math.max(2, box.right - 8), box.top + box.height / 2)
    return { scrollLeft: scroll.scrollLeft, covered: !!hit && (hit === thName || thName.contains(hit)) }
  })
  check('mobile matrix after horizontal scroll: sticky header cell stays on top (no text bleed)', afterScroll.scrollLeft > 0 && afterScroll.covered, JSON.stringify(afterScroll))
  await mScroll.evaluate((el) => { el.scrollLeft = 0 })
  await m.waitForTimeout(180)

  // tiny dot cells
  const cellInfo = await m.evaluate(() => {
    const table = document.querySelector('[data-testid="matrix-table"]')
    const vis = (el) => {
      if (!el) return null
      const cs = getComputedStyle(el)
      const r = el.getBoundingClientRect()
      return { text: el.innerText, color: cs.color, opacity: cs.opacity, w: r.width, h: r.height }
    }
    return {
      zero: table.querySelectorAll('.cell-zero').length,
      blank: table.querySelectorAll('.cell-blank').length,
      prize: table.querySelectorAll('.cell-prize-only').length,
      reset: table.querySelectorAll('.cell-reset').length,
      zeroStyle: vis(table.querySelector('.cell-zero')),
      blankStyle: vis(table.querySelector('.cell-blank')),
    }
  })
  check(
    'mobile matrix renders 0 (played 0 pts) vs – (blank) distinctly',
    cellInfo.zero > 0 && cellInfo.blank > 0 && cellInfo.zeroStyle?.text.trim() === '0' && cellInfo.blankStyle?.text.trim() === '–' &&
      cellInfo.zeroStyle.opacity !== cellInfo.blankStyle.opacity && cellInfo.zeroStyle.w <= 20 && cellInfo.zeroStyle.h <= 20,
    JSON.stringify({ zero: cellInfo.zero, blank: cellInfo.blank, prize: cellInfo.prize, reset: cellInfo.reset, z: cellInfo.zeroStyle, b: cellInfo.blankStyle }),
  )

  // legend folded by default on mobile
  const mLegend = await m.evaluate(() => {
    const d = document.querySelector('[data-testid="matrix-view"] details')
    return d ? { open: d.open, summary: d.querySelector('summary')?.innerText || '' } : null
  })
  check(
    'mobile matrix legend is folded by default with a one-line summary',
    !!mLegend && mLegend.open === false && norm(mLegend.summary).includes('色块 = 待扣金额') && norm(mLegend.summary).includes('0 = 参赛 0 分') && norm(mLegend.summary).includes('0* = 仅奖金不计分'),
    JSON.stringify(mLegend),
  )

  // next-season matrix on mobile: stickers + frozen columns
  await m.locator('[data-testid="matrix-scope-next"]').click()
  await m.waitForSelector('[data-testid="matrix-next-table"]')
  await m.waitForTimeout(300)
  const mNs = await m.evaluate(() => {
    const scroll = document.querySelector('[data-testid="matrix-next-scroll"]')
    const table = document.querySelector('[data-testid="matrix-next-table"]')
    if (!scroll || !table) return null
    const cs = getComputedStyle(scroll)
    const rankW = parseFloat(cs.getPropertyValue('--sticky-rank-w'))
    const nameW = parseFloat(cs.getPropertyValue('--sticky-name-w'))
    const ths = [...table.querySelectorAll('thead th[data-col]')]
    const map = {}
    for (const th of ths) {
      map[th.dataset.col] = {
        text: th.innerText,
        title: th.title,
        badge: th.querySelector('.pill')?.innerText || '',
        clipped: th.scrollWidth > th.clientWidth + 1,
      }
    }
    const thRank = table.querySelector('thead th[data-sticky="rank"]')?.getBoundingClientRect()
    const thName = table.querySelector('thead th[data-sticky="name"]')?.getBoundingClientRect()
    const scrollBox = scroll.getBoundingClientRect()
    return {
      cols: ths.map((th) => th.dataset.col),
      map,
      rankW,
      nameW,
      thRankLeft: thRank?.left ?? -1,
      thNameLeft: thName?.left ?? -1,
      scrollLeftEdge: scrollBox.left,
      overflowPage: document.documentElement.scrollWidth > window.innerWidth,
      scrollW: scroll.scrollWidth,
      clientW: scroll.clientWidth,
    }
  })
  check(
    `mobile next-season matrix keeps frozen 132px cols & lists ${rankings.nextSeason.events.length} historical columns (internal scroll, no page overflow)`,
    !!mNs && mNs.rankW === 34 && mNs.nameW === 98 && mNs.cols.length === rankings.nextSeason.events.length &&
      Math.abs(mNs.thRankLeft - mNs.scrollLeftEdge) <= 1 && Math.abs(mNs.thNameLeft - (mNs.thRankLeft + 34)) <= 1 &&
      !mNs.overflowPage && mNs.scrollW > mNs.clientW,
    JSON.stringify(mNs && { rankW: mNs.rankW, nameW: mNs.nameW, cols: mNs.cols.length, sw: mNs.scrollW, cw: mNs.clientW, over: mNs.overflowPage }),
  )
  const mNsDisc = rankings.nextSeason.events.filter((e) => e.discontinued)
  const mNsRen = rankings.nextSeason.events.filter((e) => e.renamed && !e.discontinued)
  const mNsEst = rankings.nextSeason.events.filter((e) => e.estimated && !e.renamed && !e.discontinued)
  check(
    'mobile next-season matrix keeps micro badges: 停办 (red) / 更名 (blue, 更名续办（深圳公开赛）) / 待定 (gold)',
    !!mNs &&
      mNsDisc.every((e) => mNs.map[e.slug].badge.includes('停办') && mNs.map[e.slug].title.includes('停办 · 纯扣无补')) &&
      mNsRen.every((e) => mNs.map[e.slug].badge.includes('更名') && mNs.map[e.slug].title.includes('更名续办（')) &&
      mNsEst.every((e) => mNs.map[e.slug].badge.includes('待定') && mNs.map[e.slug].title.includes('待确认到期')) &&
      mNsDisc.length > 0 && mNsRen.length > 0 && mNsEst.length > 0 &&
      [...mNsDisc, ...mNsRen, ...mNsEst].some((e) => e.slug === 'saudi-arabia-masters' || e.slug === 'xian-grand-prix'),
    JSON.stringify(mNs && { disc: mNsDisc.map((e) => [e.slug, mNs.map[e.slug].badge]), ren: mNsRen.map((e) => [e.slug, mNs.map[e.slug].badge]), est: mNsEst.length }),
  )
  check(
    'mobile next-season headers fit their cells (no clipped columns)',
    !!mNs && Object.values(mNs.map).every((x) => !x.clipped),
    JSON.stringify(mNs && Object.entries(mNs.map).filter(([, x]) => x.clipped).map(([k]) => k)),
  )

  // back to current scope + preview capsule
  await m.locator('[data-testid="matrix-scope-current"]').click()
  await m.waitForTimeout(260)
  await m.locator(`[data-testid="matrix-mode-${otherMode === 'official' ? 'official' : 'preview'}"]`).click()
  await m.waitForTimeout(320)
  const mOtherCols = rankings.events.length + (otherMode === 'official' ? 1 : 0)
  check(
    `mobile matrix 正式|预览 capsule switches column set (${otherMode === 'official' ? '正式' : '预览'}: ${mOtherCols} cols) and reveals 跟随自动`,
    (await m.locator('[data-testid="matrix-table"] thead th[data-col]').count()) === mOtherCols &&
      (await m.locator('[data-testid="matrix-mode-follow"]').count()) === 1,
  )
  await m.locator('[data-testid="matrix-mode-follow"]').click()
  await m.waitForTimeout(320)
  check(
    `mobile matrix 跟随自动 restores automatic ${autoMode} columns (${baseColCount})`,
    (await m.locator('[data-testid="matrix-table"] thead th[data-col]').count()) === baseColCount &&
      (await m.locator('[data-testid="matrix-mode-follow"]').count()) === 0 &&
      !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
  )

  // ---- mobile 三大赛 as primary tab
  await m.locator('[data-testid="bottom-tab-majors"]').click()
  await m.waitForSelector('[data-testid="majors-view"]')
  await m.waitForTimeout(340)
  const mInv = await m.evaluate(() => {
    const byT = (t) => document.querySelector(`[data-testid="${t}"]`)
    const bracket = byT('masters-bracket')
    return {
      focus: byT('majors-focus')?.innerText || '',
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      bracketScrollW: bracket?.scrollWidth || 0,
      bracketClientW: bracket?.clientWidth || 0,
      disclaimer: byT('inv-disclaimer')?.innerText || '',
      gsCount: document.querySelectorAll('[data-testid^="gs-player-"]').length,
      qfTbdClean: [...document.querySelectorAll('[data-slot^="QF"]')].filter((el) => el.dataset.tbd === 'true' && el.querySelectorAll('[style*="background-image"]').length === 0 && el.innerText.includes('胜者')).length,
      sfCount: document.querySelectorAll('[data-slot^="SF"]').length,
      finalCount: document.querySelectorAll('[data-slot="F1"]').length,
      r1: byT('bracket-match-R1-1')?.innerText || '',
      gsBadgeCount: document.querySelectorAll('[data-testid^="gs-badge-"]').length,
    }
  })
  check(
    'mobile 三大赛 is a primary bottom tab: focus hero, 3-dot Grand Slam cards, disclaimer, no page overflow',
    mInv.focus.includes('2027 大师赛') && mInv.disclaimer.includes('不计入世界排名积分') && mInv.disclaimer.includes('不参与扣分') &&
      mInv.gsCount === invDoc.tripleCrown.players.length && mInv.gsBadgeCount === invDoc.tripleCrown.players.length * 3 && !mInv.overflow,
    JSON.stringify({ focus: mInv.focus.slice(0, 50), gs: mInv.gsCount, overflow: mInv.overflow }),
  )
  check(
    'mobile Masters bracket scrolls inside its card (8 R1 seeded / 4 QF all TBD / 2 SF / 1 Final)',
    mInv.bracketScrollW > mInv.bracketClientW && mInv.r1.includes('凯伦·威尔逊') && mInv.qfTbdClean === 4 && mInv.sfCount === 2 && mInv.finalCount === 1,
    JSON.stringify({ sw: mInv.bracketScrollW, cw: mInv.bracketClientW, qf: mInv.qfTbdClean, sf: mInv.sfCount, f: mInv.finalCount }),
  )

  // ---- mobile 赛程
  await m.locator('[data-testid="bottom-tab-schedule"]').click()
  await m.waitForSelector('[data-testid="schedule-view"]')
  await m.waitForTimeout(300)
  const mSch = await m.evaluate(() => {
    const d = document.querySelector('[data-testid="schedule-finished"]')
    return {
      text: document.querySelector('[data-testid="schedule-view"]')?.innerText || '',
      finOpen: d?.open,
      finSummary: d?.querySelector('summary')?.innerText || '',
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }
  })
  check(
    `mobile schedule v2: 近期对阵 + 站级赛程 with merged CL series (${focusPhaseText}), finished folded, no long pills`,
    mSch.text.includes('近期对阵') && mSch.text.includes('冠军联赛（邀请赛版）') && mSch.text.includes(focusPhaseText) &&
      mSch.text.includes('德国大师赛') && mSch.text.includes('2027年1月') &&
      !mSch.text.includes('邀请赛 · 不计/不扣积分') &&
      mSch.finOpen === false && mSch.finSummary.includes(`已完赛（${schedule.finished.length}）`) && !mSch.overflow &&
      (await m.locator('[data-testid="schedule-focus"]').isVisible()),
    JSON.stringify({ finOpen: mSch.finOpen, overflow: mSch.overflow }),
  )
  await m.locator('[data-testid="schedule-finished"] summary').click()
  await m.waitForTimeout(220)
  check('mobile expanding 已完赛 reveals Scottish Open', norm(await m.locator('[data-testid="schedule-finished"]').innerText()).includes('苏格兰公开赛'))
  await m.evaluate(() => window.scrollTo(0, 0))
  await m.waitForTimeout(160)
  await m.locator('[data-testid="schedule-simulate"]').click()
  await m.waitForSelector('[data-testid="whatif-drawer"]')
  await m.waitForTimeout(340)
  check(
    `mobile focus strip ${focusSimLabel} opens the What-If bottom sheet with live bracket constraint status`,
    norm(await m.locator('[data-testid="whatif-baseline"]').innerText()).includes('基准 · 正式') &&
      (await m.locator('[data-testid="constraint-status"]').getAttribute('data-mode')) === 'bracket' &&
      norm(await m.locator('[data-testid="constraint-mode-pill"]').innerText()).includes('已按 128 人签表实时校验') &&
      (await m.locator('[data-testid="whatif-drawer"]').innerText()).includes(whatIfTarget.nameZh),
  )
  await m.locator('[data-testid="whatif-drawer"] button[aria-label="关闭推演"]').click()
  await m.waitForTimeout(300)

  // ---- mobile What-If bottom sheet (quota/bracket constraints + conflict/fix flow)
  await m.locator('[data-testid="open-whatif"]').click()
  await m.waitForSelector('[data-testid="whatif-drawer"]')
  await m.waitForTimeout(360)
  const wfBox = await m.locator('[data-testid="whatif-drawer"] aside').boundingBox()
  const mWfBase = norm(await m.locator('[data-testid="whatif-baseline"]').innerText())
  check(
    `mobile 推演 opens as a bottom sheet (baseline 基准 · ${autoMode === 'official' ? '正式' : '预览'})`,
    !!wfBox && wfBox.width >= 380 && Math.abs(wfBox.y + wfBox.height - 844) <= 2 &&
      mWfBase.includes(`基准 · ${autoMode === 'official' ? '正式' : '预览'}`),
    JSON.stringify({ wfBox, base: mWfBase.slice(0, 80) }),
  )
  const mOpts = await m.locator('select[aria-label="选择赛事"] option').evaluateAll((els) => els.map((e) => e.value))
  check(
    'mobile what-if excludes discontinued columns from event options',
    mOpts.includes('current') && discSlugs.every((s) => !mOpts.includes(s)) && simSlugs.every((s) => mOpts.includes(s)),
    JSON.stringify({ mOpts, discSlugs }),
  )
  await pickPlayer(m, pname(p0))
  await m.selectOption('select[aria-label="选择赛事"]', 'current')
  await m.waitForTimeout(170)
  await m.locator('[data-testid="stage-option-champion"]').click()
  await m.waitForTimeout(140)
  await m.getByRole('button', { name: '添加假设' }).click()
  await m.waitForTimeout(440)
  const mWfText = norm(await m.locator('[data-testid="whatif-drawer"]').innerText())
  check(
    'mobile adding an assumption updates the drawer pill, impact card list and topbar badge (no overflow)',
    mWfText.includes('1 条假设') && (await m.locator('[data-testid="whatif-drawer-count"]').count()) === 1 &&
      (await m.locator('[data-testid="whatif-drawer"] ul li button').count()) >= 1 && mWfText.includes(pname(p0)) &&
      (await m.locator('[data-testid="whatif-count"]').count()) === 1 && norm(await m.locator('[data-testid="whatif-count"]').innerText()) === '1' &&
      !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
    mWfText.slice(0, 140),
  )
  if (zhao) {
    const zShort = shortName(zhao)
    const mHalfReason = `与${shortName(p0)}同在下半区，最多 1 人进决赛`
    await pickPlayer(m, pname(zhao))
    await m.selectOption('select[aria-label="选择赛事"]', 'current')
    await m.waitForTimeout(170)
    await m.locator('[data-testid="stage-option-runnerUp"]').click()
    await m.waitForTimeout(220)
    const mRunnerOpt = await m.locator('[data-testid="stage-option-runnerUp"]').evaluate((el) => ({ feasible: el.dataset.feasible, reason: el.dataset.reason }))
    const mReasonText = norm(await m.locator('[data-testid="stage-conflict-reason"]').innerText())
    check(
      `mobile conflict stage is dimmed with 1-line reason: ${mHalfReason}`,
      mRunnerOpt.feasible === 'false' && mRunnerOpt.reason === mHalfReason && mReasonText === mHalfReason,
      JSON.stringify({ mRunnerOpt, mReasonText }),
    )
    await m.getByRole('button', { name: '添加假设' }).click()
    await m.waitForTimeout(460)
    const mBanner = norm(await m.locator('[data-testid="conflict-banner"]').innerText())
    check(
      'mobile conflicting assumptions mark 当前组合不可行 with highlighted cards + one-click fix (no overflow)',
      (await m.locator('[data-testid="conflict-banner"]').isVisible()) &&
        mBanner.includes('当前组合不可行') && mBanner.includes(`与${zShort}同在下半区，最多 1 人进决赛`) &&
        (await m.locator('[data-testid="constraint-infeasible"]').isVisible()) &&
        (await m.locator('[data-testid="assumption-chip"][data-conflict="true"]').count()) === 2 &&
        (await m.locator(`[data-testid="impact-card-${zhao.id}"]`).getAttribute('data-conflict')) === 'true' &&
        (await m.locator(`[data-testid="fix-lower-${zhao.id}"]`).count()) === 1 &&
        !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
      mBanner.slice(0, 180),
    )
    await m.locator(`[data-testid="fix-lower-${zhao.id}"]`).click()
    await m.waitForTimeout(460)
    check(
      'mobile one-click 调至最高可行：4 强 resolves the conflict and restores a feasible combination',
      (await m.locator('[data-testid="conflict-banner"]').count()) === 0 &&
        (await m.locator('[data-testid="whatif-result-section"]').getAttribute('data-feasible')) === 'true' &&
        norm(await m.locator('[data-testid="assumption-chip"]', { hasText: pname(zhao) }).innerText()).includes('四强'),
    )
  }
  await m.locator('[data-testid="whatif-drawer"] button[aria-label="关闭推演"]').click()
  await m.waitForTimeout(320)
  await m.locator('[data-testid="bottom-tab-rankings"]').click()
  await m.waitForTimeout(260)
  const mBadgeCount = zhao ? '2' : '1'
  check(
    `closing the sheet keeps the assumptions as a topbar 推演 badge (count ${mBadgeCount})`,
    (await m.locator('[data-testid="whatif-drawer"]').count()) === 0 && norm(await m.locator('[data-testid="whatif-count"]').innerText()) === mBadgeCount,
  )
  await m.locator('[data-testid="next-strip-simulate"]').click()
  await m.waitForSelector('[data-testid="whatif-drawer"]')
  await m.waitForTimeout(340)
  check(
    'mobile next-stop micro strip 推演 reopens the sheet with the existing assumptions',
    (await m.locator('[data-testid="whatif-drawer-count"]').count()) === 1 &&
      norm(await m.locator('[data-testid="whatif-drawer-count"]').innerText()).includes(`${mBadgeCount} 条假设`) &&
      (await m.locator('[data-testid="whatif-drawer"] ul li button').count()) >= 1,
  )
  await m.getByRole('button', { name: '清空全部假设' }).click()
  await m.waitForTimeout(300)
  check(
    'mobile 清空全部假设 clears badge, pill and impact list',
    (await m.locator('[data-testid="whatif-count"]').count()) === 0 && (await m.locator('[data-testid="whatif-drawer-count"]').count()) === 0 &&
      (await m.locator('[data-testid="whatif-drawer"] ul li button').count()) === 0,
  )
  await m.locator('[data-testid="whatif-drawer"] button[aria-label="关闭推演"]').click()
  await m.waitForTimeout(300)
  check('mobile 关闭推演 dismisses the bottom sheet (no overflow)', (await m.locator('[data-testid="whatif-drawer"]').count()) === 0 && !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)))

  // ---- mobile data status modal (bottom sheet) + refresh
  await m.locator('[data-testid="status-pill"]').click()
  await m.waitForSelector('[data-testid="status-modal"]')
  await m.waitForTimeout(340)
  const smBox = await m.locator('[data-testid="status-modal"] .anim-sheet').boundingBox()
  const mStatusText = norm(await m.locator('[data-testid="status-modal"]').innerText())
  check(
    'mobile status pill opens 数据状态 as a bottom sheet with groups, 双口径恒等 and plain-language copy (no overflow)',
    !!smBox && smBox.width >= 380 && Math.abs(smBox.y + smBox.height - 844) <= 2 &&
      mStatusText.includes('两种口径，一句话看懂') && mStatusText.includes('£0 对账通过') && mStatusText.includes('双口径恒等 ✓') &&
      mStatusText.includes(`${g.all.ok}/${g.all.checked}`) && !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
    JSON.stringify({ smBox, text: mStatusText.slice(0, 100) }),
  )
  await m.locator('[data-testid="refresh-data"]').click()
  await m.waitForTimeout(1100)
  const mToast = norm(await m.locator('body').innerText())
  check(
    'mobile 刷新数据 inside modal bypasses cache (?t=) and reports snapshot time',
    bustedM.length >= 1 && mToast.includes('数据已刷新') && mToast.includes('快照') && /刷新数据/.test(norm(await m.locator('[data-testid="refresh-data"]').innerText())),
    `busted=${bustedM.length}`,
  )
  await m.locator('[data-testid="status-modal"] button[aria-label="关闭"]').click()
  await m.waitForTimeout(300)
  check('mobile 关闭 dismisses status modal', (await m.locator('[data-testid="status-modal"]').count()) === 0)

  // ---- mobile player drawer bottom sheet + quick simulate handoff
  await m.locator('[data-testid="bottom-tab-rankings"]').click()
  await m.waitForSelector('[data-testid="rankings-list"] .rank-row')
  await m.waitForTimeout(260)
  await m.locator('[data-testid="rankings-list"] .rank-row').first().click()
  await m.waitForSelector('[data-testid="player-drawer"]')
  await m.waitForTimeout(360)
  const pBox = await m.locator('[data-testid="player-drawer"] aside').boundingBox()
  const mDrawerText = norm(await m.locator('[data-testid="player-drawer"]').innerText())
  check(
    'mobile player row opens a bottom-sheet drawer (bridge, stats, honour dots, deductions, timeline, quick simulate)',
    !!pBox && pBox.width >= 380 && Math.abs(pBox.y + pBox.height - 844) <= 2 &&
      mDrawerText.includes('官方 → 预览') && mDrawerText.includes('快速推演该球员') && mDrawerText.includes('三大赛荣誉') &&
      mDrawerText.includes('未来逐站待扣清单') && mDrawerText.includes('扣分时间轴') && mDrawerText.includes('单赛季积分构成') &&
      (await m.locator('[data-testid="drawer-honours"] .gs-dot-wrap').count()) === (p0Honour ? 3 : 0) &&
      !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
    JSON.stringify({ pBox, text: mDrawerText.slice(0, 100) }),
  )
  await m.locator('[data-testid="drawer-simulate"]').click()
  await m.waitForSelector('[data-testid="whatif-drawer"]')
  await m.waitForTimeout(340)
  const mSeedText = norm(await m.locator('[data-testid="whatif-drawer"]').innerText())
  check(
    'mobile 快速推演该球员 opens What-If bottom sheet pre-seeded with that player',
    (await m.locator('[data-testid="player-drawer"]').count()) === 0 && mSeedText.includes(pname(p0)) &&
      (await m.locator('[data-testid="whatif-player-input"]').count()) === 0 &&
      (await m.locator('[data-testid="whatif-drawer"] button[aria-label="更换球员"]').count()) === 1,
    mSeedText.slice(0, 120),
  )
  await m.keyboard.press('Escape')
  await m.waitForTimeout(320)
  check(
    'mobile Escape closes What-If sheet; rankings remain usable with no overflow',
    (await m.locator('[data-testid="whatif-drawer"]').count()) === 0 &&
      (await m.locator('[data-testid="rankings-view"]').isVisible()) &&
      !(await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
  )
  const mSafe = await m.evaluate(() => ({
    bg: getComputedStyle(document.querySelector('.safe-top')).backgroundColor,
    theme: document.documentElement.getAttribute('data-theme'),
    bodyBg: getComputedStyle(document.body).backgroundColor,
  }))
  check(
    'mobile default light theme + iOS safe-area strip: cotton paper #F2EDE2, felt-green safe-top #0C4630',
    mSafe.theme === 'light' && mSafe.bodyBg === 'rgb(242, 237, 226)' && mSafe.bg === 'rgb(12, 70, 48)',
    JSON.stringify(mSafe),
  )
  await mctx.close()

  // ---- schedule v2 graceful fallback when data/matches.json is missing/empty
  {
    const { ctx: fctx, page: fp } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
    await fp.route('**/data/matches.json*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }))
    await fp.goto(BASE, { waitUntil: 'networkidle' })
    await fp.waitForSelector('[data-testid="schedule-agenda"]')
    await fp.waitForTimeout(320)
    check(
      'matches.json missing/empty degrades gracefully: 近期对阵 hidden, focus + station calendar still render, no overflow',
      (await fp.locator('[data-testid="matches-section"]').count()) === 0 &&
        (await fp.locator('[data-testid="schedule-focus"]').isVisible()) &&
        (await fp.locator('[data-testid="schedule-agenda"]').isVisible()) &&
        (await fp.locator('[data-testid="agenda-2560"]').count()) === 1 &&
        !(await fp.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
    )
    await fctx.close()
  }

  // ---- optional odds slot: only rendered when data/odds.json matches a fixture; never an empty placeholder
  {
    const { ctx: octx, page: op } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
    const sampleOdds = {
      schemaVersion: 1, generatedAtUtc: '2026-12-21T08:30:00Z', updatedAtUtc: '2026-12-21T08:30:00Z',
      provider: 'oddspapi', sportId: 24, enabled: true,
      attribution: 'OddsPapi sport 24 · 赛前参考 · 非实时', disclaimerZh: '赛前参考赔率，非实时。', noteZh: null,
      dailyLimit: 8, requestsUsedToday: 2,
      matches: matchesDoc.matches.slice(0, 2).map((m, i) => ({
        matchKey: m.matchKey, eventId: m.eventId, eventSlug: m.eventSlug,
        player1Id: m.player1.id, player2Id: m.player2.id,
        player1Odds: i === 0 ? 1.65 : 2.1, player2Odds: i === 0 ? 2.2 : 1.75,
        startUtc: m.scheduledUtc, fetchedAtUtc: '2026-12-21T08:30:00Z',
      })),
      outrights: [],
    }
    await op.route('**/data/odds.json*', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(sampleOdds) }))
    await op.goto(BASE, { waitUntil: 'networkidle' })
    await op.waitForSelector('[data-testid="match-row"]')
    await op.waitForTimeout(340)
    const slots = op.locator('[data-testid="match-odds"]')
    const slot0 = norm(await slots.first().innerText())
    check(
      'optional 赛前参考 odds slot renders only on matched rows: two equal columns 1.65 / 2.20 + 赛前参考 · 16:30 (no overflow)',
      (await slots.count()) === 2 && slot0.includes('1.65') && slot0.includes('2.20') &&
        slot0.includes('赛前参考 · 16:30') &&
        (await op.locator('[data-testid="match-row"]').first().getAttribute('data-match-id')) === matchesDoc.matches[0].id &&
        (await op.locator('[data-testid="match-row"]').nth(2).locator('[data-testid="match-odds"]').count()) === 0 &&
        !(await op.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)),
      slot0,
    )
    await op.locator('[data-testid="match-expand"]').click()
    await op.waitForTimeout(240)
    check(
      'expanding all fixtures keeps odds slots only on matched rows (rows without odds take zero space)',
      (await op.locator('[data-testid="match-row"]').count()) === matchCount && (await slots.count()) === 2,
    )
    await octx.close()
  }

  check('no console errors / page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
} finally {
  await browser.close()
}

console.log(`\n${passed} checks passed, ${failures.length} failed`)
if (failures.length) process.exit(1)
