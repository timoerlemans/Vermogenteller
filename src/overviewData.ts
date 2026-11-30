import { history, isDebt, kinds, monthlyReturns, previousMonth, returns, snapshot, type Kind, type Ledger } from './ledger.ts'

export type OverviewRange = 3 | 6 | 12 | 'all'
type Month = { month: string; contribution: number | null; gain: number | null }

function firstDate(date: string, range: OverviewRange, dates: string[]) {
  if (range === 'all') return dates[0] ?? date
  const first = new Date(date.slice(0, 7) + '-01T00:00:00Z')
  first.setUTCMonth(first.getUTCMonth() - (range - 1))
  return first.toISOString().slice(0, 10)
}

function monthlySeries(data: Ledger, from: string, date: string): Month[] {
  const firstMonth = from.slice(0, 7)
  const lastMonth = date.slice(0, 7)
  const values = new Map(monthlyReturns(data, date)
    .filter(row => row.month >= firstMonth)
    .map(row => [row.month, row]))
  if (!values.size) return []

  const cursor = new Date(firstMonth + '-01T00:00:00Z')
  const end = new Date(lastMonth + '-01T00:00:00Z')
  const months: Month[] = []
  while (cursor <= end) {
    const month = cursor.toISOString().slice(0, 7)
    months.push(values.get(month) ?? { month, contribution: null, gain: null })
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return months
}

export function deriveOverview(data: Ledger, date: string, range: OverviewRange, trendAssetId: string) {
  const dates = [...new Set(data.measurements.map(row => row.date).filter(point => point <= date))].sort()
  const from = firstDate(date, range, dates)
  const current = snapshot(data, date)
  const boundary = previousMonth(date)
  const hasComparison = dates.some(point => point <= boundary) && dates.some(point => point > boundary)
  const delta = hasComparison ? current.total - snapshot(data, boundary).total : null

  const byKind = new Map<Kind, number>()
  for (const row of current.rows) {
    if (!isDebt(row.kind) && row.cents > 0) byKind.set(row.kind, (byKind.get(row.kind) ?? 0) + row.cents)
  }
  const grouped = [...byKind].map(([kind, value]) => ({ kind, name: kinds[kind], value }))
    .sort((a, b) => b.value - a.value)
  const splitTotal = grouped.reduce((sum, row) => sum + row.value, 0)

  const chart = dates.filter(point => point >= from).map(point => {
    const values = snapshot(data, point)
    return { date: point, total: values.total, debt: values.debts }
  })
  const selectedAsset = data.assets.find(row => row.id === trendAssetId) ?? data.assets[0]
  const assetChart = selectedAsset ? history(data, selectedAsset.id)
    .filter(row => row.date >= from && row.date <= date)
    .map(row => ({ date: row.date, balance: row.cents })) : []
  const debtChange = chart.length > 1 ? { from: chart[0].date, cents: chart.at(-1)!.debt - chart[0].debt } : null

  const goals = data.preferences.goals.map(goal => {
    const value = snapshot(data, date, goal.assetIds).total
    const pct = Math.round(value / goal.cents * 100)
    const assetNames = data.assets.filter(row => goal.assetIds.includes(row.id)).map(row => row.name)
    return { id: goal.id, name: goal.name, cents: goal.cents, value, pct, remaining: Math.max(0, goal.cents - value), assetNames }
  })

  return {
    current, hasStand: dates.length > 0, delta, grouped, splitTotal, goals, chart, debtChange, selectedAsset, assetChart,
    hasInvestments: data.assets.some(row => row.kind === 'investment'),
    hasDebt: data.assets.some(row => isDebt(row.kind)),
    monthly: monthlySeries(data, from, date),
    periodRows: returns(data, date).reverse(),
  }
}
