import { useState } from 'react'
import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarDays, ChartNoAxesCombined, Flag, Landmark, Plus, Wallet } from 'lucide-react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { dateLabel, euros, isDebt, kinds, monthlyReturns, previousMonth, returns, signed, snapshot, type Ledger } from './ledger.ts'
import { AssetIcon, colors, Empty } from './ui.tsx'

const compact = new Intl.NumberFormat('nl-NL', { notation: 'compact', maximumFractionDigits: 1 })
const monthLabel = new Intl.DateTimeFormat('nl-NL', { month: 'short', timeZone: 'UTC' })
const monthYear = new Intl.DateTimeFormat('nl-NL', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const shortDate = (date: string) => monthLabel.format(new Date(date)).replace('.', '')
const moneyTick = (cents: number) => '€ ' + compact.format(cents / 100)
const chartTip = (value: number, name: string) => [euros(value), name]

const grid = <CartesianGrid vertical={false} stroke="#eeeaf3" strokeDasharray="4 5" />
const yAxis = <YAxis tickFormatter={moneyTick} axisLine={false} tickLine={false} width={62} tick={{ fill: '#716981', fontSize: 12 }} />
const xAxis = (key = 'label') => <XAxis dataKey={key} axisLine={false} tickLine={false} tickMargin={11} minTickGap={14} tick={{ fill: '#716981', fontSize: 12 }} />
const tooltip = <Tooltip formatter={chartTip} contentStyle={{ borderRadius: 12, border: '1px solid #e9e3ee' }} />

function Breakdown({ rows }: { rows: ReturnType<typeof snapshot>['rows'] }) {
  return <details className="balance-details"><summary>Meetellende posten ({rows.length})</summary>
    {rows.length > 0 && <ul className="holdings">{rows.map(row =>
      <li key={row.id}><span>{row.name}</span><b>{euros(isDebt(row.kind) ? -row.cents : row.cents)}</b></li>
    )}</ul>}
  </details>
}

export function Overview({ data, date, setDate, max, start, update, settings, assets }: {
  data: Ledger; date: string; setDate: (date: string) => void; max: string
  start: () => void; update: () => void; settings: () => void; assets: () => void
}) {
  const [range, setRange] = useState('1 jaar')
  const [trendAsset, setTrendAsset] = useState('')
  const dates = [...new Set(data.measurements.map(row => row.date))].sort()
  const current = snapshot(data, date)
  const boundary = previousMonth(date)
  const prior = snapshot(data, boundary)
  const hasStand = dates.some(point => point <= date)
  const hasComparison = dates.some(point => point <= boundary) && dates.some(point => point > boundary && point <= date)
  const delta = hasComparison ? current.total - prior.total : null
  const { goals } = data.preferences
  const distribution = current.rows.filter(row => !isDebt(row.kind) && row.cents > 0)
  const grouped = [...new Set(distribution.map(row => row.kind))].map(kind => ({
    kind, name: kinds[kind], value: distribution.filter(row => row.kind === kind).reduce((sum, row) => sum + row.cents, 0),
  })).sort((a, b) => b.value - a.value)
  const splitTotal = grouped.reduce((sum, row) => sum + row.value, 0)
  const startDate = new Date(date)
  startDate.setUTCDate(1)
  startDate.setUTCMonth(startDate.getUTCMonth() - (range === '3 maanden' ? 2 : range === '6 maanden' ? 5 : 11))
  const from = startDate.toISOString().slice(0, 10)
  const inRange = dates.filter(point => point <= date && (range === 'Alles' || point >= from))
  const chart = inRange.map(point => {
    const values = snapshot(data, point)
    return { label: shortDate(point), date: point, total: values.total, debt: values.debts }
  })
  const selectedAsset = data.assets.find(row => row.id === trendAsset) ?? data.assets[0]
  const assetChart = selectedAsset ? data.measurements
    .filter(row => row.assetId === selectedAsset.id && inRange.includes(row.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(row => ({ label: shortDate(row.date), date: row.date, balance: row.cents })) : []
  const periodRows = returns(data, date).reverse()
  const perMonth = monthlyReturns(data, date)
  const calendarMonth = new Date(date.slice(0, 7) + '-01T00:00:00Z')
  calendarMonth.setUTCMonth(calendarMonth.getUTCMonth() - 11)
  const monthly = Array.from({ length: 12 }, () => {
    const month = calendarMonth.toISOString().slice(0, 7)
    const row = perMonth.find(item => item.month === month)
    const item = { label: shortDate(month + '-01'), inleg: row?.contribution ?? null, rendement: row?.gain ?? null }
    calendarMonth.setUTCMonth(calendarMonth.getUTCMonth() + 1)
    return item
  }).slice(Math.max(0, 12 - (range === '3 maanden' ? 3 : range === '6 maanden' ? 6 : 12)))

  if (!data.assets.length) return <><div className="section-heading"><div><h1>Vermogensoverzicht</h1></div></div>
    <Empty title="Je vermogen begint hier"
    action={<button className="button primary" onClick={start}><Plus size={18} /> Eerste post toevoegen</button>}>
    Voeg een rekening, belegging, woning, hypotheek of andere schuld toe om je vermogen te volgen.
    </Empty></>

  return <>
    <div className="section-heading overview-heading">
      <div><h1>Vermogensoverzicht</h1><p>Volg je bezittingen, schulden en doelen op één plek.</p></div>
      <div className="heading-actions">
        <label className="date-control"><CalendarDays size={17} aria-hidden="true" /><span>Peildatum</span>
          <input type="date" aria-label="Peildatum overzicht" value={date} max={max}
            onChange={event => { if (event.target.validity.valid && event.target.value) setDate(event.target.value) }} />
        </label>
        <button className="button primary" onClick={update}><Plus size={19} /> Bijwerken</button>
      </div>
    </div>

    <section className="summary-grid" aria-label="Vermogen in cijfers">
      <article className="summary-card featured">
        <div className="summary-top"><span className="summary-icon"><ChartNoAxesCombined size={21} /></span><span>Totaal vermogen</span></div>
        <strong>{hasStand ? euros(current.total) : '—'}</strong>
        <div className="summary-note">
          {delta === null ? <span>Geen vergelijkingsstand</span> : <>
            <span className={'change ' + (delta < 0 ? 'negative' : '')}>{delta < 0 ? <ArrowDownRight size={14} /> : <ArrowUpRight size={14} />}{signed(delta)}</span>
            <span>t.o.v. vorige maand</span>
          </>}
        </div>
        <Breakdown rows={current.rows} />
      </article>
      <article className="summary-card"><div className="summary-top"><span className="summary-icon purple"><Landmark size={20} /></span><span>Liquide middelen</span></div>
        <strong>{hasStand ? euros(current.liquid) : '—'}</strong>
        <p className="summary-note">Direct beschikbaar of op korte termijn om te zetten.</p>
        <Breakdown rows={current.liquidRows} />
      </article>
      <article className="summary-card"><div className="summary-top"><span className="summary-icon peach"><Wallet size={19} /></span><span>Direct beschikbare middelen</span></div>
        <strong>{hasStand ? euros(current.direct) : '—'}</strong>
        <p className="summary-note">Het deel van je liquide middelen dat je meteen kunt gebruiken.</p>
        <Breakdown rows={current.directRows} />
      </article>
    </section>

    <section className="dashboard-grid">
      <article className="panel chart-panel">
        <div className="card-heading"><div><h2>Vermogen door de tijd</h2><p>Totaal vermogen per peildatum</p></div>
          <div className="segmented" aria-label="Grafiekperiode">
            {['3 maanden', '6 maanden', '1 jaar', 'Alles'].map((item, index) =>
              <button key={item} type="button" aria-pressed={range === item} aria-label={item} onClick={() => setRange(item)}>{['3M', '6M', '1J', 'Alles'][index]}</button>)}
          </div>
        </div>
        {chart.length ? <div className="main-chart" role="group" aria-label="Grafiek nettovermogen">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ left: 0, right: 12, top: 12, bottom: 4 }}>
              <defs><linearGradient id="wealth-gradient" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#9c85e3" stopOpacity=".28" /><stop offset="100%" stopColor="#9c85e3" stopOpacity=".025" />
              </linearGradient></defs>
              {grid}{xAxis()}{yAxis}
              <Tooltip formatter={chartTip} labelFormatter={(_, payload) => payload[0] ? dateLabel(payload[0].payload.date) : ''} />
              {data.preferences.chart === 'line'
                ? <Area name="Totaal vermogen" dataKey="total" type="monotone" stroke="#6950a9" strokeWidth={3} fill="url(#wealth-gradient)" dot={{ r: 3.5, fill: '#fff', strokeWidth: 2 }} isAnimationActive={false} />
                : <Bar name="Totaal vermogen" dataKey="total" fill="#8c77d2" radius={[5, 5, 0, 0]} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div> : <p className="chart-empty">Geen metingen in deze periode.</p>}
        {chart.length > 0 && <details className="chart-data"><summary>Peildata en bedragen</summary>
          <ul className="holdings">{chart.map(point => <li key={point.date}><span>{dateLabel(point.date)}</span><strong>{euros(point.total)}</strong></li>)}</ul>
        </details>}
      </article>

      <article className="panel distribution-panel">
        <div className="card-heading"><div><h2>Verdeling bezittingen</h2><p>Op de gekozen peildatum</p></div></div>
        {grouped.length ? <>
          <div className="donut" role="group" aria-label="Grafiek verdeling bezittingen">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart><Pie data={grouped} dataKey="value" nameKey="name" innerRadius="69%" outerRadius="95%" paddingAngle={3} stroke="none" isAnimationActive={false}>
                {grouped.map(row => <Cell key={row.kind} fill={colors[row.kind]} />)}
              </Pie>{tooltip}</PieChart>
            </ResponsiveContainer>
            <div className="donut-label"><span>Positieve saldi</span><strong>{euros(splitTotal)}</strong></div>
          </div>
          <ul className="legend">{grouped.map(row => <li key={row.kind}>
            <i style={{ background: colors[row.kind] }} /><span>{row.name}</span><b>{euros(row.value)}</b>
          </li>)}</ul>
        </> : <p className="chart-empty">Geen positieve bezittingen op deze datum.</p>}
      </article>

      <article className="panel holdings-panel">
        <div className="card-heading"><div><h2>Je bezittingen en schulden</h2><p>Laatst gemeten stand per post</p></div>
          <button className="text-button" onClick={assets}>Alle posten <ArrowRight size={16} /></button>
        </div>
        {current.rows.length ? <ul className="holdings">{current.rows.map(row => <li key={row.id}>
          <AssetIcon kind={row.kind} /><div><b>{row.name}</b><span>{kinds[row.kind]} · {dateLabel(row.date)}</span></div>
          <strong>{euros(isDebt(row.kind) ? -row.cents : row.cents)}</strong>
        </li>)}</ul> : <p className="chart-empty">Geen standen op deze peildatum.</p>}
      </article>

      <article className="panel goal-panel"><div className="card-heading">
        <div><h2>Spaardoelen</h2><p>Voortgang op de gekozen peildatum</p></div><span className="summary-icon peach"><Flag size={19} /></span>
      </div>
        {goals.map(goal => {
          const value = snapshot(data, date, goal.assetIds).total
          const pct = Math.round(value / goal.cents * 100)
          return <section className="goal-progress" key={goal.id}>
            <h3>{goal.name}</h3><p className="goal-balance"><strong>{euros(value)}</strong> van {euros(goal.cents)}</p>
            <progress max={100} value={Math.min(100, Math.max(pct, 0))} aria-label={'Voortgang van ' + goal.name}>{pct}%</progress>
            <div className="goal-meta"><b>{pct}% bereikt</b><span>{value < goal.cents ? euros(goal.cents - value) + ' te gaan' : 'Doel bereikt'}</span></div>
            <p>{data.assets.filter(row => goal.assetIds.includes(row.id)).map(row => row.name).join(', ')}</p>
          </section>
        })}
        {!goals.length && <p>Stel een streefbedrag in en kies de posten die meetellen.</p>}
        <button className="text-button" onClick={settings}>{goals.length ? 'Spaardoelen beheren' : 'Spaardoel instellen'} <ArrowRight size={16} /></button>
      </article>

      {data.assets.some(row => row.kind === 'investment') && <article className="panel chart-panel">
        <div className="card-heading"><div><h2>Inleg en rendement</h2><p>Bedragen toe te rekenen aan één kalendermaand</p></div></div>
        {perMonth.length > 0 && <><div className="secondary-chart">
          <ResponsiveContainer width="100%" height="100%"><BarChart data={monthly} margin={{ right: 12 }}>
            {grid}{xAxis()}{yAxis}{tooltip}<Bar dataKey="inleg" name="Netto-inleg" fill="#a391dc" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="rendement" name="Rendement" fill="#df9c7e" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart></ResponsiveContainer>
        </div><div className="key"><span><i className="purple-dot" /> Netto-inleg</span><span><i className="peach-dot" /> Rendement</span></div></>}
        {periodRows.length ? <details open={perMonth.length === 0}><summary>Bekijk de gemeten perioden</summary>
          <ul className="holdings">{periodRows.map(row => <li key={row.assetId + row.from + row.to}>
            <div><b>{row.name}</b><span>{dateLabel(row.from)} t/m {dateLabel(row.to)}</span>
              <span>Waardeverandering {signed(row.delta)}{row.contribution !== null && ' · Inleg ' + signed(row.contribution)}</span></div>
            <strong>{row.gain === null ? 'Rendement onbekend' : signed(row.gain)}</strong>
          </li>)}</ul></details> : <p className="chart-empty">Voeg een tweede meting toe om verandering te zien.</p>}
      </article>}

      <article className="panel chart-panel">
        <div className="card-heading"><div><h2>Per bezitting over tijd</h2><p>Gemeten standen van één post</p></div></div>
        <label className="field trend-select">Post<select value={selectedAsset?.id ?? ''} onChange={event => setTrendAsset(event.target.value)}>
          {data.assets.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        {assetChart.length ? <div className="secondary-chart">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={assetChart} margin={{ right: 12, top: 8 }}>
              {grid}{xAxis()}{yAxis}
              <Tooltip formatter={chartTip} labelFormatter={(_, payload) => payload[0] ? dateLabel(payload[0].payload.date) : ''} />
              <Area name={selectedAsset.name} dataKey="balance" stroke={colors[selectedAsset.kind]} fill="#f1ebf8"
                strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div> : <p className="chart-empty">Geen metingen voor deze post in de gekozen periode.</p>}
      </article>

      {data.assets.some(row => isDebt(row.kind)) && <article className="panel chart-panel">
        <div className="card-heading"><div><h2>Schuldverloop</h2><p>Openstaand bedrag en verandering tussen metingen</p></div></div>
        {chart.length ? <><div className="secondary-chart"><ResponsiveContainer width="100%" height="100%">
          <AreaChart data={chart} margin={{ right: 12 }}>{grid}{xAxis()}{yAxis}{tooltip}
            <Area type="stepAfter" dataKey="debt" name="Schulden" stroke="#9d674e" fill="#f4dfd4" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer></div>
          {chart.length > 1 && <p className="chart-foot">{signed(chart.at(-1)!.debt - chart[0].debt)} sinds {monthYear.format(new Date(chart[0].date))}</p>}</>
          : <p className="chart-empty">Geen schulden gemeten in deze periode.</p>}
      </article>}
    </section>
  </>
}
