import { useId, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChartNoAxesCombined, CreditCard, Download, Flag, HandCoins, House, Landmark, PencilLine, Plus, Wallet } from 'lucide-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent';
import { compactEuros, dateLabel, decimal, euros, monthYear, signed, wholeEuros } from './format.ts';
import { kinds } from './labels.ts';
import type { Ledger } from './types/ledger.ts';
import { chartSeriesKeys, chartSeriesOf, debtSeriesKeys, debtSeriesOf, overviewOf, rangeOf, type ChartSeries, type DebtSeries, type OverviewModel, type OverviewRange } from './overviewData.ts';
import { saveFile } from './browser.ts';
import { statementImage, statementTitle } from './share.ts';
import { useStoredValue } from './useStoredValue.ts';
import { AssetIcon, assetColor, DateControl, kindColor, Empty, TableScroll } from './ui.tsx';
import type { ChartRow, MonthStatement } from './types/overview.ts';

const chartTip = (value: ValueType | undefined, name: NameType | undefined) => [euros(Number(value ?? 0)), String(name ?? '')];
const ranges = [
  { value: 3, short: '3M', extra: ' (3 maanden)' },
  { value: 6, short: '6M', extra: ' (6 maanden)' },
  { value: 12, short: '1J', extra: ' (1 jaar)' },
  { value: 36, short: '3J', extra: ' (3 jaar)' },
  { value: 60, short: '5J', extra: ' (5 jaar)' },
  { value: 'all', short: 'Alles' },
] as const;
// The names match the summary cards; the colors match their icons. short and extra make up the toggle button.
// The colors are CSS variables of styles.css, so they follow the theme.
const chartSeriesLabels: Record<ChartSeries, { short: string; extra?: string; name: string; stroke: string; fill: string }> = {
  total: { short: 'Totaal', extra: ' vermogen', name: 'Totaal vermogen', stroke: 'var(--series-total)', fill: 'var(--series-total-fill)' },
  liquid: { short: 'Liquide', extra: ' middelen', name: 'Liquide middelen', stroke: 'var(--series-liquid)', fill: 'var(--series-liquid-fill)' },
  direct: { short: 'Direct', extra: ' beschikbare middelen', name: 'Direct beschikbare middelen', stroke: 'var(--series-direct)', fill: 'var(--series-direct-fill)' },
  investments: { short: 'Beleggingen', name: 'Beleggingen', stroke: 'var(--series-investments)', fill: 'var(--series-investments-fill)' },
};
const debtSeriesLabels: Record<DebtSeries, { short: string; extra?: string; name: string }> = {
  debt: { short: 'Beide', extra: ' (schulden en hypotheek)', name: 'Schulden en hypotheek' },
  loans: { short: 'Zonder hypotheek', extra: ' (alleen schulden)', name: 'Schulden zonder hypotheek' },
  mortgage: { short: 'Hypotheek', name: 'Hypotheek' },
};

const grid = <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="4 5" />;
const yAxis = <YAxis tickFormatter={compactEuros} axisLine={false} tickLine={false} width={62} tick={{ fill: 'var(--muted)', fontSize: 12 }} />;
const xAxis = () => <XAxis dataKey="label" axisLine={false} tickLine={false} tickMargin={11} minTickGap={14} tick={{ fill: 'var(--muted)', fontSize: 12 }} />;
// Recharts gives the tooltip a white background of its own; this one follows the theme.
const tipStyle = { borderRadius: 12, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--ink)' };
const tooltip = <Tooltip formatter={chartTip} contentStyle={tipStyle} />;

/**
 * A row of toggle buttons that choose what a chart shows. A button shows short and continues with extra for screen
 * readers only, so its name starts with the visible text and voice control can say what is on screen ("click 3M").
 */
function Segmented<T extends string | number>({ label, options, value, onChoose }: {
  label: string; options: readonly { value: T; short: string; extra?: string }[]; value: T; onChoose: (value: T) => void;
}) {
  return <div className="segmented" role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChoose(option.value)}>
      {option.short}{option.extra && <span className="visually-hidden">{option.extra}</span>}
    </button>)}
  </div>;
}

function RangePicker({ label, range, setRange }: { label: string; range: OverviewRange; setRange: (range: OverviewRange) => void }) {
  return <Segmented label={label} options={ranges} value={range} onChoose={setRange} />;
}

/** The text version of a chart: the points it shows, folded away under a summary. Shows nothing without rows. */
function ChartData({ summary, rows }: { summary: string; rows: ChartRow[] }) {
  return rows.length > 0 && <details className="chart-data"><summary>{summary}</summary>
    <ul className="holdings">{rows.map(row => <li key={row.key}><span>{row.label}</span><strong>{row.value}</strong></li>)}</ul>
  </details>;
}

/** Rows for ChartData of points by date; a point without an amount is left out, as the chart leaves it out. */
function dateRows<T extends { date: string }>(points: readonly T[], cents: (point: T) => number | null): ChartRow[] {
  return points.flatMap(point => {
    const value = cents(point);
    return value === null ? [] : [{ key: point.date, label: dateLabel(point.date), value: euros(value) }];
  });
}

function Breakdown({ rows }: { rows: OverviewModel['current']['rows'] }) {
  return <details className="balance-details"><summary>Meetellende posten ({rows.length})</summary>
    {rows.length > 0 && <ul className="holdings">{rows.map(row =>
      <li key={row.id}><span>{row.name}</span><b>{euros(row.shown)}</b></li>
    )}</ul>}
  </details>;
}

function Insights({ insights: { month, lifetime, milestones: marks } }: { insights: NonNullable<OverviewModel['insights']> }) {
  const label = (value: string) => monthYear(value);
  return <>
    <article className="panel insight-card"><h2>Afgelopen maand</h2><p className="insight-sub">{label(month.month)}</p>
      {month.contribution === null ? <p className="chart-empty">Nog geen volledige inleg en rendement voor {label(month.month)}.</p> : <dl>
        {/* The explanation sits in the dd of its value, the only content a dl group may hold besides dt and dd. */}
        <div><dt>Inleg</dt><dd><span>{signed(month.contribution)}</span>
          {month.change.contribution !== null &&
            <small>{signed(month.change.contribution)} t.o.v. {label(month.previous!.month)}</small>}</dd></div>
        <div><dt>Rendement</dt><dd><span className={month.gain! < 0 ? 'negative' : 'positive'}>{signed(month.gain!)}</span>
          {month.change.gain !== null &&
            <small>{signed(month.change.gain)} t.o.v. {label(month.previous!.month)}</small>}</dd></div>
      </dl>}
    </article>
    <article className="panel insight-card"><h2>Totaal rendement</h2><p className="insight-sub">Over alle bekende perioden</p>
      {lifetime ? <dl>
        <div><dt>Ingelegd</dt><dd><span>{signed(lifetime.contribution)}</span></dd></div>
        <div><dt>Rendement</dt><dd><span className={lifetime.gain < 0 ? 'negative' : 'positive'}>{signed(lifetime.gain)}</span>
          {lifetime.pct !== null && <small>{decimal(lifetime.pct)}% van beginsaldo plus inleg</small>}</dd></div>
      </dl> : <p className="chart-empty">Leg inleg vast om je rendement te zien.</p>}
    </article>
    {marks && <article className="panel insight-card"><h2>Mijlpalen</h2>
      <p className="insight-sub">Elke {wholeEuros(marks.step)} nettovermogen</p>
      <p className="milestone-next"><strong>{euros(marks.next.remaining)}</strong> tot {wholeEuros(marks.next.cents)}</p>
      <progress max={100} value={marks.bar} aria-label={'Voortgang naar ' + euros(marks.next.cents)}>{marks.next.pct}%</progress>
      {marks.reached.length > 0 ? <ul className="milestones">{marks.reached.slice(-4).reverse().map(mark =>
        <li key={mark.cents}><Flag size={14} /><b>{wholeEuros(mark.cents)}</b><span>{dateLabel(mark.date)}</span></li>)}</ul>
        : <p className="field-note">Nog geen mijlpaal behaald sinds je eerste stand.</p>}
    </article>}
  </>;
}

function Statement({ statement }: { statement: MonthStatement }) {
  const [error, setError] = useState('');
  const titleId = useId();
  const { rows, totals } = statement;
  const tone = (cents: number | null) => cents === null || cents === 0 ? '' : cents < 0 ? 'negative' : 'positive';
  const amount = (cents: number | null, sign = false) => cents === null ? '–' : sign ? signed(cents) : euros(cents);
  async function download() {
    setError('');
    try { saveFile(await statementImage(statement), 'vermogenteller-' + statement.month + '.png'); } catch (error) { setError(error instanceof Error ? error.message : String(error)); }
  }
  return <article className="panel statement-panel">
    <div className="card-heading"><div><h2 id={titleId}>{statementTitle(statement)}</h2><p>Stand op {dateLabel(statement.date)}, vergeleken met de vorige maand</p></div>
      <button type="button" className="button secondary" onClick={download}><Download size={17} /> Download als afbeelding</button></div>
    {error && <p className="error" role="alert">{error}</p>}
    <TableScroll labelledBy={titleId}><table className="statement">
      <thead><tr><th scope="col">Post</th><th scope="col">Saldo</th><th scope="col">Verschil</th><th scope="col">Inleg</th><th scope="col">Rendement</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <th scope="row"><i className="asset-swatch" style={{ background: assetColor(row) }} aria-hidden="true" />{row.name}{row.closed && <small> (gesloten)</small>}</th>
        <td>{amount(row.shown)}</td>
        <td className={tone(row.change)}>{amount(row.change, true)}</td>
        <td>{amount(row.contribution, true)}</td>
        <td className={tone(row.gain)}>{amount(row.gain, true)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Vermogen</th><td>{euros(totals.total)}</td><td className={tone(totals.change)}>{amount(totals.change, true)}</td>
        <td>{amount(totals.contribution, true)}</td><td className={tone(totals.gain)}>{amount(totals.gain, true)}</td></tr></tfoot>
    </table></TableScroll>
    <dl className="statement-totals">
      <div><dt>Bezittingen</dt><dd>{euros(totals.assets)}</dd></div>
      <div><dt>Schulden</dt><dd>{euros(totals.debts)}</dd></div>
      {totals.repaid !== null && <div><dt>{totals.repaid < 0 ? 'Bijgeleend' : 'Afgelost'}</dt><dd>{euros(Math.abs(totals.repaid))}</dd></div>}
    </dl>
  </article>;
}

export function Overview({ data, date, setDate, max, start, update, settings, assets }: {
  data: Ledger; date: string; setDate: (date: string) => void; max: string;
  start: () => void; update: () => void; settings: () => void; assets: () => void;
}) {
  const [range, setRange] = useStoredValue<OverviewRange>('vermogenteller.grafiekperiode', value => rangeOf(value, 12));
  const [debtRange, setDebtRange] = useStoredValue<OverviewRange>('vermogenteller.schuldperiode', value => rangeOf(value, 'all'));
  const [trendAsset, setTrendAsset] = useState('');
  const [storedSeries, setShownSeries] = useStoredValue('vermogenteller.grafiekreeks', chartSeriesOf);
  const [storedDebtSeries, setDebtSeries] = useStoredValue('vermogenteller.schuldreeks', debtSeriesOf);
  const view = overviewOf(data, date, { range, debtRange, trendAssetId: trendAsset, series: storedSeries, debtSeries: storedDebtSeries });
  const { current, hasStand, delta, grouped, splitTotal, goals, statement, insights, debt, contributions } = view;
  const shownLabel = chartSeriesLabels[view.wealth.series];
  const chart = view.wealth.points;
  const { selected: selectedAsset, points: assetChart } = view.asset;

  if (!data.assets.length) { return <><div className="section-heading"><div><h1>Vermogensoverzicht</h1></div></div>
    <Empty title="Je vermogen begint hier"
    action={<button className="button primary" onClick={start}><Plus size={18} /> Eerste post toevoegen</button>}>
    Voeg een rekening, belegging, woning, hypotheek of andere schuld toe om je vermogen te volgen.
    </Empty></>; }

  return <>
    <div className="section-heading overview-heading">
      <div><h1>Vermogensoverzicht</h1><p>Volg je bezittingen, schulden en doelen op één plek.</p></div>
      <div className="heading-actions">
        <DateControl ariaLabel="Peildatum overzicht" value={date} max={max} onChange={setDate} />
        <button className="button primary" onClick={update}><PencilLine size={19} /> Bijwerken</button>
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
      <article className="summary-card debt-total"><div className="summary-top"><span className="summary-icon debt"><HandCoins size={20} /></span><span>Totale schulden</span></div>
        <strong>{hasStand ? euros(current.debts) : '—'}</strong>
        <p className="summary-note">Het openstaande bedrag van al je schulden.</p>
        <Breakdown rows={current.debtRows} />
      </article>
      <article className="summary-card"><div className="summary-top"><span className="summary-icon debt"><House size={19} /></span><span>Hypotheek</span></div>
        <strong>{hasStand ? euros(current.mortgage) : '—'}</strong>
        <p className="summary-note">Openstaand op je hypotheken.</p>
        <Breakdown rows={current.mortgageRows} />
      </article>
      <article className="summary-card"><div className="summary-top"><span className="summary-icon debt"><CreditCard size={19} /></span><span>Overig</span></div>
        <strong>{hasStand ? euros(current.otherDebts) : '—'}</strong>
        <p className="summary-note">Openstaand op je overige schulden.</p>
        <Breakdown rows={current.otherDebtRows} />
      </article>
    </section>

    <section className="dashboard-grid" aria-label="Grafieken">
      <article className="panel chart-panel wealth-panel">
        <div className="card-heading wealth-heading"><div><h2>{shownLabel.name} door de tijd</h2><p>Stand per peildatum</p></div>
          <div className="chart-controls">
            <RangePicker label="Grafiekperiode" range={range} setRange={setRange} />
            <Segmented label="Grafiekreeks" options={chartSeriesKeys.map(key => ({ value: key, ...chartSeriesLabels[key] }))}
              value={view.wealth.series} onChoose={setShownSeries} />
          </div>
        </div>
        {chart.length ? <div className="main-chart" role="group" aria-label={'Grafiek ' + shownLabel.name.toLowerCase()}>
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chart} margin={{ left: 0, right: 12, top: 12, bottom: 4 }}>
              <defs><linearGradient id="wealth-gradient" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={shownLabel.fill} stopOpacity=".28" /><stop offset="100%" stopColor={shownLabel.fill} stopOpacity=".025" />
              </linearGradient></defs>
              {grid}{xAxis()}{yAxis}
              <Tooltip formatter={chartTip} contentStyle={tipStyle} labelFormatter={(_, payload) => payload[0] ? dateLabel(payload[0].payload.date) : ''} />
              {data.preferences.chart === 'line'
                ? <Area name={shownLabel.name} dataKey={view.wealth.series} type="monotone" stroke={shownLabel.stroke} strokeWidth={3} fill="url(#wealth-gradient)" dot={{ r: 3.5, fill: 'var(--surface)', strokeWidth: 2 }} isAnimationActive={false} />
                : <Bar name={shownLabel.name} dataKey={view.wealth.series} fill={shownLabel.fill} radius={[5, 5, 0, 0]} isAnimationActive={false} />}
            </ComposedChart>
          </ResponsiveContainer>
        </div> : <p className="chart-empty">Geen metingen in deze periode.</p>}
        {view.note && <p className="overview-note"><b>Notitie bij {dateLabel(view.note.date)}</b> {view.note.text}</p>}
        <ChartData summary="Peildata en bedragen" rows={dateRows(chart, point => point[view.wealth.series])} />
      </article>

      <article className="panel distribution-panel">
        <div className="card-heading"><div><h2>Verdeling bezittingen</h2><p>Op de gekozen peildatum</p></div></div>
        {grouped.length ? <>
          <div className="donut" role="group" aria-label="Grafiek verdeling bezittingen">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart><Pie data={grouped} dataKey="value" nameKey="name" innerRadius="69%" outerRadius="95%" paddingAngle={3} stroke="none" isAnimationActive={false}>
                {grouped.map(row => <Cell key={row.kind} fill={kindColor(row.kind)} />)}
              </Pie>{tooltip}</PieChart>
            </ResponsiveContainer>
            <div className="donut-label"><span>Positieve saldi</span><strong>{euros(splitTotal)}</strong></div>
          </div>
          <ul className="legend">{grouped.map(row => <li key={row.kind}>
            <i style={{ background: kindColor(row.kind) }} /><span>{row.name}</span><b>{euros(row.value)}</b>
          </li>)}</ul>
        </> : <p className="chart-empty">Geen positieve bezittingen op deze datum.</p>}
      </article>

      {contributions && <article className="panel chart-panel">
        <div className="card-heading"><div><h2>Inleg en rendement</h2><p>Bedragen toe te rekenen aan één kalendermaand</p></div></div>
        {contributions.monthly.length > 0 && <><div className="secondary-chart" role="group" aria-label="Grafiek inleg en rendement per maand">
          <ResponsiveContainer width="100%" height="100%"><BarChart data={contributions.monthly} margin={{ right: 12 }}>
            {grid}{xAxis()}{yAxis}
            <Tooltip formatter={chartTip} contentStyle={tipStyle} cursor={{ fill: 'var(--tint)' }} labelFormatter={label => {
              // The axis shows short labels; the tooltip looks the month up by its label, which is unique within a period.
              const month = contributions.monthly.find(row => row.label === label)?.month;
              return month ? monthYear(month) : String(label);
            }} />
            <Bar dataKey="contribution" name="Netto-inleg" fill="var(--chart-purple)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="gain" name="Rendement" fill="var(--chart-peach)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart></ResponsiveContainer>
        </div><div className="key"><span><i className="purple-dot" /> Netto-inleg</span><span><i className="peach-dot" /> Rendement</span></div>
          {/* Months without any amount are gaps in the chart; over a long range they would fill the list, so it skips them. */}
          <ChartData summary="Maanden en bedragen" rows={contributions.monthly.filter(row => row.contribution !== null || row.gain !== null).map(row => ({
            key: row.month, label: monthYear(row.month),
            value: 'Inleg ' + (row.contribution === null ? 'onbekend' : signed(row.contribution))
              + ' · Rendement ' + (row.gain === null ? 'onbekend' : signed(row.gain)),
          }))} /></>}
        {contributions.periods.length ? <details open={contributions.monthly.length === 0}><summary>Bekijk de gemeten perioden</summary>
          <ul className="holdings">{contributions.periods.map(row => <li key={row.assetId + row.from + row.to}>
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
        {selectedAsset && assetChart.length > 0 ? <><div className="secondary-chart" role="group" aria-label={'Grafiek ' + selectedAsset.name}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={assetChart} margin={{ right: 12, top: 8 }}>
              {grid}{xAxis()}{yAxis}
              <Tooltip formatter={chartTip} contentStyle={tipStyle} labelFormatter={(_, payload) => payload[0] ? dateLabel(payload[0].payload.date) : ''} />
              <Area name={selectedAsset.name} dataKey="balance" stroke={assetColor(selectedAsset)} fill="var(--chart-area)"
                strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
          <ChartData summary="Peildata en standen" rows={dateRows(assetChart, point => point.balance)} />
        </> : <p className="chart-empty">Geen metingen voor deze post in de gekozen periode.</p>}
      </article>

      {debt && <article className="panel chart-panel">
        <div className="card-heading wealth-heading"><div><h2>Schuldverloop</h2><p>Openstaand bedrag en verandering tussen metingen</p></div>
          <div className="chart-controls">
            <RangePicker label="Periode schuldverloop" range={debtRange} setRange={setDebtRange} />
            {debt.choosable && <Segmented label="Schuldreeks" options={debtSeriesKeys.map(key => ({ value: key, ...debtSeriesLabels[key] }))}
              value={debt.series} onChoose={setDebtSeries} />}
          </div>
        </div>
        {debt.points.length ? <><div className="secondary-chart" role="group" aria-label={'Grafiek ' + debtSeriesLabels[debt.series].name.toLowerCase()}><ResponsiveContainer width="100%" height="100%">
          <AreaChart data={debt.points} margin={{ right: 12 }}>{grid}{xAxis()}{yAxis}{tooltip}
            <Area type="stepAfter" dataKey={debt.series} name={debtSeriesLabels[debt.series].name} stroke="var(--chart-debt)" fill="var(--chart-debt-area)" isAnimationActive={false} />
          </AreaChart>
        </ResponsiveContainer></div>
          {debt.change && <p className="chart-foot">{signed(debt.change.cents)} sinds {monthYear(debt.change.from)}</p>}
          <ChartData summary="Peildata en openstaande bedragen" rows={dateRows(debt.points, point => point[debt.series])} /></>
          : <p className="chart-empty">Geen schulden gemeten in deze periode.</p>}
      </article>}
    </section>

    <article className="panel holdings-panel">
      <div className="card-heading"><div><h2>Je bezittingen en schulden</h2><p>Laatst gemeten stand per post</p></div>
        <button className="text-button" onClick={assets}>Alle posten <ArrowRight size={16} /></button>
      </div>
      {current.rows.length ? <ul className="holdings">{current.rows.map(row => <li key={row.id}>
        <AssetIcon kind={row.kind} /><div><b>{row.name}</b><span>{kinds[row.kind]} · {dateLabel(row.date)}</span></div>
        <strong>{euros(row.shown)}</strong>
      </li>)}</ul> : <p className="chart-empty">Geen standen op deze peildatum.</p>}
    </article>

    <section className="insight-grid" aria-label="Voortgang">
      {insights && <Insights insights={insights} />}

      {/* Without goals only an invitation, so the panel keeps to its content instead of matching the row's height. */}
      <article className={'panel goal-panel' + (goals.length ? '' : ' compact')}><div className="card-heading">
        <div><h2>Spaardoelen</h2>{goals.length > 0 && <p>Voortgang op de gekozen peildatum</p>}</div><span className="summary-icon peach"><Flag size={19} /></span>
      </div>
        {goals.map(goal => <section className="goal-progress" key={goal.id}>
          <h3>{goal.name}</h3>
          {goal.kind === 'debt-free'
            ? <><p className="goal-balance">{goal.remaining === null ? 'Geen volledige stand op deze peildatum.'
                : goal.remaining === 0 ? <strong>Schuldenvrij</strong>
                  : <><strong>{euros(goal.remaining)}</strong> af te lossen</>}</p>
              {goal.pct !== null && <>
                <progress max={100} value={goal.pct} aria-label={'Aflosvoortgang van ' + goal.name}>{goal.pct}%</progress>
                <div className="goal-meta"><b>{euros(goal.repaid ?? 0)} afgelost ({decimal(goal.pct)}%)</b>
                  <span>{goal.assetNames.length > 1 ? 'Hoogste schuldstanden samen' : 'Hoogste schuldstand'} {euros(goal.peak)}</span></div>
              </>}</>
            : <><p className="goal-balance"><strong>{euros(goal.value)}</strong> van {euros(goal.cents)}</p>
              <progress max={100} value={goal.bar} aria-label={'Voortgang van ' + goal.name}>{goal.pct}%</progress>
              <div className="goal-meta"><b>{decimal(goal.pct)}% bereikt</b><span>{goal.remaining ? euros(goal.remaining) + ' te gaan' : 'Doel bereikt'}</span></div></>}
          <p>{goal.assetNames.join(', ')}</p>
        </section>)}
        {!goals.length && <p>Stel een streefbedrag in en kies de posten die meetellen.</p>}
        <button className="text-button" onClick={settings}>{goals.length ? 'Spaardoelen beheren' : 'Spaardoel instellen'} <ArrowRight size={16} /></button>
      </article>
    </section>

    {statement.rows.length > 0 && <Statement statement={statement} />}
  </>;
}
