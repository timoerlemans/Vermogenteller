import { blank, validate, type Ledger } from './ledger.ts'

type Stored = { revision: number; data: Ledger }
const empty: Stored = { revision: 0, data: blank() }
let opening: Promise<IDBDatabase> | undefined

function database() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('vermogenteller', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('ledger')
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close()
        opening = undefined
      }
      resolve(request.result)
    }
    request.onerror = () => reject(request.error)
  }).catch(error => {
    opening = undefined
    throw error
  })
  return opening
}

export async function load(): Promise<Stored> {
  const db = await database()
  const stored = await new Promise<Stored>((resolve, reject) => {
    const request = db.transaction('ledger').objectStore('ledger').get('current')
    request.onsuccess = () => resolve(request.result ?? empty)
    request.onerror = () => reject(request.error)
  })
  return current(stored.data) ? stored : { ...stored, data: validate(stored.data) }
}

// Oudere administraties missen velden die later zijn toegevoegd; validate vult die aan.
function current(data: Ledger) {
  return Object.hasOwn(data, 'notes') && ['goals', 'includeDebtReturn', 'milestoneStep'].every(key => Object.hasOwn(data.preferences, key))
}

export async function store(expected: number, data: Ledger): Promise<Stored> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('ledger', 'readwrite')
    const table = transaction.objectStore('ledger')
    const read = table.get('current')
    const next = { revision: expected + 1, data }
    let conflict = false
    read.onsuccess = () => {
      if ((read.result?.revision ?? 0) !== expected) {
        conflict = true
        transaction.abort()
        return
      }
      table.put(next, 'current')
    }
    transaction.oncomplete = () => resolve(next)
    transaction.onabort = () => reject(conflict
      ? new Error('De administratie is gewijzigd in een ander venster. Vernieuw de pagina en probeer opnieuw.')
      : new Error('Opslaan is mislukt. Je kunt het opnieuw proberen.'))
  })
}
