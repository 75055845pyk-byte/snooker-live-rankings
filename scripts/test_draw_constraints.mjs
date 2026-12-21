#!/usr/bin/env node
/**
 * Pure unit tests for src/lib/drawConstraints.ts (run: node scripts/test_draw_constraints.mjs).
 * Node >= 23 executes the erasable TypeScript module directly (type stripping).
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  constraintInfo,
  evaluateStageOptions,
  validateAssumptions,
} from '../src/lib/drawConstraints.ts'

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

const STAGES = [
  { key: 'champion', labelZh: '夺冠', points: 100000 },
  { key: 'runnerUp', labelZh: '亚军', points: 45000 },
  { key: 'sf', labelZh: '四强', points: 21000 },
  { key: 'qf', labelZh: '八强', points: 13200 },
] // order: best -> worst; quotas 1 / 1 / 2 / 4

const NAMES = { 1: '选手一', 2: '选手二', 3: '选手三', 4: '选手四', 5: '选手五', 6: '选手六', 7: '选手七', 8: '选手八' }
const nameOf = (id) => NAMES[id] || `#${id}`

function pref(id) {
  return { id, nameEn: `Player ${id}`, nameZh: NAMES[id], flag: 'cn', seed: id, inRankings: true }
}
function match(slot, round, roundOrder, roundNameZh, half, feeds, p1, p2) {
  return {
    slot, index: 1, round, roundOrder, roundNameZh, half, feeds,
    player1: p1 ? pref(p1) : null, player2: p2 ? pref(p2) : null,
    player1Label: null, player2Label: null, tbd: false,
    status: 'pending', winnerId: null, walkover: false, score1: null, score2: null,
    scheduledUtc: null, scheduledBeijing: null,
  }
}
function makeDraw(opts = {}) {
  const locked = !!opts.locked
  const qf1 = match('QF1', 'Quarterfinals', 0, '1/4 决赛', 'upper', [null, null], 1, 2)
  if (locked) {
    qf1.status = 'completed'
    qf1.winnerId = 1
    qf1.score1 = 5
    qf1.score2 = 3
  }
  const qf = [
    qf1,
    match('QF2', 'Quarterfinals', 0, '1/4 决赛', 'upper', [null, null], 3, 4),
    match('QF3', 'Quarterfinals', 0, '1/4 决赛', 'lower', [null, null], 5, 6),
    match('QF4', 'Quarterfinals', 0, '1/4 决赛', 'lower', [null, null], 7, 8),
  ]
  const sf = [
    match('SF1', 'Semifinals', 1, '半决赛', 'upper', ['QF1', 'QF2'], locked ? 1 : null, null),
    match('SF2', 'Semifinals', 1, '半决赛', 'lower', ['QF3', 'QF4'], null, null),
  ]
  if (locked) sf[0].player1Label = null
  const fin = match('F1', 'Final', 2, '决赛', null, ['SF1', 'SF2'], null, null)
  const players = []
  for (let id = 1; id <= 8; id++) {
    const entrySlot = `QF${Math.ceil(id / 2)}`
    players.push({
      id, nameEn: `Player ${id}`, nameZh: NAMES[id], flag: 'cn', seed: id, inRankings: true,
      entrySlot, entryRoundOrder: 0, entryRoundName: 'Quarterfinals', entryRoundNameZh: '1/4 决赛',
      status: locked && id === 2 ? 'eliminated' : 'active',
      exitRoundOrder: locked && id === 2 ? 0 : null,
      exitRoundName: locked && id === 2 ? 'Quarterfinals' : null,
      exitRoundNameZh: locked && id === 2 ? '1/4 决赛' : null,
      completedWins: locked && id === 1 ? 1 : 0,
    })
  }
  const rounds = [
    { name: 'Quarterfinals', nameZh: '1/4 决赛', order: 0, bestOf: 9, last: 8, winnerPrize: null, runnerUpPrize: null, loserPrizes: [13200], winnerStageKeys: [], loserStageKeys: ['qf'], matches: qf },
    { name: 'Semifinals', nameZh: '半决赛', order: 1, bestOf: 11, last: null, winnerPrize: null, runnerUpPrize: null, loserPrizes: [21000], winnerStageKeys: [], loserStageKeys: ['sf'], matches: sf },
    { name: 'Final', nameZh: '决赛', order: 2, bestOf: 17, last: null, winnerPrize: 100000, runnerUpPrize: 45000, loserPrizes: [], winnerStageKeys: ['champion'], loserStageKeys: ['runnerUp'], matches: [fin] },
  ]
  return {
    schemaVersion: 1,
    season: { code: 2026, label: '2026/27' },
    builtAtUtc: '2026-12-21T08:00:00Z',
    attribution: 'Data source: snooker.org',
    event: {
      id: 9002, slug: 'synthetic-open', code: 'SO', nameEn: 'Synthetic Open', nameZh: '合成公开赛', shortZh: '合成赛',
      start: '2027-01-25', end: '2027-01-31', datesLabel: '2027年1月25日–31日', venue: 'Hall', city: 'Berlin',
      countryZh: '德国', sourceUrl: 'https://www.snooker.org/res/index.asp?event=9002', pageGeneratedAt: '2026-12-20T09:18:00Z',
    },
    mode: 'bracket', randomDraw: false, parsed: true, errorZh: null, noteZh: null,
    fieldSize: 8, roundCount: 3, rounds, players,
    stageMap: {
      champion: { roundOrder: 2, outcome: 'win' },
      runnerUp: { roundOrder: 2, outcome: 'lose' },
      sf: { roundOrder: 1, outcome: 'lose' },
      qf: { roundOrder: 0, outcome: 'lose' },
    },
  }
}

function asm(id, playerId, stageKey) {
  return { id, playerId, eventSlug: 'synthetic-open', stageKey, stageLabel: STAGES.find((s) => s.key === stageKey)?.labelZh, source: 'manual' }
}
function validate(draws, assumptions, eventSlug = 'synthetic-open') {
  return validateAssumptions({ draws, eventSlug, assumptions, stages: STAGES, nameOf })
}

// ====================================================================== bracket rules
const draw = makeDraw()
{
  const res = validate(draw, [asm('a1', 1, 'champion'), asm('a2', 3, 'runnerUp')])
  check('1. 同半区「一冠一亚」→ 不可行 + 半区冲突原因', !res.feasible && res.conflicts.length === 1 &&
    res.conflicts[0].code === 'tree_winner_unique' && res.conflicts[0].message === '选手一与选手三同在上半区，最多 1 人进决赛' &&
    res.conflicts[0].chipMessages?.[1] === '与选手三同在上半区，最多 1 人进决赛' &&
    res.conflicts[0].chipMessages?.[3] === '与选手一同在上半区，最多 1 人进决赛' &&
    res.conflicts[0].playerIds.includes(1) && res.conflicts[0].playerIds.includes(3),
    JSON.stringify(res.conflicts))
}
{
  const res = validate(draw, [asm('a1', 1, 'sf'), asm('a2', 3, 'sf')])
  check('2. 同半区不同 1/4 区「双 4 强」→ 不可行（半决赛相遇必有一人进决赛）', !res.feasible && res.conflicts.length === 1 &&
    res.conflicts[0].code === 'tree_meet' && res.conflicts[0].message.includes('与选手三同在上半区') &&
    res.conflicts[0].message.includes('半决赛直接相遇') && res.conflicts[0].message.includes('不能同时止步 4 强'),
    JSON.stringify(res.conflicts))
}
{
  const res = validate(draw, [asm('a1', 1, 'champion'), asm('a2', 2, 'qf')])
  check('3. 同 1/4 区「冠 + 8 强」→ 可行', res.feasible && res.conflicts.length === 0, JSON.stringify(res.conflicts))
}
{
  const res = validate(draw, [asm('a1', 1, 'champion'), asm('a2', 5, 'runnerUp')])
  check('4. 不同半区「一冠一亚」→ 可行', res.feasible && res.conflicts.length === 0, JSON.stringify(res.conflicts))
}
{
  const res = validate(draw, [asm('a1', 1, 'qf'), asm('a2', 2, 'qf')])
  check('5. 首轮直接对阵「双首轮出局」→ 不可行', !res.feasible && res.conflicts.length === 1 &&
    res.conflicts[0].code === 'tree_meet' && res.conflicts[0].message.includes('与选手二将在 1/4 决赛直接相遇') &&
    res.conflicts[0].message.includes('不能同时止步 8 强'),
    JSON.stringify(res.conflicts))
}
{
  const res = validate(draw, [asm('a1', 1, 'champion'), asm('a2', 3, 'sf')])
  check('6. 同半区「冠军 + 4 强」→ 可行（半决赛一胜一负）', res.feasible, JSON.stringify(res.conflicts))
}
{
  // same half two different QF -> both qf ok; same half 4 SF? quota not applied in bracket
  const res = validate(draw, [asm('a1', 1, 'champion'), asm('a2', 3, 'qf'), asm('a3', 5, 'runnerUp')])
  check('7. 不同半区决赛 + 上半区 8 强 → 可行', res.feasible, JSON.stringify(res.conflicts))
}
{
  const res = validate(draw, [asm('a1', 1, 'champion'), asm('a2', 5, 'champion')])
  check('8. 不同半区「双冠」→ 决赛相遇最多 1 人夺冠', !res.feasible &&
    res.conflicts[0].message === '选手一与选手五会师决赛，最多 1 人夺冠', JSON.stringify(res.conflicts))
}

// ====================================================================== locked / entry rules
{
  const d = makeDraw({ locked: true })
  const r1 = validate(d, [asm('a1', 2, 'champion')])
  check('9a. 已淘汰选手不能假设更高（已实际止步 8 强）', !r1.feasible && r1.conflicts[0].code === 'locked' &&
    r1.conflicts[0].message.includes('已实际止步 8 强') && r1.conflicts[0].message.includes('不能假设夺冠'), JSON.stringify(r1.conflicts))
  const r2 = validate(d, [asm('a1', 2, 'qf')])
  check('9b. 已淘汰选手保留实际止步档位 → 一致可行', r2.feasible, JSON.stringify(r2.conflicts))
  const r3 = validate(d, [asm('a1', 1, 'qf')])
  check('9c. 已锁定晋级选手不能假设更早出局', !r3.feasible && r3.conflicts[0].code === 'locked' &&
    r3.conflicts[0].message.includes('已锁定晋级'), JSON.stringify(r3.conflicts))
  const r4 = validate(d, [asm('a1', 1, 'champion')])
  check('9d. 已锁定晋级选手仍可假设夺冠', r4.feasible, JSON.stringify(r4.conflicts))
}
{
  const res = validate(draw, [asm('a1', 99, 'champion')])
  check('10. 不在签表中的球员 → 未入围原因', !res.feasible && res.conflicts[0].code === 'not_in_draw' &&
    res.conflicts[0].message.includes('未入围本站 8 人签表'), JSON.stringify(res.conflicts))
}

// ====================================================================== quota fallback
{
  const res = validate(null, [asm('a1', 1, 'champion'), asm('a2', 2, 'champion')])
  const info = constraintInfo(null, 'synthetic-open')
  check('11a. 无签表 → 仅名额校验 + 极简提示「签表未出，仅校验名额上限」',
    info.mode === 'quota' && info.statusText === '仅校验名额上限' && info.hintText === '签表未出，仅校验名额上限' &&
    !res.feasible && res.conflicts.length === 1 && res.conflicts[0].code === 'quota' &&
    res.conflicts[0].message.includes('冠军名额仅 1 个'),
    JSON.stringify({ info, conflicts: res.conflicts }))
  const res3 = validate(null, [asm('a1', 1, 'sf'), asm('a2', 2, 'sf'), asm('a3', 3, 'sf')])
  check('11b. 无签表 3 人四强 → 名额上限不可行', !res3.feasible && res3.conflicts[0].code === 'quota' &&
    res3.conflicts[0].message.includes('4 强名额仅 2 个，已有 3 人'), JSON.stringify(res3.conflicts))
  const ok = validate(null, [asm('a1', 1, 'champion'), asm('a2', 2, 'runnerUp'), asm('a3', 3, 'sf'), asm('a4', 4, 'sf'), asm('a5', 5, 'qf'), asm('a6', 6, 'qf'), asm('a7', 7, 'qf'), asm('a8', 8, 'qf')])
  check('11c. 无签表 1 冠 + 1 亚 + 2 四强 + 4 八强 → 满额可行', ok.feasible, JSON.stringify(ok.conflicts))
  const overQf = validate(null, [1, 2, 3, 4, 5].map((id) => asm(`q${id}`, id, 'qf')))
  check('11d. 无签表 5 人八强 → 超名额不可行', !overQf.feasible && overQf.conflicts[0].message.includes('8 强名额仅 4 个'), JSON.stringify(overQf.conflicts))
}
{
  const randomDraw = { ...draw, mode: 'quota', randomDraw: true, parsed: false, rounds: [], players: [], stageMap: {} }
  const info = constraintInfo(randomDraw, 'synthetic-open')
  const res = validate(randomDraw, [asm('a1', 1, 'champion'), asm('a2', 2, 'champion')])
  check('12. 随机重抽赛制（单局限时赛类）→ 仅名额校验', info.mode === 'quota' && info.hintText.includes('随机重抽赛制') &&
    !res.feasible && res.conflicts[0].code === 'quota', JSON.stringify({ info, conflicts: res.conflicts }))
}
{
  const info = constraintInfo(draw, 'welsh-open')
  check('13. 其他赛事（未发布签表）→ 仅校验名额上限', info.mode === 'quota' && info.hintText === '签表未出，仅校验名额上限')
}

// ====================================================================== stage picker + fixes
{
  const res = validate(draw, [asm('a1', 1, 'champion')])
  const cand = evaluateStageOptions({
    draws: draw, eventSlug: 'synthetic-open', assumptions: [asm('a1', 1, 'champion')], playerId: 3, stages: STAGES, nameOf,
  })
  const byKey = Object.fromEntries(cand.options.map((o) => [o.key, o]))
  check('14a. 选档位：与上半区冠军冲突的冠军/亚军档淡灰并附原因', byKey.champion.feasible === false &&
    byKey.champion.reason === '与选手一同在上半区，最多 1 人进决赛' &&
    byKey.runnerUp.feasible === false && byKey.runnerUp.reason === '与选手一同在上半区，最多 1 人进决赛' &&
    byKey.sf.feasible === true && byKey.qf.feasible === true,
    JSON.stringify(cand.options))
  check('14b. 最高可行档位建议 = 4 强', cand.bestFeasibleStageKey === 'sf', String(cand.bestFeasibleStageKey))
  check('14c. 已有假设自身校验可行', res.feasible)
}
{
  const res = validate(draw, [asm('a1', 1, 'champion'), asm('a2', 3, 'runnerUp')])
  const lowers = res.fixes.filter((f) => f.action === 'lower')
  const clears = res.fixes.filter((f) => f.action === 'clear')
  check('15a. 冲突组合提供一键「调至最高可行」与「清除冲突项」', !res.feasible &&
    lowers.length === 2 && lowers.every((f) => f.stageKey === 'sf' && f.label === '调至最高可行：4 强') &&
    clears.length === 2 && clears.every((f) => f.label === '清除冲突项') &&
    Object.values(res.byAssumption).every((c) => !c.feasible && c.fixes.length >= 1),
    JSON.stringify(res.fixes))
  const fix = lowers.find((f) => f.playerId === 3)
  const patched = [asm('a1', 1, 'champion'), asm('a2', 3, fix.stageKey)]
  const after = validate(draw, patched)
  check('15b. 应用「调至最高可行：4 强」后组合恢复可行', after.feasible && after.conflicts.length === 0, JSON.stringify(after.conflicts))
  const cleared = validate(draw, [asm('a1', 1, 'champion')])
  check('15c. 清除冲突项后剩余组合可行', cleared.feasible)
}
{
  // auto quick-pick assumption without explicit stageKey infers champion from label
  const res = validate(draw, [{ id: 'auto1', playerId: 1, eventSlug: 'synthetic-open', points: 100000, stageLabel: '决赛夺冠', source: 'auto' }])
  check('16. 兼容旧假设（无 stageKey）：由「夺冠」标签/积分推断为 champion', res.feasible &&
    res.byAssumption.auto1?.feasible === true)
}

// ====================================================================== real data/draws.json
{
  const real = JSON.parse(fs.readFileSync(path.resolve('data/draws.json'), 'utf-8'))
  const info = constraintInfo(real, 'german-masters')
  check('17a. 真实德国大师赛签表：已按 128 人签表实时校验（8 轮 127 场）',
    info.mode === 'bracket' && info.statusText === '已按 128 人签表实时校验' && info.fieldSize === 128 &&
    info.roundCount === 8 && info.matchCount === 127, JSON.stringify(info))
  const val = (list) => validateAssumptions({ draws: real, eventSlug: 'german-masters', assumptions: list, stages: realStages })
  const realStages = [
    { key: 'champion', labelZh: '夺冠', points: 100000 },
    { key: 'runnerUp', labelZh: '亚军', points: 45000 },
    { key: 'sf', labelZh: '四强', points: 21000 },
    { key: 'qf', labelZh: '八强', points: 13200 },
    { key: 'l16', labelZh: '16 强', points: 9000 },
    { key: 'l32', labelZh: '32 强', points: 5400 },
    { key: 'l64', labelZh: '64 强', points: 3600 },
    { key: 'l64_seed', labelZh: '64 强（种子首轮出局 · 0* 不计分）', points: 0, prizeOnly: true },
    { key: 'l96', labelZh: '96 强（资格赛次轮）', points: 1000 },
    { key: 'l128', labelZh: '128 强（资格赛首轮）', points: 0 },
  ]
  const rAsm = (id, pid, stageKey) => ({ id, playerId: pid, eventSlug: 'german-masters', stageKey })
  // Trump (id 12, upper half QF1) champion + Mark Selby (id 17, upper half QF2) runner-up -> SF half conflict
  const sameHalf = val([rAsm('t', 12, 'champion'), rAsm('s', 17, 'runnerUp')])
  check('17b. 真实签表：特鲁姆普夺冠 + 塞尔比亚军（同上半区不同 1/4 区）→ 半区冲突',
    !sameHalf.feasible && sameHalf.conflicts[0].message === '特鲁姆普与塞尔比同在上半区，最多 1 人进决赛' &&
    sameHalf.conflicts[0].chipMessages?.[12] === '与塞尔比同在上半区，最多 1 人进决赛' &&
    sameHalf.conflicts[0].chipMessages?.[17] === '与特鲁姆普同在上半区，最多 1 人进决赛',
    JSON.stringify(sameHalf.conflicts))
  // Trump champion + Kyren Wilson (id 39, same quarter QF1) runner-up -> QF winner-unique conflict
  const sameQuarter = val([rAsm('t', 12, 'champion'), rAsm('k', 39, 'runnerUp')])
  check('17b2. 真实签表：特鲁姆普夺冠 + 凯伦·威尔逊亚军（同 1/4 区）→ 1/4 区冲突',
    !sameQuarter.feasible && sameQuarter.conflicts[0].message.includes('与威尔逊同处 1/4 区，最多 1 人进 4 强'),
    JSON.stringify(sameQuarter.conflicts))
  // Trump champion + Zhao Xintong (id 946, lower half) runner-up -> feasible
  const diffHalf = val([rAsm('t', 12, 'champion'), rAsm('z', 946, 'runnerUp')])
  check('17c. 真实签表：特鲁姆普夺冠 + 赵心童亚军（不同半区）→ 可行', diffHalf.feasible, JSON.stringify(diffHalf.conflicts))
  // Trump champion + Yuan Sijun (id 1108) loses 32 强 in R2-1 (same 1/16 region) -> feasible
  const yq = val([rAsm('t', 12, 'champion'), rAsm('y', 1108, 'l32')])
  check('17d. 真实签表：特鲁姆普夺冠 + 袁思俊止步 32 强（同 1/16 区）→ 可行', yq.feasible, JSON.stringify(yq.conflicts))
  // Trump champion + Yuan Sijun 16 强 -> they would both have to win R2-1 -> conflict
  const yl16 = val([rAsm('t', 12, 'champion'), rAsm('y', 1108, 'l16')])
  check('17e. 真实签表：特鲁姆普夺冠 + 袁思俊 16 强（需同赢 R2-1）→ 不可行', !yl16.feasible, JSON.stringify(yl16.conflicts))
  // Maguire (id 2) actually lost the R1 walkover -> cannot be assumed champion
  const mag = val([rAsm('m', 2, 'champion')])
  check('17f. 真实签表：马奎尔已 w/o 止步 64 强 → 不能假设夺冠', !mag.feasible &&
    mag.conflicts[0].message.includes('已实际止步 64 强'), JSON.stringify(mag.conflicts))
  // Ding (id 224) already won R1-29 -> cannot be assumed losing 64 强; champion feasible
  const dingLow = val([rAsm('d', 224, 'l64')])
  const dingChamp = val([rAsm('d', 224, 'champion')])
  check('17g. 真实签表：丁俊晖已锁定晋级 32 强 → 不能假设 64 强出局，但可假设夺冠',
    !dingLow.feasible && dingLow.conflicts[0].message.includes('已锁定晋级') && dingChamp.feasible,
    JSON.stringify({ low: dingLow.conflicts, champ: dingChamp.conflicts }))
  // stage picker for Mark Selby (upper half, other quarter) with Trump champion already selected
  const cand = evaluateStageOptions({
    draws: real, eventSlug: 'german-masters', assumptions: [rAsm('t', 12, 'champion')], playerId: 17, stages: realStages,
  })
  const opt = Object.fromEntries(cand.options.map((o) => [o.key, o]))
  check('17h. 真实签表选档位：塞尔比的冠军/亚军档淡灰（同半区冲突），建议最高可行 4 强',
    opt.champion.feasible === false && opt.runnerUp.feasible === false &&
    opt.champion.reason === '与特鲁姆普同在上半区，最多 1 人进决赛' &&
    opt.sf.feasible === true && opt.sf.reason === null && cand.bestFeasibleStageKey === 'sf',
    JSON.stringify({ champ: opt.champion, sf: opt.sf, best: cand.bestFeasibleStageKey }))
  // a player who lost in qualifying (e.g. eliminated at Q1) can only stay at l128
  const eliminated = real.players.find((p) => p.status === 'eliminated' && p.exitRoundOrder === 0)
  if (eliminated) {
    const elimChamp = val([{ id: 'e1', playerId: eliminated.id, eventSlug: 'german-masters', stageKey: 'champion' }])
    const elimSame = val([{ id: 'e1', playerId: eliminated.id, eventSlug: 'german-masters', stageKey: 'l128' }])
    check('17i. 真实签表：资格赛首轮出局选手只能保留 128 强档位', !elimChamp.feasible && elimChamp.conflicts[0].message.includes('已实际止步 128 强') && elimSame.feasible, JSON.stringify({ elim: eliminated.nameEn, champ: elimChamp.conflicts, same: elimSame.conflicts }))
  }
}

console.log(`\n${passed} checks passed, ${failures.length} failed`)
if (failures.length) process.exit(1)
