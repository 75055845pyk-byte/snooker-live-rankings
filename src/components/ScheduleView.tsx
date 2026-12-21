import { ArrowRight, CalendarDays, MapPin, ShieldQuestion, Trophy } from 'lucide-react'
import type { ScheduleDoc, ScheduleItem } from '../types'
import { cx, fmtMoney } from '../lib/format'
import { Pill } from './ui'

function monthLabel(iso: string): string {
  const [y, m] = iso.split('-')
  return `${y}年${Number(m)}月`
}

function ScheduleRow({
  item,
  showDeducts,
  onGoMatrix,
}: {
  item: ScheduleItem
  showDeducts?: boolean
  onGoMatrix?: () => void
}) {
  const isRanking = item.type === 'ranking'
  const [sy, sm, sd] = item.start.split('-')
  const endSameMonth = item.end.slice(0, 7) === item.start.slice(0, 7)
  const [, , ed] = item.end.split('-')

  return (
    <li
      className={cx(
        'rounded-xl border px-3.5 py-3 transition sm:px-4',
        isRanking ? 'border-line bg-panel hover:border-line2' : 'border-dashed border-violet/30 bg-panel/50',
        item.status === 'in_progress' && 'border-brand/50 bg-brand/[0.05]',
        item.isNext && 'border-brand/60 bg-brand/[0.06]',
        item.status === 'finished' && 'border-line/70 bg-panel/40',
      )}
    >
      <div className="flex items-start gap-3">
        <div className="w-12 shrink-0 pt-0.5 text-center">
          <div className="num text-[15px] font-extrabold leading-tight text-ink">{Number(sm)}.{Number(sd)}</div>
          <div className="num text-[10.5px] leading-tight text-muted">{endSameMonth ? `– ${Number(ed)}` : `${Number(item.end.slice(5, 7))}.${Number(ed)}`}</div>
          <div className="mt-0.5 text-[10px] text-muted/80">{sy.slice(2)}</div>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[14.5px] font-extrabold text-ink">{item.nameZh}</span>
            <span className="truncate text-[11.5px] text-muted">{item.nameEn}</span>
            {item.status === 'in_progress' ? (
              <Pill tone="green" className="anim-pulse">进行中</Pill>
            ) : null}
            {item.isNext ? <Pill tone="gold">下一站</Pill> : null}
            {item.status === 'finished' ? (
              <Pill>{item.tagZh}</Pill>
            ) : isRanking ? (
              <Pill tone="green">{item.tagZh}</Pill>
            ) : (
              <Pill tone="violet">{item.tagZh}</Pill>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11.5px] text-ink2">
            <span className="inline-flex items-center gap-1">
              <MapPin className="h-3 w-3 text-muted" />
              {item.venue ? `${item.venue} · ` : ''}{item.city}, {item.countryZh}
            </span>
            <span className="num text-muted">{item.datesLabel}</span>
            {item.prizeWinner ? (
              <span className="num inline-flex items-center gap-1 text-gold/90">
                <Trophy className="h-3 w-3" />
                冠军 {fmtMoney(item.prizeWinner)}
              </span>
            ) : null}
          </div>

          {isRanking ? (
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px]">
              {item.deducts ? (
                item.status === 'in_progress' || item.isNext ? (
                  <span className="text-accent">
                    已按本站结算：扣除 {item.deducts.labelZh} 并计入本站所得/资格赛保底
                  </span>
                ) : item.status === 'finished' ? (
                  <span className="text-muted">已结算：扣除 {item.deducts.labelZh}，本站积分已计入</span>
                ) : (
                  <span className="text-gold">
                    {showDeducts ? '本站结束扣除' : '届时扣除'}：{item.deducts.labelZh}
                    {showDeducts && typeof item.defendingPlayersCount === 'number' ? (
                      <span className="text-muted"> · {item.defendingPlayersCount} 人有待扣分</span>
                    ) : null}
                  </span>
                )
              ) : (
                <span className="text-muted">两年前同站赛事信息待确认</span>
              )}
              {(item.qualifiers ?? []).map((q) => (
                <span key={q.id} className="text-muted">
                  资格赛：{q.datesLabel} · {q.city}
                </span>
              ))}
            </div>
          ) : (
            <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-muted">
              <ShieldQuestion className="h-3.5 w-3.5 shrink-0 text-violet/80" />
              {item.noteZh}
            </div>
          )}
        </div>

        {isRanking && showDeducts && onGoMatrix && (
          <button
            type="button"
            onClick={onGoMatrix}
            className="mt-0.5 hidden shrink-0 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[11.5px] font-bold text-ink2 transition hover:border-brand/60 hover:text-brandtext sm:inline-flex"
          >
            待扣矩阵
            <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </li>
  )
}

export function ScheduleView({ schedule, onGoMatrix }: { schedule: ScheduleDoc; onGoMatrix: () => void }) {
  const groups: { month: string; items: ScheduleItem[] }[] = []
  for (const item of schedule.remaining) {
    const key = monthLabel(item.start)
    const g = groups.find((x) => x.month === key)
    if (g) g.items.push(item)
    else groups.push({ month: key, items: [item] })
  }
  const rankingCount = schedule.remaining.filter((e) => e.type === 'ranking').length
  const invCount = schedule.remaining.filter((e) => e.type === 'invitational').length

  return (
    <div className="space-y-4">
      {schedule.current.length > 0 && (
        <section>
          <h2 className="mb-2 flex items-center gap-2 px-1 text-[15px] font-extrabold text-ink">
            <CalendarDays className="h-4 w-4 text-brand" />
            正在进行
          </h2>
          <ul className="space-y-2">
            {schedule.current.map((it) => (
              <ScheduleRow key={it.id} item={it} showDeducts onGoMatrix={onGoMatrix} />
            ))}
          </ul>
        </section>
      )}

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-ink">
            <CalendarDays className="h-4 w-4 text-gold" />
            {schedule.season.label} 赛季剩余赛程
          </h2>
          <span className="text-[11.5px] text-muted">
            排名赛 {rankingCount} 站 · 邀请赛 {invCount} 站（邀请赛已打标，不计/不扣积分）
          </span>
        </div>

        <div className="space-y-4">
          {groups.map((g) => (
            <div key={g.month}>
              <div className="mb-1.5 flex items-center gap-2 px-1">
                <span className="text-[12px] font-extrabold tracking-wide text-muted">{g.month}</span>
                <span className="h-px flex-1 bg-line" />
              </div>
              <ul className="space-y-2">
                {g.items.map((it) => (
                  <ScheduleRow key={it.id} item={it} showDeducts onGoMatrix={onGoMatrix} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
          <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-ink">
            <CalendarDays className="h-4 w-4 text-info" />
            {schedule.nextSeason.season.label} 赛季初赛程（已公布）
          </h2>
          <span className="text-[11.5px] text-muted">{schedule.nextSeason.note}</span>
        </div>
        <ul className="space-y-2">
          {schedule.nextSeason.events.map((it) => (
            <ScheduleRow key={it.id} item={it} />
          ))}
        </ul>
      </section>

      {(schedule.finished ?? []).length > 0 && (
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
            <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-ink">
              <CalendarDays className="h-4 w-4 text-muted" />
              已完赛
            </h2>
            <span className="text-[11.5px] text-muted">最近结束的赛事在前 · 排名赛积分已结算</span>
          </div>
          <ul className="space-y-1.5">
            {schedule.finished.map((it) => (
              <ScheduleRow key={it.id} item={it} />
            ))}
          </ul>
        </section>
      )}

      <section className="card-soft flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3 text-[11.5px] text-muted">
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full bg-brand" />排名赛：计入世界排名，本站结束时扣除两年前同站积分</span>
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full bg-violet" />邀请赛：不计 / 不扣排名积分，仅作日历提醒（不进入待扣合计）</span>
        <span>日期均为当地赛期 · 赛程随 snooker.org 日历更新</span>
      </section>
    </div>
  )
}
