import fs from 'node:fs'
import path from 'node:path'
import { validateQuestionBank } from '../data/questionBankValidation'

const bankDirectory = path.resolve(process.cwd(), 'src/data/banks')
const files = fs.existsSync(bankDirectory)
  ? fs.readdirSync(bankDirectory).filter(file => file.endsWith('.json'))
  : []

let failed = false
const bankIds = new Set<string>()
for (const file of files) {
  const fullPath = path.join(bankDirectory, file)
  let raw: unknown
  try { raw = JSON.parse(fs.readFileSync(fullPath, 'utf8')) } catch {
    console.error(`FAIL ${file}: invalid JSON`)
    failed = true
    continue
  }
  const result = validateQuestionBank(raw)
  if (!result.valid) {
    console.error(`FAIL ${file}:`)
    result.errors.forEach(error => console.error(`  - ${error}`))
    failed = true
  } else if (result.bank && bankIds.has(result.bank.bankId)) {
    console.error(`FAIL ${file}: duplicate bankId "${result.bank.bankId}"`)
    failed = true
  } else {
    bankIds.add(result.bank!.bankId)
    console.log(`PASS ${file}: ${result.bank!.questions.length} questions`)
  }
}
if (failed) process.exit(1)
console.log(`Validated ${files.length} repository question bank(s).`)
