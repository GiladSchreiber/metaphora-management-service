import { useMemo, useState } from 'react'
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { MonthPicker, PageHead } from '../components/workforce'
import { currentMonth } from '../lib/workforce/dates'
import { aggregateShifts, averagePerTransaction, buildTipMap, businessTips, dailyIncome, formatAmount, formatAverage, shabbatTimesFor, type ShabbatTimes } from '../lib/workforce/pay'
import { isWorker, type HolidayPeriod, type Shift, type Worker } from '../lib/workforce/types'
import { useWorkforceStore } from '../store/workforceStore'

const MONTH_ABBR = ['ינו', 'פבר', 'מרץ', 'אפר', 'מאי', 'יוני', 'יולי', 'אוג', 'ספט', 'אוק', 'נוב', 'דצמ']

type ChartView = 'daily' | 'monthly'

function shortMonth(month: string): string {
  const [year, value] = month.split('-')
  return `${MONTH_ABBR[Number(value) - 1]} ${year.slice(2)}`
}

/** Least-squares line through the values, for the dashed trend. */
function linearTrend(values: number[]): number[] {
  const n = values.length
  if (n < 2) return values
  const sumX = (n * (n - 1)) / 2
  const sumX2 = (n * (n - 1) * (2 * n - 1)) / 6
  const sumY = values.reduce((sum, value) => sum + value, 0)
  const sumXY = values.reduce((sum, value, index) => sum + index * value, 0)
  const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX)
  const intercept = (sumY - slope * sumX) / n
  return values.map((_, index) => Math.round(intercept + slope * index))
}

function percentChange(current: number, previous: number): number | null {
  return previous === 0 ? null : ((current - previous) / previous) * 100
}

function monthTotals(days: Shift[]) {
  const sum = (key: 'revenue' | 'cash' | 'credit') => days.reduce((total, shift) => total + (shift[key] ?? 0), 0)
  const revenue = sum('revenue')
  // Only days that reported a transaction count go into the average per transaction.
  const counted = days.filter(day => day.transactions)
  const transactions = counted.reduce((total, day) => total + (day.transactions ?? 0), 0)
  const countedRevenue = counted.reduce((total, day) => total + (day.revenue ?? 0), 0)
  return {
    revenue,
    cash: sum('cash'),
    credit: sum('credit'),
    average: days.length ? revenue / days.length : 0,
    days: days.length,
    transactions,
    perTransaction: averagePerTransaction(countedRevenue, transactions),
  }
}

function totalSalary(
  shifts: Shift[], workers: Worker[], month: string, getTimes: ShabbatTimes, holidays: HolidayPeriod[],
  tipMap: Map<string, Map<string, number>>,
): number {
  const monthShifts = shifts.filter(shift => shift.date.startsWith(month))
  return workers
    .filter(worker => worker.status === 'active' && isWorker(worker.roles))
    .reduce((sum, worker) => sum + aggregateShifts(
      monthShifts.filter(shift => shift.employeeId === worker.id), worker, tipMap, getTimes, holidays,
    ).salary, 0)
}

interface TooltipEntry { dataKey: string; name: string; value: number; color: string }

function ChartTooltip({ active, payload, label }: { active?: boolean; payload?: TooltipEntry[]; label?: string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="chart-tooltip">
      <p className="chart-tooltip-label">{label}</p>
      {payload.map(entry => (
        <p key={entry.dataKey} style={{ color: entry.color }}>{entry.name}: ₪{formatAmount(entry.value)}</p>
      ))}
    </div>
  )
}

function Change({ value }: { value: number | null }) {
  if (value === null) return null
  return (
    <span className={value >= 0 ? 'trend-up' : 'trend-down'}>
      {' '}{value >= 0 ? '▲' : '▼'}{Math.abs(value).toFixed(1)}%
    </span>
  )
}

export function OverviewPage() {
  const shifts = useWorkforceStore(state => state.shifts)
  const workers = useWorkforceStore(state => state.workers)
  const shabbatSettings = useWorkforceStore(state => state.shabbatSettings)
  const holidays = useWorkforceStore(state => state.holidays)
  const activeMonth = useWorkforceStore(state => state.activeMonth)
  const setMonth = useWorkforceStore(state => state.setActiveMonth)
  const [view, setView] = useState<ChartView>('daily')

  // The overview needs one month; "all time" from another page falls back to this month.
  const month = activeMonth || currentMonth()

  const allDays = useMemo(() => dailyIncome(shifts), [shifts])
  const daysByMonth = useMemo(() => {
    const map = new Map<string, Shift[]>()
    for (const day of allDays) {
      const key = day.date.slice(0, 7)
      map.set(key, [...(map.get(key) ?? []), day])
    }
    return map
  }, [allDays])

  const monthChoices = useMemo(
    () => [...new Set([currentMonth(), ...daysByMonth.keys()])].sort().reverse(),
    [daysByMonth],
  )

  const getTimes = useMemo(() => shabbatTimesFor(shabbatSettings), [shabbatSettings])
  const tipMap = useMemo(() => buildTipMap(shifts), [shifts])

  const current = useMemo(() => monthTotals(daysByMonth.get(month) ?? []), [daysByMonth, month])
  const lastYearMonth = `${Number(month.slice(0, 4)) - 1}${month.slice(4)}`
  const lastYear = useMemo(() => {
    const days = daysByMonth.get(lastYearMonth)
    return days?.length ? monthTotals(days) : null
  }, [daysByMonth, lastYearMonth])

  const tips = useMemo(() => {
    const inMonth = shifts.filter(shift => shift.date.startsWith(month))
    return {
      total: inMonth.reduce((sum, shift) => sum + (shift.tips ?? 0), 0),
      cash: inMonth.reduce((sum, shift) => sum + (shift.tipsCash ?? 0), 0),
      credit: inMonth.reduce((sum, shift) => sum + (shift.tipsCredit ?? 0), 0),
      // 30% of every pool, and the owners' shares.
      business: businessTips(shifts, workers, date => date.startsWith(month)),
    }
  }, [shifts, workers, month])
  const salary = useMemo(
    () => totalSalary(shifts, workers, month, getTimes, holidays, tipMap),
    [shifts, workers, month, getTimes, holidays, tipMap],
  )

  const dailyData = useMemo(() => {
    const days = [...(daysByMonth.get(month) ?? [])].sort((a, b) => a.date.localeCompare(b.date))
    const sums = days.map(day => day.revenue ?? 0)
    const trend = linearTrend(sums)
    return days.map((day, index) => ({
      name: `${Number(day.date.slice(8))}.${Number(day.date.slice(5, 7))}`,
      'סה"כ': sums[index],
      'מגמה': trend[index],
    }))
  }, [daysByMonth, month])

  const monthlyData = useMemo(() => {
    const months = [...daysByMonth.keys()].sort()
    const sums = months.map(key => monthTotals(daysByMonth.get(key)!).revenue)
    const trend = linearTrend(sums)
    return months.map((key, index) => ({ name: shortMonth(key), 'סה"כ': sums[index], 'מגמה': trend[index] }))
  }, [daysByMonth])

  const chartData = view === 'daily' ? dailyData : monthlyData
  const xInterval = Math.max(0, Math.ceil((chartData.length - 1) / 6) - 1)

  return (
    <main className="page">
      <PageHead title="סקירה">
        <MonthPicker value={month} onChange={setMonth} months={monthChoices} />
      </PageHead>

      <div className="stat-grid">
        <div className="stat-card">
          <span className="stat-label">סה"כ X</span>
          <span className="stat-value">₪{formatAmount(current.revenue)}</span>
          {lastYear && (
            <span className="stat-sub">
              {shortMonth(lastYearMonth)}: ₪{formatAmount(lastYear.revenue)}
              <Change value={percentChange(current.revenue, lastYear.revenue)} />
            </span>
          )}
        </div>
        <div className="stat-card">
          <span className="stat-label">ממוצע X ליום</span>
          <span className="stat-value">₪{formatAmount(current.average)}</span>
          {lastYear && (
            <span className="stat-sub">
              {shortMonth(lastYearMonth)}: ₪{formatAmount(lastYear.average)}
              <Change value={percentChange(current.average, lastYear.average)} />
            </span>
          )}
        </div>
        <div className="stat-card">
          <span className="stat-label">סה"כ מזומן</span>
          <span className="stat-value">₪{formatAmount(current.cash)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">סה"כ אשראי</span>
          <span className="stat-value">₪{formatAmount(current.credit)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">סה"כ טיפ</span>
          <span className="stat-value">₪{formatAmount(tips.total)}</span>
          {(tips.cash > 0 || tips.credit > 0) && (
            <span className="stat-sub">מזומן ₪{formatAmount(tips.cash)} · אשראי ₪{formatAmount(tips.credit)}</span>
          )}
          {tips.business > 0 && <span className="stat-sub">נשאר לעסק ₪{formatAmount(tips.business)}</span>}
        </div>
        <div className="stat-card">
          <span className="stat-label">עסקאות</span>
          <span className="stat-value">{current.transactions ? formatAmount(current.transactions) : '—'}</span>
          {lastYear?.transactions ? (
            <span className="stat-sub">
              {shortMonth(lastYearMonth)}: {formatAmount(lastYear.transactions)}
              <Change value={percentChange(current.transactions, lastYear.transactions)} />
            </span>
          ) : null}
        </div>
        <div className="stat-card">
          <span className="stat-label">ממוצע לעסקה</span>
          <span className="stat-value">{current.perTransaction != null ? `₪${formatAverage(current.perTransaction)}` : '—'}</span>
          {lastYear?.perTransaction != null && current.perTransaction != null && (
            <span className="stat-sub">
              {shortMonth(lastYearMonth)}: ₪{formatAverage(lastYear.perTransaction)}
              <Change value={percentChange(current.perTransaction, lastYear.perTransaction)} />
            </span>
          )}
        </div>
        <div className="stat-card">
          <span className="stat-label">סה"כ שכר</span>
          <span className="stat-value">₪{formatAmount(salary)}</span>
        </div>
      </div>

      <section className="chart-card">
        <div className="chart-head">
          <h3>הכנסות</h3>
          <div className="segmented">
            <button type="button" className={view === 'daily' ? 'on' : ''} onClick={() => setView('daily')}>יומי</button>
            <button type="button" className={view === 'monthly' ? 'on' : ''} onClick={() => setView('monthly')}>חודשי</button>
          </div>
        </div>
        {chartData.length === 0 ? (
          <p className="empty">אין עדיין נתוני קופה{view === 'daily' ? ' לחודש הזה' : ''}.</p>
        ) : (
          <div className="chart-wrap" dir="ltr">
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 8, left: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="overviewArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#e5867c" stopOpacity={0.24} />
                    <stop offset="95%" stopColor="#e5867c" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#33262a" vertical={false} />
                <XAxis dataKey="name" reversed tick={{ fill: '#ab9894', fontSize: 11 }} axisLine={false} tickLine={false} interval={xInterval} />
                <YAxis orientation="right" tick={{ fill: '#ab9894', fontSize: 11 }} axisLine={false} tickLine={false} tickFormatter={value => `₪${formatAmount(Number(value))}`} width={64} />
                <Tooltip content={<ChartTooltip />} cursor={false} />
                <Area type="monotone" dataKey='סה"כ' stroke="#e5867c" strokeWidth={2} fill="url(#overviewArea)" dot={false} activeDot={false} />
                <Line type="monotone" dataKey="מגמה" stroke="#ab9894" strokeWidth={1.5} strokeDasharray="5 3" dot={false} legendType="none" />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>
    </main>
  )
}
