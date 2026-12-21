#!/usr/bin/env node
/**
 * Lightweight browser smoke test for the built site (or dev server).
 *
 *   npm run build && npm run preview -- --host 127.0.0.1 --port 4173
 *   npm run smoke                      # default BASE_URL=http://127.0.0.1:4173/
 *
 * Expectations are derived from the current data/*.json snapshot (players, final
 * in progress or finished, cut-line gaps …), so the checks stay valid as the
 * pipeline refreshes data.  Requires a local Chrome/Chromium (playwright-core
 * uses channel "chrome" by default, override with CHROME_CHANNEL=msedge).
 * No browser is downloaded.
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
const invDoc = JSON.parse(fs.readFileSync(path.join(READ_DIR, 'invitationals.json'), 'utf-8'))

const gbp = (n) => '£' + Math.round(n).toLocaleString('en-US')
const sgbp = (n) => (n > 0 ? '+' : '-') + '£' + Math.abs(Math.round(n)).toLocaleString('en-US')
const pname = (p) => p.nameZh || p.nameEn
const norm = (s) => s.replace(/\s+/g, ' ')

// ---- dual-mode helpers (mirror src/App.tsx + RankingsView)
const ceDoc = rankings.currentEvent
const autoMode = ceDoc?.inProgress ? 'temporary' : 'official'
const baseTotal = (p, mode) => (mode === 'official' ? (p.officialTotal ?? p.liveTotal) : p.liveTotal)
const baseRank = (p, mode) => (mode === 'official' ? (p.officialRank ?? p.provisionalRank) : p.provisionalRank)
const defShown = (p, mode) => (mode === 'official' ? p.defendingTotal + (p.activeDefending ?? 0) : p.defendingTotal)
const topOf = (mode, list = rankings.players) =>
  [...list].sort((a, b) => baseRank(a, mode) - baseRank(b, mode) || pname(a).localeCompare(pname(b), 'zh-Hans-CN'))[0]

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
  await page.waitForTimeout(250)
  await page.locator('div.absolute button', { hasText: name }).first().click()
}

try {
  // ------------------------------------------------------------------ desktop
  const { ctx, page } = await newPage({ width: 1440, height: 900 })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('table tbody tr')

  const rows = page.locator('table tbody tr')
  check(`rankings table renders all ${rankings.players.length} players`, (await rows.count()) === rankings.players.length)

  // ---- dual-window toggle: automatic default (official unless a ranking event is live)
  const modeBarText = norm(await page.locator('[data-testid="rank-mode-bar"]').innerText())
  const activeModeBtn = await page.locator('[data-testid="rank-mode-bar"] [data-active="true"]').getAttribute('data-testid')
  check(
    `default mode follows the current window: ${autoMode} (${autoMode === 'official' ? '无排名赛进行中' : '排名赛进行中'})`,
    activeModeBtn === `mode-${autoMode}` && modeBarText.includes(autoMode === 'official' ? '当前正式' : '下站临时'),
    `active=${activeModeBtn} bar=${modeBarText.slice(0, 120)}`,
  )
  const modeHelp = await page.locator('[data-testid="mode-help"]').getAttribute('title')
  check('mode ? tooltip explains T31 vs T35 in plain words', (modeHelp || '').includes('template=31') && (modeHelp || '').includes('template=35') && (modeHelp || '').includes('德国赛'), (modeHelp || '').slice(0, 80))

  const p0 = topOf(autoMode)
  const firstRow = norm(await rows.first().innerText())
  check(
    `top row is ${pname(p0)} with ${gbp(baseTotal(p0, autoMode))} / ${gbp(defShown(p0, autoMode))} / ${gbp(p0.floorTotal)} (${autoMode})`,
    firstRow.includes(pname(p0)) && firstRow.includes(gbp(baseTotal(p0, autoMode))) && firstRow.includes(gbp(defShown(p0, autoMode))) && firstRow.includes(gbp(p0.floorTotal)),
    firstRow,
  )

  if (autoMode === 'official') {
    const kyren = rankings.players.find((p) => p.id === 39)
    if (kyren) {
      const row = norm(await page.locator('table tbody tr', { hasText: pname(kyren) }).first().innerText())
      check(
        `当前正式: ${pname(kyren)} shows official ${gbp(kyren.officialTotal)} (未扣 GM25 ${gbp(kyren.activeDefending)}) and 开打后→${gbp(kyren.liveTotal)}`,
        row.includes(gbp(kyren.officialTotal)) && row.includes('开打后→' + gbp(kyren.liveTotal)) && row.includes(gbp(defShown(kyren, 'official'))),
        row,
      )
    }
    const ding = rankings.players.find((p) => p.id === 224)
    if (ding) {
      const row = norm(await page.locator('table tbody tr', { hasText: pname(ding) }).first().innerText())
      check(
        `当前正式: ${pname(ding)} shows official ${gbp(ding.officialTotal)} (未加 GM27 ${gbp(ding.activeLocked)}) and 开打后→${gbp(ding.liveTotal)}`,
        row.includes(gbp(ding.officialTotal)) && row.includes('下一站已计 ' + gbp(ding.activeLocked)) && row.includes('开打后→' + gbp(ding.liveTotal)),
        row,
      )
    }
  }

  check('status strip shows reconciliation OK', (await page.locator('main').innerText()).includes('全部通过'))
  check('brand header shows WST-style subtitle', (await page.locator('header').innerText()).includes('LIVE RANKINGS · POINTS TO DEFEND'))

  // T35 active column banner (in-progress event, or the next stop already settled in T35)
  if (ceDoc) {
    const banner = norm(await page.locator('section[aria-label="当前活跃站"]').innerText())
    check(
      `active-event banner shows ${ceDoc.inProgress ? '进行中' : '下一站'} · ${ceDoc.nameZh}`,
      banner.includes(ceDoc.inProgress ? '进行中' : '下一站') && banner.includes(ceDoc.nameZh),
      banner.slice(0, 140),
    )
  }

  // search: pinyin initials + Chinese (based on players present in the snapshot)
  const wu = rankings.players.find((p) => p.id === 2469)
  if (wu) {
    await page.fill('input[aria-label="搜索球员"]', 'wyz')
    await page.waitForTimeout(200)
    check('search "wyz" (pinyin initials) finds 吴宜泽', (await rows.count()) === 1 && (await rows.first().innerText()).includes('吴宜泽'))
    await page.fill('input[aria-label="搜索球员"]', '')
    await page.waitForTimeout(120)
  }
  const trump = rankings.players.find((p) => p.id === 12)
  if (trump) {
    await page.fill('input[aria-label="搜索球员"]', '特鲁姆普')
    await page.waitForTimeout(200)
    check('search 中文 "特鲁姆普" finds Judd Trump', (await rows.first().innerText()).includes('Judd Trump'))
    await page.fill('input[aria-label="搜索球员"]', '')
    await page.waitForTimeout(120)
  }

  // sort by defending points desc (mode-aware total)
  const maxDef = [...rankings.players].sort((a, b) => defShown(b, autoMode) - defShown(a, autoMode) || baseRank(a, autoMode) - baseRank(b, autoMode))[0]
  await page.getByRole('button', { name: '未来待扣' }).first().click()
  await page.waitForTimeout(200)
  const sortedFirst = norm(await rows.first().innerText())
  check(`sort by 待扣最多 puts ${pname(maxDef)} (${gbp(defShown(maxDef, autoMode))}) first`, sortedFirst.includes(pname(maxDef)) && sortedFirst.includes(gbp(defShown(maxDef, autoMode))), sortedFirst)
  // restore rank order for subsequent checks (exact header button; top nav also contains 排名)
  await page.locator('table thead button').filter({ hasText: '排名' }).first().click()
  await page.waitForTimeout(200)

  // player drawer
  await page.locator('table tbody tr', { hasText: pname(p0) }).first().click()
  await page.waitForSelector('[role="dialog"]')
  const drawerText = await page.locator('[role="dialog"]').innerText()
  check('drawer shows two-year formula, checklist and timeline', drawerText.includes('赛季末底盘') && drawerText.includes('未来逐站待扣清单') && drawerText.includes('扣分时间轴'))
  if (autoMode === 'official') {
    const note = page.locator('[data-testid="drawer-mode-note"]')
    check('drawer notes the official-mode hint (template=31 → 临时 bridge)', (await note.count()) === 1 && norm(await note.innerText()).includes('template=31') && norm(await note.innerText()).includes('临时'), (await note.count()) ? norm(await note.innerText()).slice(0, 100) : 'missing')
  }
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)

  // ---- manual toggle + localStorage persistence + 跟随当前窗口
  await page.locator('[data-testid="mode-temporary"]').click()
  await page.waitForTimeout(250)
  const tTop = topOf('temporary')
  const tempRow = norm(await rows.first().innerText())
  check(
    `switching to 下站临时 shows temporary totals (${pname(tTop)} ${gbp(tTop.liveTotal)} / 待扣 ${gbp(tTop.defendingTotal)})`,
    tempRow.includes(pname(tTop)) && tempRow.includes(gbp(tTop.liveTotal)) && tempRow.includes(gbp(tTop.defendingTotal)) &&
      (await page.locator('[data-testid="mode-temporary"]').getAttribute('data-active')) === 'true',
    tempRow,
  )
  check(
    'manual choice reveals 跟随当前窗口 + mode description switches to template=35',
    (await page.locator('[data-testid="mode-follow"]').count()) === 1 &&
      norm(await page.locator('[data-testid="mode-desc"]').innerText()).includes('template=35'),
  )
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForSelector('table tbody tr')
  check(
    'manual mode persists across reload (localStorage)',
    (await page.locator('[data-testid="mode-temporary"]').getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="mode-follow"]').count()) === 1,
  )
  await page.locator('[data-testid="mode-follow"]').click()
  await page.waitForTimeout(250)
  check(
    `跟随当前窗口 restores the automatic mode (${autoMode})`,
    (await page.locator(`[data-testid="mode-${autoMode}"]`).getAttribute('data-active')) === 'true' &&
      (await page.locator('[data-testid="mode-follow"]').count()) === 0,
  )

  // matrix: node slider to season end == template 42
  await page.getByRole('button', { name: '待扣矩阵', exact: true }).click()
  await page.waitForTimeout(300)
  if (ceDoc) {
    const activeNote = norm(await page.locator('[data-testid="active-event-note"]').innerText())
    const matHead = norm(await page.locator('table thead').first().innerText())
    check(
      `matrix marks ${ceDoc.nameZh} active and keeps ${rankings.events.length} pending columns`,
      activeNote.includes(ceDoc.nameZh) && activeNote.includes(`${rankings.events.length} 站`) &&
        rankings.events.every((e) => matHead.includes(e.shortZh)),
      activeNote.slice(0, 140),
    )
    check('matrix first pending column is badged 下一待扣 (no conflict with the 下一站 banner)', matHead.includes('下一待扣'))

    const matInfo = await page.evaluate(() => {
      const table = document.querySelector('[data-testid="matrix-table"]')
      const ths = [...table.querySelectorAll('thead th[data-col]')]
      return {
        cols: ths.map((th) => th.dataset.col),
        first: ths[0]?.innerText || '',
        scopeText: [...document.querySelectorAll('main .segmented button')].map((b) => b.innerText).join(' | '),
      }
    })
    if (autoMode === 'official') {
      const ed = ceDoc.deductedFrom
      check(
        `当前正式 matrix re-includes ${ceDoc.nameZh} as first column (${rankings.events.length + 1} 站) labelled 下一待扣`,
        matInfo.cols[0] === ceDoc.slug && matInfo.cols.length === rankings.events.length + 1 &&
          norm(matInfo.first).includes('下一待扣') && norm(matInfo.first).includes(`扣 ${ed ? `${ed.editionYear} ${ceDoc.shortZh}` : '—'}`) &&
          matInfo.scopeText.includes(`本赛季剩余（${rankings.events.length + 1} 站）`),
        JSON.stringify(matInfo).slice(0, 220),
      )
      check('当前正式 matrix active column shows 已含 N (T35 guarantees not yet in T31)', /已含 \d+/.test(norm(matInfo.first)), norm(matInfo.first).replace(/\n/g, ' ').slice(0, 120))
      const wuT = rankings.players.find((p) => p.id === 2469) || tTop
      await page.locator('[data-testid="node-chip-1"]').click()
      await page.waitForTimeout(280)
      const rowText = norm(await page.locator('table tbody tr', { hasText: pname(wuT) }).first().innerText())
      check(
        `当前正式 node 「德国后」 converges to temporary totals (${pname(wuT)} ${gbp(wuT.liveTotal)})`,
        rowText.includes(gbp(wuT.liveTotal)),
        rowText,
      )
      await page.locator('[data-testid="node-chip-0"]').click()
      await page.waitForTimeout(200)
    }
  }
  await page.getByRole('button', { name: '赛季末', exact: true }).click()
  await page.waitForTimeout(250)
  check('matrix node 赛季末 matches template=42 at £0', (await page.locator('main').innerText()).includes('与 template=42 赛季末底盘 £0 误差一致'))
  await page.getByRole('tab', { name: /下一赛季初/ }).click()
  await page.waitForTimeout(250)
  const nextHead = norm(await page.locator('table thead').innerText())
  check(
    'next-season matrix lists its historical columns (incl. discontinued)',
    rankings.nextSeason.events.every((e) => nextHead.includes(e.shortZh || e.nameZh)),
    nextHead.slice(0, 140),
  )
  const nsDisc = rankings.nextSeason.events.filter((e) => e.discontinued)
  if (nsDisc.length > 0) {
    check(
      `next-season matrix flags ${nsDisc.length} discontinued column(s) as 停办 · 纯扣无补`,
      nextHead.includes('停办 · 纯扣无补') && nsDisc.every((e) => nextHead.includes(e.shortZh)) && nsDisc.every((e) => nextHead.includes('~')),
      nsDisc.map((e) => `${e.shortZh}@${e.cutoffDate}`).join(' '),
    )
  }
  const nsRen = rankings.nextSeason.events.filter((e) => e.renamed && e.status === 'unmatched')
  if (nsRen.length > 0) {
    check(
      `next-season matrix flags ${nsRen.length} renamed column(s) as 更名续办（…） instead of 停办`,
      nsRen.every((e) => e.badgeZh && e.badgeZh.startsWith('更名续办（') && nextHead.includes(e.badgeZh) && nextHead.includes(e.shortZh)),
      nsRen.map((e) => `${e.shortZh}:${e.badgeZh}`).join(' '),
    )
  }

  // what-if: official baseline first, then temporary legacy math
  await page.getByRole('button', { name: '情景模拟', exact: true }).click()
  await page.waitForTimeout(250)
  const wfBase = norm(await page.locator('[data-testid="whatif-baseline"]').innerText())
  check(
    'what-if labels its baseline under 当前正式 (T31)',
    wfBase.includes('当前正式（T31）') && (ceDoc ? wfBase.includes(ceDoc.nameZh) : true),
    wfBase.slice(0, 140),
  )
  const firstOptLabel = norm(await page.locator('select[aria-label="选择赛事"] option').first().innerText())
  check('what-if active option is labelled 下一待扣 · 正式口径未结算 under official mode', firstOptLabel.includes('下一待扣') && firstOptLabel.includes(ceDoc?.nameZh || ''), firstOptLabel)
  if (autoMode === 'official' && ceDoc) {
    const champ = ceDoc.prizeTable?.find((st) => st.key === 'champion')?.points ?? 0
    const ding = rankings.players.find((p) => p.id === 224 && p.activeLocked > 0) || rankings.players.find((p) => p.activeLocked > 0)
    if (ding && champ > 0) {
      const dingName = pname(ding)
      const expLive = (ding.officialTotal ?? ding.liveTotal) + champ - ding.activeDefending
      const expFloor = ding.floorTotal + champ - ding.activeLocked
      check(
        `what-if official win math equals temporary final (${dingName}: live ${gbp(expLive)} = temp ${gbp(ding.liveTotal + champ - ding.activeLocked)}, floor ${gbp(expFloor)})`,
        expLive === ding.liveTotal + champ - ding.activeLocked,
      )
      await pickPlayer(page, dingName)
      await page.selectOption('select[aria-label="选择赛事"]', 'current')
      await page.waitForTimeout(150)
      await page.selectOption('select[aria-label="选择预计成绩"]', 'champion')
      await page.getByRole('button', { name: '添加假设' }).click()
      await page.waitForTimeout(400)
      const row = norm(await page.locator('main table tbody tr', { hasText: dingName }).first().innerText())
      check(
        `当前正式 what-if ${dingName} wins: official ${gbp(expLive)} & floor ${gbp(expFloor)}`,
        row.includes(gbp(expLive)) && row.includes(gbp(expFloor)) && row.includes(sgbp(champ - ding.activeDefending)) && row.includes(sgbp(champ - ding.activeLocked)),
        row,
      )
      await page.getByRole('button', { name: '清空全部假设' }).click()
      await page.waitForTimeout(250)
    }
  }

  // switch to temporary for the legacy T35 what-if checks
  await page.locator('[data-testid="mode-temporary"]').click()
  await page.waitForTimeout(250)
  check(
    'what-if baseline switches to 下站临时（T35）',
    norm(await page.locator('[data-testid="whatif-baseline"]').innerText()).includes('下站临时（T35）'),
  )
  const whatIfOpts = await page.locator('select[aria-label="选择赛事"] option').evaluateAll((els) => els.map((e) => e.value))
  const discSlugs = rankings.events.filter((e) => e.discontinued).map((e) => e.slug)
  check(
    'what-if event options include current + matched events, never discontinued columns',
    whatIfOpts.includes('current') &&
      rankings.events.filter((e) => !e.discontinued && (e.status ?? 'upcoming') === 'upcoming' && (e.prizeTable?.length ?? 0) > 0).every((e) => whatIfOpts.includes(e.slug)) &&
      discSlugs.every((s) => !whatIfOpts.includes(s)),
    JSON.stringify({ whatIfOpts, discSlugs }),
  )
  if (ceDoc) {
    const champ = ceDoc.prizeTable?.find((st) => st.key === 'champion')?.points ?? 0
    const countedPlayers = rankings.players.filter((p) => (p.currentEvent.points ?? 0) > 0)
    const pick = countedPlayers.find((p) => p.id === 224) || countedPlayers[0]
    if (pick && champ > 0) {
      const pickName = pname(pick)
      const countedPts = pick.currentEvent.points ?? 0
      const expDelta = champ - countedPts
      await pickPlayer(page, pickName)
      await page.selectOption('select[aria-label="选择赛事"]', 'current')
      await page.waitForTimeout(150)
      await page.selectOption('select[aria-label="选择预计成绩"]', 'champion')
      await page.getByRole('button', { name: '添加假设' }).click()
      await page.waitForTimeout(400)
      const row = norm(await page.locator('main table tbody tr', { hasText: pickName }).first().innerText())
      check(
        `what-if ${pickName} wins ${ceDoc.nameZh} (T35 active, ${gbp(countedPts)} already counted): live & floor ${sgbp(expDelta)}`,
        row.includes(gbp(pick.liveTotal + expDelta)) &&
          row.includes(gbp(pick.floorTotal + expDelta)) &&
          row.includes(sgbp(expDelta)),
        row,
      )
      await page.getByRole('button', { name: '清空全部假设' }).click()
      await page.waitForTimeout(250)
    }
  }

  // what-if: remaining event with a locked guarantee (only exists once a future event's qualifying is done)
  const lockedIdx = rankings.events.findIndex((e, i) => rankings.players.some((p) => (p.locked[i]?.points ?? 0) > 0))
  if (lockedIdx >= 0) {
    const ev = rankings.events[lockedIdx]
    const champ = ev.prizeTable?.find((st) => st.key === 'champion')?.points ?? 0
    const lockedPlayers = rankings.players.filter((p) => (p.locked[lockedIdx]?.points ?? 0) > 0)
    const pick = lockedPlayers.find((p) => p.id === 224) || lockedPlayers[0]
    if (pick && champ > 0) {
      const pickName = pname(pick)
      await pickPlayer(page, pickName)
      await page.selectOption('select[aria-label="选择赛事"]', ev.slug)
      await page.waitForTimeout(150)
      await page.selectOption('select[aria-label="选择预计成绩"]', 'champion')
      await page.getByRole('button', { name: '添加假设' }).click()
      await page.waitForTimeout(400)
      const row = norm(await page.locator('main table tbody tr', { hasText: pickName }).first().innerText())
      const locked = pick.locked[lockedIdx].points
      const def = pick.defending[lockedIdx]?.points ?? 0
      const expLiveDelta = champ - def
      const expFloorDelta = champ - locked
      check(
        `what-if ${pickName} wins ${ev.nameZh} (locked ${gbp(locked)} counted once): live ${sgbp(expLiveDelta)} & floor ${sgbp(expFloorDelta)}`,
        row.includes(gbp(pick.liveTotal + expLiveDelta)) &&
          row.includes(gbp(pick.floorTotal + expFloorDelta)) &&
          row.includes(sgbp(expLiveDelta)) &&
          row.includes(sgbp(expFloorDelta)),
        row,
      )
      await page.getByRole('button', { name: '清空全部假设' }).click()
      await page.waitForTimeout(250)
    }
  }

  // what-if: in-progress final (or manual fallback using the default active-event option)
  const pm = rankings.currentEvent?.pendingMatches?.[0]
  if (pm && meta.reconciliation.ok) {
    const side = pm.player1.id === p0.id || pm.player2.id === p0.id ? (pm.player1.id === p0.id ? 'player1' : 'player2') : 'player2'
    const other = side === 'player1' ? 'player2' : 'player1'
    const win = rankings.players.find((p) => p.id === pm[side].id)
    const lose = rankings.players.find((p) => p.id === pm[other].id)
    const delta = pm.winDelta[side]
    const btn = page.locator('button', { hasText: pm[side].nameZh || pm[side].nameEn }).filter({ hasText: `夺冠 +${gbp(delta)}` }).first()
    check(`what-if shows final option "夺冠 +${gbp(delta)}" (difference only)`, (await btn.count()) > 0)
    if ((await btn.count()) > 0) {
      await btn.click()
      await page.waitForTimeout(350)
      const row = norm(await page.locator('main table tbody tr', { hasText: pname(win) }).first().innerText())
      const expLive = win.liveTotal + delta
      const expFloor = win.floorTotal + delta
      check(
        `what-if ${pname(win)} wins adds only ${sgbp(delta)}: live ${gbp(expLive)} & floor ${gbp(expFloor)}`,
        row.includes(gbp(expLive)) && row.includes(gbp(expFloor)) && row.includes(sgbp(delta)),
        row,
      )
      const rowAll = await page.locator('main').innerText()
      check(`what-if ${pname(lose)} keeps guaranteed money (no delta row)`, !rowAll.includes(`${pname(lose)}`) || !norm(rowAll).includes(`${gbp(lose.liveTotal)} ${gbp(lose.liveTotal)} ${sgbp(delta)}`))
    }
  } else {
    console.log('  --  no undecided final in this snapshot; exercising the default manual what-if instead')
    await pickPlayer(page, pname(tTop))
    await page.getByRole('button', { name: '添加假设' }).click()
    await page.waitForTimeout(350)
    const row = norm(await page.locator('main table tbody tr', { hasText: pname(tTop) }).first().innerText())
    const champ = ceDoc?.prizeTable?.find((s) => s.key === 'champion')?.points ?? 0
    const counted = tTop.currentEvent?.points ?? 0
    check(
      `manual what-if default event = active T35 event (${ceDoc?.nameZh}): live & floor +${gbp(champ - counted)}`,
      row.includes(gbp(tTop.liveTotal + champ - counted)) && row.includes(gbp(tTop.floorTotal + champ - counted)),
      row,
    )
  }
  // restore automatic mode
  const followBtn = page.locator('[data-testid="mode-follow"]')
  if ((await followBtn.count()) > 0) {
    await followBtn.click()
    await page.waitForTimeout(200)
  }

  // one-year list
  await page.getByRole('button', { name: '单赛季榜', exact: true }).click()
  await page.waitForTimeout(250)
  const oy = await page.locator('main').innerText()
  const gap = oneYear.cutLines.wgp.gap
  check(
    'one-year view shows three cut lines & WGP edge gap',
    oy.includes('巡回锦标赛资格线（前 12）') && oy.includes('球员锦标赛资格线（前 16）') && oy.includes('世界大奖赛资格线（前 32）') && oy.includes(gbp(gap)),
  )

  // schedule isolation
  await page.getByRole('button', { name: '赛程', exact: true }).click()
  await page.waitForTimeout(250)
  const sch = await page.locator('main').innerText()
  check('schedule tags invitationals as 不计/不扣积分', sch.includes('邀请赛 · 不计/不扣积分') && sch.includes('德国大师赛'))
  check('schedule has a finished section (Scottish Open right after its final)', sch.includes('已完赛') && sch.includes('苏格兰公开赛'))
  if (ceDoc && !ceDoc.inProgress) {
    check(`schedule highlights ${ceDoc.nameZh} as the next ranking stop (下一站)`, sch.includes('下一站') && sch.includes(ceDoc.nameZh))
  }

  // ---- schedule / invitational share one entry via segmented control
  check('schedule & invitational share a segmented control', await page.locator('[data-testid="schedule-inv-segmented"]').isVisible())
  await page.locator('[data-testid="subtab-invitational"]').click()
  await page.waitForTimeout(350)
  check('invitational view is routable (#invitational)', (await page.evaluate(() => location.hash)) === '#invitational')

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
          winnerIcons: el.querySelectorAll('[aria-label="胜者"]').length,
        }))
      : []
    const gs = [...document.querySelectorAll('[data-testid^="gs-player-"]')].map((el) => ({ id: el.dataset.testid, status: el.dataset.status, text: el.innerText }))
    return {
      disclaimer: byT('inv-disclaimer')?.innerText || '',
      errorCount: document.querySelectorAll('[data-testid="inv-error"]').length,
      cards,
      bracketCards,
      bracketScrollW: bracket?.scrollWidth || 0,
      bracketClientW: bracket?.clientWidth || 0,
      joinCount: document.querySelectorAll('[data-testid="bracket-join"]').length,
      roundHead: byT('bracket-round-head')?.innerText || '',
      halves: {
        upper: byT('bracket-half-upper')?.innerText || '',
        lower: byT('bracket-half-lower')?.innerText || '',
      },
      gs,
      gsHist: byT('grand-slam-history')?.innerText || '',
      cl: byT('cl-stages')?.innerText || '',
      clSection: byT('championship-league-section')?.innerText || '',
      clCount: document.querySelectorAll('[data-testid^="cl-stage-"]').length,
      honours: byT('inv-honours')?.innerText || '',
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })
  const ukEv = invDoc.tripleCrown.events.find((e) => e.key === 'uk')
  const mastersEv = invDoc.tripleCrown.events.find((e) => e.key === 'masters')
  const worldEv = invDoc.tripleCrown.events.find((e) => e.key === 'world')
  check(
    'invitational zone declares 不计入世界排名积分 · 不参与扣分 and renders without parse error',
    invInfo.disclaimer.includes('不计入世界排名积分') && invInfo.disclaimer.includes('不参与扣分') && invInfo.errorCount === 0 && invInfo.disclaimer.includes('更新'),
    invInfo.disclaimer.slice(0, 100),
  )
  check(
    `triple-crown cards: UK done ${ukEv?.winner?.nameZh} ${ukEv?.score} ${ukEv?.runnerUp?.nameZh}; Masters £1,015,000/£350,000; World 2027`,
    invInfo.cards[0].includes('英锦赛') && invInfo.cards[0].includes(ukEv?.winner?.nameZh || '') && invInfo.cards[0].includes(ukEv?.score || '') && invInfo.cards[0].includes(ukEv?.runnerUp?.nameZh || '') &&
      invInfo.cards[1].includes('大师赛') && invInfo.cards[1].includes('£1,015,000') && invInfo.cards[1].includes('£350,000') &&
      invInfo.cards[2].includes('世锦赛') && invInfo.cards[2].includes('2027') && invInfo.cards[2].includes('吴宜泽'),
    JSON.stringify(invInfo.cards.map((c) => norm(c).slice(0, 70))),
  )
  const masterFieldCount = mastersEv?.fieldIds?.length ?? 16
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
    qfCards.every((c) => c.tbd === 'true' && c.status === 'pending' && c.flags === 0 && c.winnerIcons === 0 && c.confirmedRows === 0 && c.tbdRows === 2 &&
      c.text.includes('胜者') && c.text.includes('待定') && c.text.includes('北京时间') && c.text.includes('11 局 6 胜')) &&
      qfCards[0].text.includes('威尔逊 / 奥沙利文 胜者') && qfCards[0].text.includes('墨菲 / 艾伦 胜者') &&
      qfCards[1].text.includes('罗伯逊 / 韦克林 胜者') && qfCards[2].text.includes('赵心童 / 肖国栋 胜者') && qfCards[3].text.includes('吴宜泽 / 卡特 胜者'),
    JSON.stringify(qfCards.map((c) => [c.slot, c.tbd, c.flags, c.winnerIcons, c.confirmedRows, c.tbdRows, norm(c.text).slice(0, 90)])),
  )
  check(
    'Masters SF (2 cards) & Final (1 card) are structured TBD cards with Beijing time and 11/19-frame formats',
    sfCards.every((c) => c.tbd === 'true' && c.flags === 0 && c.tbdRows === 2 && c.text.includes('待定') && c.text.includes('胜者') && c.text.includes('北京时间') && c.text.includes('11 局 6 胜')) &&
      sfCards[0].text.includes('QF1 胜者') && sfCards[0].text.includes('QF2 胜者') && sfCards[1].text.includes('QF3 胜者') && sfCards[1].text.includes('QF4 胜者') &&
      fCards[0].tbd === 'true' && fCards[0].flags === 0 && fCards[0].tbdRows === 2 && fCards[0].text.includes('SF1 胜者') && fCards[0].text.includes('SF2 胜者') &&
      fCards[0].text.includes('19 局 10 胜') && fCards[0].text.includes('北京时间'),
    JSON.stringify([...sfCards, ...fCards].map((c) => [c.slot, c.tbd, c.flags, norm(c.text).slice(0, 80)])),
  )
  check(
    'Masters bracket renders 上半区 / 下半区 separators (upper has Wilson/O\'Sullivan half, lower has Wu Yize half)',
    invInfo.halves.upper.includes('上半区') && invInfo.halves.lower.includes('下半区') &&
      invInfo.halves.upper.includes('凯伦·威尔逊') && invInfo.halves.upper.includes('赵心童') === false &&
      invInfo.halves.lower.includes('吴宜泽') && invInfo.halves.lower.includes('常冰玉'),
    JSON.stringify({ u: norm(invInfo.halves.upper).slice(0, 70), l: norm(invInfo.halves.lower).slice(0, 70) }),
  )
  // desktop fits all 4 bracket columns (tree layout, no page overflow); mobile exercises the internal scroll
  check('Masters bracket fits or scrolls inside its card (no page overflow on desktop)', invInfo.bracketCards.length === 15 && !invInfo.overflow, JSON.stringify({ sw: invInfo.bracketScrollW, cw: invInfo.bracketClientW, overflow: invInfo.overflow }))
  const gsById = new Map(invInfo.gs.map((g) => [g.id, g]))
  const gsRonnie = gsById.get('gs-player-5')
  const gsKyren = gsById.get('gs-player-39')
  const gsZhao = gsById.get('gs-player-946')
  const gsAllen = gsById.get('gs-player-202')
  check(
    `Grand Slam lights: ${invInfo.gs.length} field players, O'Sullivan 满贯 23, Kyren/Zhao/Allen 差 1 冠听牌`,
    invInfo.gs.length === invDoc.tripleCrown.players.length &&
      gsRonnie?.status === 'grand_slam' && gsRonnie.text.includes('满贯') && gsRonnie.text.includes('23') &&
      gsKyren?.status === 'one_away' && gsKyren.text.includes('差 1 冠听牌') && (gsKyren.text.includes('只差英锦赛') || gsKyren.text.includes('缺英锦赛')) &&
      gsZhao?.status === 'one_away' && (gsZhao.text.includes('只差大师赛') || gsZhao.text.includes('缺大师赛')) &&
      gsAllen?.status === 'one_away' && (gsAllen.text.includes('只差世锦赛') || gsAllen.text.includes('缺世锦赛')),
    JSON.stringify([gsRonnie?.status, gsKyren?.text?.slice(0, 40), gsZhao?.text?.slice(0, 40), gsAllen?.text?.slice(0, 40)]),
  )
  check('Grand Slam history list shows 奥沙利文 23 / 亨德利 18 / 戴维斯 15', invInfo.gsHist.includes('奥沙利文') && invInfo.gsHist.includes('23') && invInfo.gsHist.includes('亨德利') && invInfo.gsHist.includes('史蒂夫·戴维斯'), norm(invInfo.gsHist).slice(0, 100))
  check(
    `Championship League stages ${invDoc.invitationals.championshipLeague.stages.length} (第 1 组 … 冠军组) tagged 不计积分`,
    invInfo.clCount === invDoc.invitationals.championshipLeague.stages.length && invInfo.cl.includes('第 1 组') && invInfo.cl.includes('冠军组') && invInfo.clSection.includes('不计积分'),
    `count=${invInfo.clCount}`,
  )
  check(
    'invitational honours show Shanghai Masters (Trump 11-6, £210,000) & Champion of Champions (Kyren 10-8, £150,000)',
    invInfo.honours.includes('上海大师赛') && invInfo.honours.includes('贾德·特鲁姆普') && invInfo.honours.includes('11-6') && invInfo.honours.includes('£210,000') &&
      invInfo.honours.includes('冠中冠') && invInfo.honours.includes('凯伦·威尔逊') && invInfo.honours.includes('10-8') && invInfo.honours.includes('£150,000'),
    norm(invInfo.honours).slice(0, 160),
  )
  // back to schedule via the segmented control
  await page.locator('[data-testid="subtab-schedule"]').click()
  await page.waitForTimeout(200)
  check('segmented control returns to schedule', (await page.locator('main').innerText()).includes('苏格兰公开赛'))

  // reconcile modal
  await page.getByRole('button', { name: /自动对账/ }).click()
  await page.waitForTimeout(250)
  const modal = await page.locator('[role="dialog"]').innerText()
  const g = meta.reconciliation.groups
  check(
    'reconcile modal lists Top 20 / Top 64 / all and overrides',
    modal.includes(`${g.top20.ok}/${g.top20.checked}`) && modal.includes(`${g.top64.ok}/${g.top64.checked}`) && modal.includes(`${g.all.ok}/${g.all.checked}`) && modal.includes('特例覆盖'),
  )
  await page.keyboard.press('Escape')

  // PWA manifest + icons (relative paths so GitHub Pages sub-paths work)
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

  // iOS PWA metas + safe-area strip keeps brand crimson in both themes (readable white status bar)
  const iosMeta = await page.evaluate(() => {
    const q = (n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute('content') || null
    const st = document.querySelector('.safe-top')
    return {
      capable: q('apple-mobile-web-app-capable'),
      title: q('apple-mobile-web-app-title'),
      statusBar: q('apple-mobile-web-app-status-bar-style'),
      format: q('format-detection'),
      safeBg: st ? getComputedStyle(st).backgroundColor : null,
      theme: document.documentElement.getAttribute('data-theme'),
    }
  })
  check(
    'iOS PWA metas set (capable / short title / status-bar-style / format-detection)',
    iosMeta.capable === 'yes' && iosMeta.title === '斯诺克排名' && iosMeta.statusBar === 'black-translucent' && iosMeta.format === 'telephone=no',
    JSON.stringify(iosMeta),
  )
  check('iOS safe-area strip is brand crimson #d30038 in dark theme', iosMeta.safeBg === 'rgb(211, 0, 56)' && iosMeta.theme === 'dark', JSON.stringify(iosMeta))
  await page.getByRole('button', { name: '切换深浅色主题' }).click()
  await page.waitForTimeout(250)
  const lightInfo = await page.evaluate(() => ({
    theme: document.documentElement.getAttribute('data-theme'),
    safeBg: getComputedStyle(document.querySelector('.safe-top')).backgroundColor,
  }))
  check('iOS safe-area strip stays crimson #d30038 in light (Cream) theme too', lightInfo.theme === 'light' && lightInfo.safeBg === 'rgb(211, 0, 56)', JSON.stringify(lightInfo))
  await page.getByRole('button', { name: '切换深浅色主题' }).click()
  await page.waitForTimeout(250)

  // footer disclaimer
  const footer = await page.locator('footer').innerText()
  check('footer keeps attribution & WST tribute disclaimer', footer.includes('Data source: snooker.org') && footer.includes('并非 WST 官方网站'))
  check('footer documents the dual-window toggle & isolated invitational zone', footer.includes('当前正式（template=31') && footer.includes('跟随当前窗口') && footer.includes('三大赛 / 邀请赛'))

  // no horizontal overflow on desktop
  check('desktop has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth))
  await ctx.close()

  // ------------------------------------------------------------------ mobile (390x844, iPhone-like)
  const { ctx: mctx, page: m } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
  const busted = []
  m.on('request', (r) => { if (r.url().includes('/data/') && r.url().includes('?t=')) busted.push(r.url()) })
  await m.goto(BASE, { waitUntil: 'networkidle' })
  await m.waitForSelector('ul li button')
  const n = rankings.players.length
  check('mobile uses card list (no wide table visible)', (await m.locator('table:visible').count()) === 0 && (await m.locator('ul li button').count()) === n)
  check('mobile rankings has no horizontal overflow', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))

  // mobile dual-mode: official default -> temporary -> follow auto
  const mCardOfficial = norm(await m.locator('ul li button').first().innerText())
  const topOfficial = topOf('official')
  check(
    `mobile defaults to 当前正式 (${pname(topOfficial)} ${gbp(topOfficial.officialTotal ?? topOfficial.liveTotal)})`,
    (await m.locator('[data-testid="mode-official"]').getAttribute('data-active')) === 'true' &&
      mCardOfficial.includes(pname(topOfficial)) && mCardOfficial.includes(gbp(topOfficial.officialTotal ?? topOfficial.liveTotal)),
    mCardOfficial.slice(0, 120),
  )
  await m.locator('[data-testid="mode-temporary"]').click()
  await m.waitForTimeout(280)
  const topTemp = topOf('temporary')
  const mCardTemp = norm(await m.locator('ul li button').first().innerText())
  check(
    `mobile toggle to 下站临时 updates cards (${pname(topTemp)} ${gbp(topTemp.liveTotal)} / 待扣 ${gbp(topTemp.defendingTotal)})`,
    mCardTemp.includes(pname(topTemp)) && mCardTemp.includes(gbp(topTemp.liveTotal)) && mCardTemp.includes(gbp(topTemp.defendingTotal)) &&
      (await m.locator('[data-testid="mode-temporary"]').getAttribute('data-active')) === 'true',
    mCardTemp.slice(0, 120),
  )
  await m.locator('[data-testid="mode-follow"]').click()
  await m.waitForTimeout(280)
  check(
    'mobile 跟随当前窗口 restores automatic official mode',
    (await m.locator('[data-testid="mode-official"]').getAttribute('data-active')) === 'true' && (await m.locator('[data-testid="mode-follow"]').count()) === 0,
  )
  check('mobile rankings still has no horizontal overflow after mode toggle', await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))

  // compact top bar + fixed bottom tab bar
  const topNavVisible = await m.locator('nav[aria-label="视图切换"]').isVisible()
  const bottomNav = m.locator('nav[aria-label="底部视图切换"]')
  const tabBtns = bottomNav.locator('button')
  const tabCount = await tabBtns.count()
  const tabHeight = (await tabBtns.first().boundingBox())?.height ?? 0
  const mobileTitle = (await m.locator('[data-testid="mobile-view-title"]').innerText()).trim()
  check(
    'mobile top bar is compact: icon + current-view title + search + refresh + theme (no 5 text tabs)',
    !topNavVisible && mobileTitle.includes('排名') &&
      (await m.locator('header button[aria-label="搜索球员"]').isVisible()) &&
      (await m.locator('header button[aria-label="刷新数据快照"]').isVisible()) &&
      (await m.locator('header button[aria-label="切换深浅色主题"]').isVisible()),
    `title=${mobileTitle}`,
  )
  check('mobile bottom tab bar stays at 5 tabs (>= 44px touch height)', tabCount === 5 && tabHeight >= 44, `count=${tabCount} h=${tabHeight}`)
  const bottomBox = await bottomNav.boundingBox()
  check('bottom tab bar is fixed to the bottom edge', !!bottomBox && Math.abs(bottomBox.y + bottomBox.height - 844) <= 1, JSON.stringify(bottomBox))
  const mainPb = await m.evaluate(() => parseFloat(getComputedStyle(document.querySelector('main')).paddingBottom))
  check('main reserves bottom padding for the fixed tab bar', mainPb >= 70, `pb=${mainPb}`)

  // manual refresh button: cache-busting (?t=) + snapshot time toast
  await m.locator('header button[aria-label="刷新数据快照"]').click()
  await m.waitForTimeout(900)
  const toastText = norm(await m.locator('body').innerText())
  check('manual refresh bypasses cache (?t=) and reports the snapshot time', busted.length >= 1 && toastText.includes('数据快照已刷新') && toastText.includes('快照时间'), `busted=${busted.length}`)

  // all 5 tabs reachable from the bottom bar, compact title follows, no page overflow
  for (const [view, label] of [['rankings', '实时排名'], ['matrix', '待扣矩阵'], ['whatif', '情景模拟'], ['oneyear', '单赛季榜'], ['schedule', '赛程']]) {
    await bottomNav.locator(`button[aria-label="${label}"]`).click()
    await m.waitForTimeout(240)
    const active = await bottomNav.locator('button[aria-current="page"]').getAttribute('aria-label')
    const title = (await m.locator('[data-testid="mobile-view-title"]').innerText()).trim()
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    check(`mobile tab ${label} reachable via bottom bar (title + no overflow)`, active === label && title === label && !overflow, `active=${active} title=${title} overflow=${overflow}`)
  }

  // ---- mobile invitational entry: 赛程 segmented control, bottom bar stays 5 with 赛程 highlighted
  await m.locator('[data-testid="subtab-invitational"]').click()
  await m.waitForTimeout(350)
  const mInv = await m.evaluate(() => {
    const byT = (t) => document.querySelector(`[data-testid="${t}"]`)
    const bracket = byT('masters-bracket')
    return {
      title: (byT('mobile-view-title')?.textContent || '').trim(),
      activeBottom: document.querySelector('nav[aria-label="底部视图切换"] button[aria-current="page"]')?.getAttribute('aria-label') || '',
      bottomCount: document.querySelectorAll('nav[aria-label="底部视图切换"] button').length,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
      bracketScrollW: bracket?.scrollWidth || 0,
      bracketClientW: bracket?.clientWidth || 0,
      disclaimer: byT('inv-disclaimer')?.innerText || '',
      gsCount: document.querySelectorAll('[data-testid^="gs-player-"]').length,
      bracketR1: (byT('bracket-match-R1-1')?.innerText || '').slice(0, 140),
      qfTbdClean: [...document.querySelectorAll('[data-slot^="QF"]')].filter((el) => el.dataset.tbd === 'true' && el.querySelectorAll('[style*="background-image"]').length === 0 && el.innerText.includes('胜者')).length,
      sfCount: document.querySelectorAll('[data-slot^="SF"]').length,
      finalCount: document.querySelectorAll('[data-slot="F1"]').length,
    }
  })
  check(
    'mobile reaches 三大赛 / 邀请赛 via 赛程 segmented control; bottom bar stays 5 tabs with 赛程 highlighted',
    mInv.title === '三大赛 / 邀请赛' && mInv.activeBottom === '赛程' && mInv.bottomCount === 5 &&
      mInv.disclaimer.includes('不计入世界排名积分') && mInv.gsCount === invDoc.tripleCrown.players.length,
    JSON.stringify({ title: mInv.title, active: mInv.activeBottom, count: mInv.bottomCount, gs: mInv.gsCount }),
  )
  check(
    'mobile invitational has no page overflow; Masters bracket scrolls inside its card (QF all TBD, 2 SF + 1 Final)',
    !mInv.overflow && mInv.bracketScrollW > mInv.bracketClientW && mInv.bracketR1.includes('凯伦·威尔逊') &&
      mInv.qfTbdClean === 4 && mInv.sfCount === 2 && mInv.finalCount === 1,
    JSON.stringify({ overflow: mInv.overflow, sw: mInv.bracketScrollW, cw: mInv.bracketClientW, qf: mInv.qfTbdClean, sf: mInv.sfCount, f: mInv.finalCount }),
  )

  // mobile inputs use >= 16px to avoid iOS focus zoom
  await bottomNav.locator('button[aria-label="实时排名"]').click()
  await m.waitForTimeout(240)
  const fs = await m.evaluate(() => {
    const el = document.querySelector('input[aria-label="搜索球员"]')
    return el ? parseFloat(getComputedStyle(el).fontSize) : 0
  })
  check('mobile input font-size >= 16px (prevents iOS zoom)', fs >= 16, `fontSize=${fs}`)

  // mobile rankings drawer
  await m.locator('ul li button', { hasText: pname(topOfficial) }).first().click()
  await m.waitForSelector('[role="dialog"]')
  check('mobile drawer opens', (await m.locator('[role="dialog"]').innerText()).includes('未来逐站待扣清单'))
  await m.keyboard.press('Escape')
  await m.waitForTimeout(200)

  // ---- mobile matrix: frozen columns, header clipping, badges, compact cells ----
  await bottomNav.locator('button[aria-label="待扣矩阵"]').click()
  await m.waitForTimeout(300)
  const mScroll = m.locator('[data-testid="matrix-scroll"]')
  await m.evaluate(() => window.scrollTo(0, 0))
  await mScroll.scrollIntoViewIfNeeded()
  await m.waitForTimeout(150)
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
    const clipped = evThs.filter((th) => th.scrollWidth > th.clientWidth + 1 || [...th.querySelectorAll('.th-deduct')].some((d) => d.scrollWidth > d.clientWidth + 1)).map((th) => th.dataset.col)
    const firstTwoFit = evThs.slice(0, 2).every((th) => {
      const r = th.getBoundingClientRect()
      return r.left >= 0 && r.right <= window.innerWidth + 1
    })
    const scrollBox = scroll.getBoundingClientRect()
    return {
      rankW, nameW, frozen: parseFloat(getComputedStyle(thRank).width) + parseFloat(getComputedStyle(thName).width),
      rankLeft: thRank.getBoundingClientRect().left, nameLeft: thName.getBoundingClientRect().left,
      rankRight: thRank.getBoundingClientRect().right, scrollEdge: scrollBox.left,
      thNameZ: thNameCs.zIndex, evZ, thNameBg: thNameCs.backgroundColor, thNameOpacity: thNameCs.opacity,
      tdZ: getComputedStyle(tdRank).zIndex, clipped, firstTwoFit, evCount: evThs.length,
      scrollW: scroll.scrollWidth, clientW: scroll.clientWidth,
      badge: table.querySelector('thead th[data-col]')?.innerText || '',
      headText: table.querySelector('thead')?.innerText || '',
      cols: evThs.map((th) => th.dataset.col),
      hasActiveMarker: !!table.querySelector('thead th[data-col][data-active-official="true"]'),
    }
  })
  check(
    'mobile matrix frozen columns tightened to ~132-152px (rank 36 + name 104)',
    !!mm && mm.frozen >= 130 && mm.frozen <= 155,
    JSON.stringify(mm && { frozen: mm.frozen, rankW: mm.rankW, nameW: mm.nameW }),
  )
  check(
    'mobile matrix sticky offsets agree: name column starts right after rank column at the scroll edge',
    !!mm && Math.abs(mm.rankLeft - mm.scrollEdge) <= 1 && Math.abs(mm.nameLeft - mm.rankRight) <= 1,
    JSON.stringify(mm && { rankLeft: mm.rankLeft, rankRight: mm.rankRight, nameLeft: mm.nameLeft, edge: mm.scrollEdge }),
  )
  check(
    'mobile matrix header stacking: frozen header z-index above normal header & body sticky cells, opaque bg',
    !!mm && Number(mm.thNameZ) > Number(mm.evZ) && Number(mm.evZ) > Number(mm.tdZ) && mm.thNameOpacity === '1' && /^rgb\(/.test(mm.thNameBg),
    JSON.stringify(mm && { thNameZ: mm.thNameZ, evZ: mm.evZ, tdZ: mm.tdZ, bg: mm.thNameBg }),
  )
  check('mobile matrix headers fit their cells (no clipped 2025 xxx text)', !!mm && mm.clipped.length === 0, JSON.stringify(mm && mm.clipped))
  check('mobile matrix shows at least 2 pending columns fully within 390px at scrollLeft=0', !!mm && mm.firstTwoFit && mm.evCount >= 2, JSON.stringify(mm && { evCount: mm.evCount, firstTwoFit: mm.firstTwoFit }))
  check('mobile matrix first column badge reads 下一待扣 (not 下一站)', !!mm && mm.badge.includes('下一待扣') && !mm.headText.includes('下一站'), (mm && mm.badge || '').replace(/\n/g, ' | ').slice(0, 80))
  if (autoMode === 'official' && ceDoc) {
    check(
      `mobile matrix 当前正式 first column = ${ceDoc.nameZh} 下一待扣 (${rankings.events.length + 1} columns incl. active)`,
      !!mm && mm.cols[0] === ceDoc.slug && mm.evCount === rankings.events.length + 1 && mm.hasActiveMarker && /已含 \d+/.test(norm(mm.badge)),
      JSON.stringify(mm && { cols: mm.cols, evCount: mm.evCount, hasActive: mm.hasActiveMarker, badge: norm(mm.badge).slice(0, 80) }),
    )
  }
  check('mobile matrix scroller can scroll horizontally', !!mm && mm.scrollW > mm.clientW, JSON.stringify(mm && { scrollW: mm.scrollW, clientW: mm.clientW }))

  // scroll right: the frozen header must stay opaque and cover scrolled event headers
  await mScroll.evaluate((el) => { el.scrollLeft = 180 })
  await m.waitForTimeout(250)
  const afterScroll = await m.evaluate(() => {
    const scroll = document.querySelector('[data-testid="matrix-scroll"]')
    const thName = scroll.querySelector('thead th[data-sticky="name"]')
    const box = thName.getBoundingClientRect()
    const hit = document.elementFromPoint(Math.max(2, box.right - 8), box.top + box.height / 2)
    return { scrollLeft: scroll.scrollLeft, covered: !!hit && (hit === thName || thName.contains(hit)) }
  })
  check('mobile matrix after horizontal scroll: sticky header cell stays on top (no text bleed)', afterScroll.scrollLeft > 0 && afterScroll.covered, JSON.stringify(afterScroll))
  await mScroll.evaluate((el) => { el.scrollLeft = 0 })
  await m.waitForTimeout(150)

  // cell contrast: 0 / — / 0* are all distinct & readable
  const cellInfo = await m.evaluate(() => {
    const table = document.querySelector('[data-testid="matrix-table"]')
    const vis = (el) => { if (!el) return null; const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { color: cs.color, opacity: cs.opacity, bg: cs.backgroundColor, w: r.width, h: r.height } }
    return {
      zero: table.querySelectorAll('.cell-zero').length,
      blank: table.querySelectorAll('.cell-blank').length,
      prize: table.querySelectorAll('.cell-prize-only').length,
      zeroStyle: vis(table.querySelector('.cell-zero')),
      blankStyle: vis(table.querySelector('.cell-blank')),
    }
  })
  check(
    'mobile matrix distinguishes 0 / — / 0* with readable contrast',
    cellInfo.zero > 0 && cellInfo.blank > 0 && cellInfo.zeroStyle && cellInfo.blankStyle &&
      cellInfo.zeroStyle.opacity === '1' && parseFloat(cellInfo.zeroStyle.w) >= 18 && cellInfo.zeroStyle.color !== cellInfo.blankStyle.color,
    JSON.stringify({ zero: cellInfo.zero, blank: cellInfo.blank, prize: cellInfo.prize, zOpacity: cellInfo.zeroStyle?.opacity, zColor: cellInfo.zeroStyle?.color, bColor: cellInfo.blankStyle?.color }),
  )

  // long explanations are folded by default on mobile + compact node chips
  const foldInfo = await m.evaluate(() => {
    const mob = document.querySelector('[data-testid="active-event-note-mobile"]')
    const desk = document.querySelector('[data-testid="active-event-note"]')
    const scroller = document.querySelector('.node-scroller')
    return {
      mobOpen: mob ? mob.open : null,
      mobVisible: mob ? mob.getBoundingClientRect().height > 0 : false,
      deskVisible: desk ? getComputedStyle(desk).display !== 'none' : false,
      snap: scroller ? getComputedStyle(scroller).scrollSnapType : '',
      chips: [...document.querySelectorAll('.node-chip')].map((b) => b.innerText.trim()),
    }
  })
  check('mobile matrix folds long notes into a closed 口径说明 strip', foldInfo.mobOpen === false && foldInfo.mobVisible && foldInfo.deskVisible === false, JSON.stringify(foldInfo))
  check('mobile node chips are compact (当前 / 德国后 / 威尔士后 …) with scroll-snap', foldInfo.snap.includes('x') && foldInfo.chips[0] === '当前' && foldInfo.chips.every((c) => c.length <= 6) && foldInfo.chips.length === rankings.events.length + (autoMode === 'official' ? 2 : 1), JSON.stringify(foldInfo.chips))

  // next-season matrix on mobile: discontinued columns retained & badged
  await m.getByRole('tab', { name: /下一赛季初/ }).click()
  await m.waitForTimeout(300)
  const nsInfo = await m.evaluate(() => {
    const th = document.querySelector('[data-testid="matrix-next-table"] thead')
    if (!th) return null
    const nth = [...th.querySelectorAll('th[data-col]')]
    return {
      text: th.innerText,
      hasSam: !!th.querySelector('th[data-col="saudi-arabia-masters"]'),
      hasXgp: !!th.querySelector('th[data-col="xian-grand-prix"]'),
      colCount: nth.length,
      clipped: nth.filter((el) => el.scrollWidth > el.clientWidth + 1).length,
      overflowPage: document.documentElement.scrollWidth > window.innerWidth,
    }
  })
  check(
    'mobile next-season matrix shows SAM 停办 · 纯扣无补 and XGP 更名续办（深圳公开赛）',
    !!nsInfo && nsInfo.hasSam && nsInfo.hasXgp && nsInfo.text.includes('停办 · 纯扣无补') && nsInfo.text.includes('更名续办（深圳公开赛）') &&
      nsInfo.colCount === rankings.nextSeason.events.length && nsInfo.clipped === 0 && !nsInfo.overflowPage,
    JSON.stringify(nsInfo && { hasSam: nsInfo.hasSam, hasXgp: nsInfo.hasXgp, colCount: nsInfo.colCount, clipped: nsInfo.clipped, overflow: nsInfo.overflowPage }),
  )

  // what-if on mobile: baseline label + discontinued events are not offered as assumption targets
  await bottomNav.locator('button[aria-label="情景模拟"]').click()
  await m.waitForTimeout(280)
  const mWfBase = norm(await m.locator('[data-testid="whatif-baseline"]').innerText())
  check(
    `mobile what-if labels its baseline (${autoMode === 'official' ? '当前正式（T31）' : '下站临时（T35）'})`,
    mWfBase.includes(autoMode === 'official' ? '当前正式（T31）' : '下站临时（T35）'),
    mWfBase.slice(0, 100),
  )
  const optVals = await m.locator('select[aria-label="选择赛事"] option').evaluateAll((els) => els.map((e) => e.value))
  const discSlugsAll = rankings.events.filter((e) => e.discontinued).map((e) => e.slug)
  const simSlugs = rankings.events.filter((e) => !e.discontinued && (e.status ?? 'upcoming') === 'upcoming' && (e.prizeTable?.length ?? 0) > 0).map((e) => e.slug)
  check(
    'mobile what-if excludes discontinued columns from event options',
    optVals.includes('current') && discSlugsAll.every((s) => !optVals.includes(s)) && simSlugs.every((s) => optVals.includes(s)),
    JSON.stringify({ optVals, discSlugsAll }),
  )
  await mctx.close()

  check('no console errors / page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
} finally {
  await browser.close()
}

console.log(`\n${passed} checks passed, ${failures.length} failed`)
if (failures.length) process.exit(1)
