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

const gbp = (n) => '£' + Math.round(n).toLocaleString('en-US')
const sgbp = (n) => (n > 0 ? '+' : '-') + '£' + Math.abs(Math.round(n)).toLocaleString('en-US')
const pname = (p) => p.nameZh || p.nameEn
const norm = (s) => s.replace(/\s+/g, ' ')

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

  const p0 = rankings.players[0]
  const firstRow = norm(await rows.first().innerText())
  check(
    `top row is ${pname(p0)} with ${gbp(p0.liveTotal)} / ${gbp(p0.defendingTotal)} / ${gbp(p0.floorTotal)}`,
    firstRow.includes(pname(p0)) && firstRow.includes(gbp(p0.liveTotal)) && firstRow.includes(gbp(p0.defendingTotal)) && firstRow.includes(gbp(p0.floorTotal)),
    firstRow,
  )
  check('status strip shows reconciliation OK', (await page.locator('main').innerText()).includes('全部通过'))
  check('brand header shows WST-style subtitle', (await page.locator('header').innerText()).includes('LIVE RANKINGS · POINTS TO DEFEND'))

  // T35 active column banner (in-progress event, or the next stop already settled in T35)
  const ceDoc = rankings.currentEvent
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

  // sort by defending points desc
  const maxDef = [...rankings.players].sort((a, b) => b.defendingTotal - a.defendingTotal || a.provisionalRank - b.provisionalRank)[0]
  await page.getByRole('button', { name: '未来待扣' }).first().click()
  await page.waitForTimeout(200)
  const sortedFirst = norm(await rows.first().innerText())
  check(`sort by 待扣最多 puts ${pname(maxDef)} (${gbp(maxDef.defendingTotal)}) first`, sortedFirst.includes(pname(maxDef)) && sortedFirst.includes(gbp(maxDef.defendingTotal)), sortedFirst)

  // player drawer
  await page.locator('table tbody tr', { hasText: pname(p0) }).first().click()
  await page.waitForSelector('[role="dialog"]')
  const drawerText = await page.locator('[role="dialog"]').innerText()
  check('drawer shows two-year formula, checklist and timeline', drawerText.includes('赛季末底盘') && drawerText.includes('未来逐站待扣清单') && drawerText.includes('扣分时间轴'))
  await page.keyboard.press('Escape')
  await page.waitForTimeout(200)

  // matrix: node slider to season end == template 42
  await page.getByRole('button', { name: '待扣矩阵', exact: true }).click()
  await page.waitForTimeout(300)
  if (ceDoc) {
    const activeNote = norm(await page.locator('[data-testid="active-event-note"]').innerText())
    const matHead = norm(await page.locator('table thead').first().innerText())
    check(
      `matrix marks ${ceDoc.nameZh} as settled T35 active event and keeps ${rankings.events.length} pending columns`,
      activeNote.includes(ceDoc.nameZh) && activeNote.includes(`${rankings.events.length} 站`) &&
        rankings.events.every((e) => matHead.includes(e.shortZh)),
      activeNote.slice(0, 140),
    )
  }
  await page.getByRole('button', { name: '赛季末', exact: true }).click()
  await page.waitForTimeout(250)
  check('matrix node 赛季末 matches template=42 at £0', (await page.locator('main').innerText()).includes('与 template=42 赛季末底盘 £0 误差一致'))
  await page.getByRole('tab', { name: /下一赛季初/ }).click()
  await page.waitForTimeout(250)
  const nextHead = await page.locator('table thead').innerText()
  check(
    'next-season matrix lists its ranking events',
    rankings.nextSeason.events.every((e) => nextHead.includes(e.shortZh || e.nameZh)),
    nextHead.replace(/\s+/g, ' ').slice(0, 120),
  )

  // what-if: active event (T35 column) — counted points are already in live & floor -> only the difference is added
  await page.getByRole('button', { name: '情景模拟', exact: true }).click()
  await page.waitForTimeout(250)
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
    // pick the side of the higher-ranked finalist to exercise the no-double-count delta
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
      // the opponent keeps their guaranteed money untouched
      const rowAll = await page.locator('main').innerText()
      check(`what-if ${pname(lose)} keeps guaranteed money (no delta row)`, !rowAll.includes(`${pname(lose)}`) || !norm(rowAll).includes(`${gbp(lose.liveTotal)} ${gbp(lose.liveTotal)} ${sgbp(delta)}`))
    }
  } else {
    console.log('  --  no undecided final in this snapshot; exercising the default manual what-if instead')
    await pickPlayer(page, pname(p0))
    await page.getByRole('button', { name: '添加假设' }).click()
    await page.waitForTimeout(350)
    const row = norm(await page.locator('main table tbody tr', { hasText: pname(p0) }).first().innerText())
    const champ = ceDoc?.prizeTable?.find((s) => s.key === 'champion')?.points ?? 0
    const counted = p0.currentEvent?.points ?? 0
    check(
      `manual what-if default event = active T35 event (${ceDoc?.nameZh}): live & floor +${gbp(champ - counted)}`,
      row.includes(gbp(p0.liveTotal + champ - counted)) && row.includes(gbp(p0.floorTotal + champ - counted)),
      row,
    )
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

  // footer disclaimer
  const footer = await page.locator('footer').innerText()
  check('footer keeps attribution & WST tribute disclaimer', footer.includes('Data source: snooker.org') && footer.includes('并非 WST 官方网站'))

  // no horizontal overflow on desktop
  check('desktop has no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth === document.documentElement.clientWidth))
  await ctx.close()

  // ------------------------------------------------------------------ mobile
  const { ctx: mctx, page: m } = await newPage({ width: 390, height: 844 }, { isMobile: true, hasTouch: true })
  await m.goto(BASE, { waitUntil: 'networkidle' })
  await m.waitForSelector('ul li button')
  const n = rankings.players.length
  check('mobile uses card list (no wide table visible)', (await m.locator('table:visible').count()) === 0 && (await m.locator('ul li button').count()) === n)
  check('mobile rankings has no horizontal overflow', await m.evaluate(() => document.documentElement.scrollWidth === window.innerWidth))
  await m.locator('ul li button', { hasText: pname(p0) }).first().click()
  await m.waitForSelector('[role="dialog"]')
  check('mobile drawer opens', (await m.locator('[role="dialog"]').innerText()).includes('未来逐站待扣清单'))
  await m.keyboard.press('Escape')
  for (const [view, label] of [['matrix', '待扣矩阵'], ['whatif', '情景模拟'], ['oneyear', '单赛季榜'], ['schedule', '赛程']]) {
    await m.getByRole('button', { name: label, exact: true }).click()
    await m.waitForTimeout(220)
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    check(`mobile ${view} has no horizontal overflow`, !overflow)
  }
  await mctx.close()

  check('no console errors / page errors', errors.length === 0, errors.slice(0, 3).join(' | '))
} finally {
  await browser.close()
}

console.log(`\n${passed} checks passed, ${failures.length} failed`)
if (failures.length) process.exit(1)
