// What a person may type into «Key, link or words», and how worfy tells an epic and a closed issue (worfy-jira ticket 01,
// src/shared/jira/types.ts): never by the name a team gave a type or a status.
import { describe, expect, it } from 'vitest'
import { isJiraClosed, isJiraEpic, jiraIdSchema, parseJiraRef } from '../../src/shared/jira/types'

const HOST = 'example.atlassian.net'

describe('parseJiraRef', () => {
  it.each([
    ['PROJ-210', null],
    ['  proj-210\n', null],
    [`https://${HOST}/browse/PROJ-210`, HOST],
    [`https://${HOST}/browse/proj-210/`, HOST],
    [`https://${HOST}/browse/PROJ-210?focusedCommentId=100#comment-100`, HOST],
    [`https://EXAMPLE.atlassian.net/jira/software/c/projects/PROJ/issues/PROJ-210`, HOST],
    [`https://${HOST}/jira/software/projects/PROJ/boards/1?selectedIssue=PROJ-210`, HOST],
  ])('%s names PROJ-210', (text, host) => {
    expect(parseJiraRef(text)).toEqual({ key: 'PROJ-210', host })
  })

  it.each([
    '',
    '210',
    'PROJ',
    'PROJ-0',
    'PROJ-210 OR project = Y',
    'PROJ-210" OR "1"="1',
    'PROJ-210\nOR project = Y',
    '../../PROJ-210',
    `https://${HOST}/browse/PROJ-210%20OR%20project%20=%20Y`,
    `https://${HOST}/wiki/spaces/PROJ/pages/210`,
    `file:///browse/PROJ-210`,
    `javascript:alert('PROJ-210')`,
    `${HOST}/browse/PROJ-210`,
  ])('%j names no issue', (text) => {
    expect(parseJiraRef(text)).toBeNull()
  })
})

describe('an epic and a closed issue', () => {
  it('an epic is told by the level of its type, or by its children', () => {
    expect(isJiraEpic(1, 0)).toBe(true)
    expect(isJiraEpic(0, 0)).toBe(false)
    expect(isJiraEpic(null, 0)).toBe(false)
    expect(isJiraEpic(null, 2)).toBe(true)
    expect(isJiraEpic(2, 3)).toBe(true)
  })

  it('closed is the category of the status, not its name', () => {
    expect(['new', 'indeterminate', 'done', 'Done', 'Closed'].map(isJiraClosed)).toEqual([false, false, true, false, false])
  })

  it('an id is digits alone', () => {
    expect(['10056', '010', '-1', '1/2', '..', '1e3', '１２', ''].map((id) => jiraIdSchema.safeParse(id).success)).toEqual([true, false, false, false, false, false, false, false])
  })
})
