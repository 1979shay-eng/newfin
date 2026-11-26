// העתקה חד-פעמית של קבצי השווקים מהאחסון הציבורי (public-data) לאחסון הפרטי
// (private-data), שרק המנהל ומשתמשים שקיבלו גישה רשאים לקרוא ממנו.
// הקבצים הציבוריים נמחקים רק עם --delete-public, ורק אחרי שהאתר החדש עלה
// (אחרת דף השווקים באתר הישן נשבר).
//
// הרצה: node collector/move-markets-private.mjs [--delete-public]
import { db } from './db.mjs'

const FROM = 'public-data'
const TO = 'private-data'
const FILES = [
  'market/summary.json',
  'market/summary-test.json',
  'market/history.json',
  'market/branches.json',
  'market/eu-weights.json',
  'market/spx-holdings.json',
]

for (const path of FILES) {
  const { data, error } = await db.storage.from(FROM).download(path)
  if (error || !data) {
    console.log(`—  ${path}: לא קיים באחסון הציבורי`)
    continue
  }
  const body = await data.text()
  const up = await db.storage.from(TO).upload(path, body, {
    upsert: true,
    contentType: 'application/json',
    cacheControl: '60',
  })
  if (up.error) throw new Error(`${path}: ${up.error.message}`)
  console.log(`✅ ${path} הועתק (${(body.length / 1024).toFixed(0)}KB)`)
}

if (process.argv.includes('--delete-public')) {
  const { error } = await db.storage.from(FROM).remove(FILES)
  if (error) throw error
  console.log(`🗑️ הקבצים נמחקו מהאחסון הציבורי`)
}
