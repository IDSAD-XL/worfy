// The page that tells a person what worfy sends (docs/features/insights.md, worfy-insights ticket 10) names every field of the
// schema that lets it out (src/shared/insights/schema.ts), in both languages, and none that is not there: a new field is red
// here until the page says what it is for.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { diagnosisSchema, FEATURE_IDS, reportSchema } from '../../src/shared/insights/schema'

/** The paths of the values in `schema`: `app.build`, `errors[].label`. A record is one value: its keys have a table of their own. */
function fieldsOf(schema: unknown, path = ''): string[] {
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return fieldsOf(schema.unwrap(), path)
  if (schema instanceof z.ZodObject) return Object.entries(schema.shape).flatMap(([field, value]) => fieldsOf(value, path === '' ? field : `${path}.${field}`))
  if (schema instanceof z.ZodArray && schema.element instanceof z.ZodObject) return fieldsOf(schema.element, `${path}[]`)
  return [path]
}

const pages = { en: 'insights.md', ru: 'ru/insights.md' }

/** What stands as code in the first column of the table whose first column is called `name`. */
function firstColumn(page: string, name: string): string[] {
  const lines = readFileSync(join(import.meta.dirname, '../../docs/features', page), 'utf8').split(/\r?\n/)
  const start = lines.findIndex((line) => line.startsWith(`| ${name} |`))
  if (start === -1) throw new Error(`${page} has no table ${name}`)
  const rows = lines.slice(start + 2)
  const end = rows.findIndex((line) => !line.startsWith('|'))
  return rows.slice(0, end === -1 ? undefined : end).flatMap((row) => [...(row.split('|')[1] ?? '').matchAll(/`([^`]+)`/g)].map(([, code]) => code ?? ''))
}

describe.each(Object.entries(pages))('the page of the daily reports (%s)', (_language, page) => {
  it.each([
    ['Report', fieldsOf(reportSchema)],
    ['Diagnosis', fieldsOf(diagnosisSchema)],
    ['Feature', [...FEATURE_IDS]],
  ])('names each field of the table %s once, and no other', (name, fields) => {
    expect(firstColumn(page, name).sort()).toEqual([...fields].sort())
  })
})

it('looks into every object of the schema', () => {
  expect(fieldsOf(reportSchema)).toEqual(expect.arrayContaining(['install', 'app.vendors', 'errors[].context', 'usage', 'code.deleted.docs']))
  expect(fieldsOf(diagnosisSchema)).toEqual(expect.arrayContaining(['source[].quote', 'log', 'weak']))
})
