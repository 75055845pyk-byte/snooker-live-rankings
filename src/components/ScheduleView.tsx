import { CalendarDays, ChevronDown, MapPin, Trophy } from 'lucide-react'
import type { ScheduleDoc, ScheduleItem } from '../types'
import { cx, fmtMoney } from '../lib/format'

function monthLabel(iso: string): string {
  const [y, m] = iso.split('-')
  return `${y}年${Number(m)}月`
}

function AgendaRow({ item, showDeducts }: { item: ScheduleItem; showDeducts?: boolean }) {
  const isRanking = item.type === 'ranking'
  const [, sm, sd] = item.start.split('-')
  const [, em, ed] = item.end.split('-')
  const sameMonth = sm === em
  const sameDay = sameMonth && sd === ed
  const note = isRanking
    ? [
        item.deducts ? `扣除 ${item.deducts.labelZh}` : '',
        (item.qualifiers ?? []).map((q) => `资格赛：${q.datesLabel} · ${q.city}`).join('；'),
      ].filter(Boolean).join(' · ')
    : (item.noteZh || '')
  return (
    <li
      className={cx(
        'agenda-row',
        item.status === 'in_progress' && 'is-live',
        item.isNext && 'is-next',
        item.status === 'finished' && 'opacity-80',
      )}
      data-testid={`agenda-${item.id}`}
      data-status={item.status}
      title={note || undefined}
    >
      <div className="agenda-date">
        <div className="agenda-day">{Number(sd)}</div>
        <div className="agenda-month">
          {Number(sm)}月{!sameDay ? (sameMonth ? `–${Number(ed)}` : `–${Number(em)}.${Number(ed)}`) : ''}
        </div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-[13.5px] font-semibold leading-snug text-ink">{item.nameZh}</span>
          {item.status === 'in_progress' && (
            <span className="pill border border-danger/30 bg-danger/10 text-danger">
              <i className="live-dot is-live !h-1.5 !w-1.5" aria-hidden="true" />
              进行中
            </span>
          )}
          {item.isNext && <span className="pill border border-accent/35 bg-accent/10 text-accent">下一站</span>}
          {isRanking ? (
            item.status !== 'finished' && <span className="pill border border-line bg-panel2 text-muted">排名赛</span>
          ) : (
            <span className="pill border border-violet/35 bg-violet/10 text-violet">邀请赛 · 不计/不扣积分</span>
          )}
          {item.status === 'finished' && <span className="text-[10.5px] text-muted">{item.tagZh || '已完赛'}</span>}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted">
          <span className="num">{item.datesLabel}</span>
          <span className="inline-flex min-w-0 items-center gap-1">
            <MapPin className="h-3 w-3 shrink-0" />
            <span className="truncate">{(item.venue ? `${item.venue} · ` : '')}{item.city}, {item.countryZh}</span>
          </span>
          {isRanking && item.deducts && showDeducts !== false && (
            <span className={cx('num', item.status === 'in_progress' || item.isNext ? 'text-accent' : item.status === 'finished' ? '' : 'text-warn')}>
              {item.status === 'in_progress' || item.isNext
                ? `已按本站结算 · ${item.deducts.labelZh}`
                : item.status === 'finished'
                  ? `已结算 · 扣 ${item.deducts.labelZh}`
                  : `届时扣 ${item.deducts.labelZh}`}
            </span>
          )}
          {item.prizeWinner ? (
            <span className="num inline-flex items-center gap-1 text-gold">
              <Trophy className="h-3 w-3" />冠军 {fmtMoney(item.prizeWinner)}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  )
}

export function ScheduleView({ schedule }: { schedule: ScheduleDoc }) {
  const groups: { month: string; items: ScheduleItem[] }[] = []
  for (const item of schedule.remaining) {
    const key = monthLabel(item.start)
    const g = groups.find((x) => x.month === key)
    if (g) g.items.push(item)
    else groups.push({ month: key, items: [item] })
  }
  const finished = schedule.finished ?? []

  return (
    <div className="space-y-5" data-testid="schedule-view">
      {schedule.current.length > 0 && (
        <section>
          <div className="mb-1.5 flex items-center gap-2 px-1">
            <h2 className="flex items-center gap-1.5 text-[13px] font-bold text-ink">
              <i className="live-dot is-live" aria-hidden="true" />
              正在进行
            </h2>
            <span className="h-px flex-1 bg-line" />
          </div>
          <div className="sheet">
            <ul>
              {schedule.current.map((it) => (
                <AgendaRow key={it.id} item={it} showDeducts />
              ))}
            </ul>
          </div>
        </section>
      )}

      {groups.map((g) => (
        <section key={g.month}>
          <div className="mb-1.5 flex items-center gap-2 px-1">
            <h2 className="text-[12px] font-bold tracking-[0.06em] text-ink2">{g.month}</h2>
            <span className="h-px flex-1 bg-line" />
            <span className="num text-[10.5px] text-muted">{g.items.length} 站</span>
          </div>
          <div className="sheet">
            <ul>
              {g.items.map((it) => (
                <AgendaRow key={it.id} item={it} showDeducts />
              ))}
            </ul>
          </div>
        </section>
      ))}

      {schedule.nextSeason.events.length > 0 && (
        <details className="sheet px-3.5 py-2.5" data-testid="schedule-next-season">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold text-ink2">
            <CalendarDays className="h-3.5 w-3.5 text-muted" />
            {schedule.nextSeason.season.label} 赛季初赛程（已公布 {schedule.nextSeason.events.length} 站）
            <ChevronDown className="ml-auto h-3.5 w-3.5 text-muted" />
          </summary>
          <div className="mt-2 -mx-3.5 border-t border-line">
            <ul>
              {schedule.nextSeason.events.map((it) => (
                <AgendaRow key={it.id} item={it} />
              ))}
            </ul>
          </div>
        </details>
      )}

      {finished.length > 0 && (
        <details className="sheet px-3.5 py-2.5" data-testid="schedule-finished">
          <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold text-ink2">
            <CalendarDays className="h-3.5 w-3.5 text-muted" />
            已完赛（{finished.length}）
            <span className="ml-auto text-[10.5px] font-normal text-muted">最近结束在前 · 已结算</span>
            <ChevronDown className="h-3.5 w-3.5 text-muted" />
          </summary>
          <div className="mt-2 -mx-3.5 border-t border-line">
            <ul>
              {finished.map((it) => (
                <AgendaRow key={it.id} item={it} />
              ))}
            </ul>
          </div>
        </details>
      )}

      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[10.5px] text-muted">
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2 w-2 rounded-full bg-brand" />排名赛：计入世界排名，本站结束时扣两年前同站积分</span>
        <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2 w-2 rounded-full bg-violet" />邀请赛：不计 / 不扣积分，仅作日历提醒</span>
        <span>日期为当地赛期</span>
      </p>
    </div>
  )
}
