import { availabilityLabels, defaultAvailability, isDebt, dateLabel, euros, inputCents, kinds, validate, type Ledger } from './ledger.ts'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const iterations = 600_000

function encode(bytes: Uint8Array) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function decode(value: string) {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0))
}

async function key(password: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  )
}

export async function encrypt(data: Ledger, password: string) {
  if (!password) throw new Error('Kies een back-upwachtwoord.')
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const secret = await key(password, salt)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, secret, encoder.encode(JSON.stringify(data)))
  return JSON.stringify({ format: 'vermogenteller', version: 1, salt: encode(salt), iv: encode(iv), data: encode(new Uint8Array(cipher)) })
}

export async function decrypt(text: string, password: string) {
  let plain: unknown
  try {
    const file = JSON.parse(text)
    if (file?.format !== 'vermogenteller' || file.version !== 1 ||
        ![file.salt, file.iv, file.data].every(value => typeof value === 'string')) throw new Error()
    const salt = decode(file.salt)
    const iv = decode(file.iv)
    const cipher = decode(file.data)
    if (salt.length !== 16 || iv.length !== 12 || cipher.length < 16) throw new Error()
    const secret = await key(password, salt)
    plain = JSON.parse(decoder.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, secret, cipher)))
  } catch {
    throw new Error('De back-up kan niet worden geopend. Controleer het bestand en het wachtwoord.')
  }
  return validate(plain)
}

export function changes(before: Ledger, after: Ledger) {
  const result: string[] = []
  const names = new Map([...before.assets, ...after.assets].map(row => [row.id, row.name]))
  function compare<T>(old: T[], next: T[], id: (row: T) => string, label: (row: T) => string) {
    const older = new Map(old.map(row => [id(row), row]))
    const newer = new Map(next.map(row => [id(row), row]))
    for (const [key, row] of older) {
      const replacement = newer.get(key)
      if (!replacement) result.push(label(row) + ' verdwijnt')
      else if (JSON.stringify(row) !== JSON.stringify(replacement)) result.push(label(row) + ' wijzigt naar ' + label(replacement))
    }
    for (const [key, row] of newer) if (!older.has(key)) result.push(label(row) + ' wordt toegevoegd')
  }
  compare(before.assets, after.assets, row => row.id, row => row.name + ' (' + kinds[row.kind] +
    (isDebt(row.kind) ? '' : ', ' + availabilityLabels[row.availability ?? defaultAvailability(row.kind)]) + (row.closedOn ? ', gesloten op ' + dateLabel(row.closedOn) : '') +
    (row.color ? ', kleur ' + row.color : '') + ')')
  const order = (data: Ledger, other: Ledger) => data.assets.map(row => row.id).filter(id => other.assets.some(row => row.id === id))
  if (JSON.stringify(order(before, after)) !== JSON.stringify(order(after, before))) result.push('De volgorde van de posten wijzigt')
  const identity = (id: string, ...dates: string[]) => JSON.stringify([id, ...dates])
  compare(before.measurements, after.measurements, row => identity(row.assetId, row.date),
    row => `${names.get(row.assetId)} op ${dateLabel(row.date)} (${euros(row.cents)})`)
  compare(before.contributions, after.contributions, row => identity(row.assetId, row.from, row.to),
    row => `Inleg ${names.get(row.assetId)} van ${dateLabel(row.from)} tot ${dateLabel(row.to)} (${euros(row.cents)})`)
  compare(before.notes, after.notes, row => row.date, row => 'Notitie bij ' + dateLabel(row.date))
  if (JSON.stringify(before.preferences) !== JSON.stringify(after.preferences)) result.push('Spaardoelen of voorkeuren wijzigen')
  return result
}

export function csv(data: Ledger) {
  const cell = (value: string) => '"' + value.replace(/"/g, '""') + '"'
  const rows = [['Post', 'Type', 'Peildatum', 'Saldo', 'Inleg vanaf', 'Netto-inleg']]
  for (const measurement of [...data.measurements].sort((a, b) => a.date.localeCompare(b.date))) {
    const asset = data.assets.find(row => row.id === measurement.assetId)!
    const period = data.contributions.find(row => row.assetId === asset.id && row.to === measurement.date)
    // Prevent spreadsheet formula interpretation of user-supplied names.
    const name = /^[\s]*[=+@-]/.test(asset.name) ? "'" + asset.name : asset.name
    rows.push([name, kinds[asset.kind], measurement.date, inputCents(measurement.cents), period?.from ?? '', period ? inputCents(period.cents) : ''])
  }
  return '\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n')
}
