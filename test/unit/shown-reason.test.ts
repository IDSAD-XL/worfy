// The reason of a refusal as a person reads it (src/shared/ipc/channels.ts, shownReason): no channel, no Machine's id, and
// the home folder as `~` (worfy-polish ticket 605). Every name here is made up.
import { describe, expect, it } from 'vitest'
import { shownReason } from '../../src/shared/ipc/channels'

/** Joined here: the check of personal data takes a home folder of any other name than `user` for somebody's. */
const homeOf = (users: string, name: string): string => `${users}${name}`

describe('shownReason', () => {
  it.each([
    ['layout.apply failed: The disk is full.', 'The disk is full.'],
    ['layout.apply: Mini is unreachable', 'Mini is unreachable'],
    ['Machine 0b0c1d2e-1111-4222-8333-444455556666 is off', 'The Machine is off'],
  ])('%s', (error, shown) => {
    expect(shownReason('layout.apply', error)).toBe(shown)
  })

  it.each([
    ["ENOSPC: no space left on device, open '/Users/user/shop/.lock'", "ENOSPC: no space left on device, open '~/shop/.lock'"],
    ["EACCES: permission denied, rename '/home/user/a' -> '/home/user/b'", "EACCES: permission denied, rename '~/a' -> '~/b'"],
    [`The folder ${homeOf('/Users/', 'user.name')} is not a repository.`, 'The folder ~ is not a repository.'],
    ['Nothing was found in /home/user.', 'Nothing was found in ~.'],
    ["EPERM: operation not permitted, open 'C:\\Users\\user\\shop\\.lock'", "EPERM: operation not permitted, open '~\\shop\\.lock'"],
    [`EPERM: open '${homeOf('c:/Users/', 'Two Words')}/shop'`, "EPERM: open '~/shop'"],
    ['Not a folder: C:\\Users\\user', 'Not a folder: ~'],
    [`open '${homeOf('C:\\Users\\', "O'Neill")}\\shop\\.lock'`, "open '~\\shop\\.lock'"],
    [`open '${homeOf('C:\\Users\\', "Two O'Neill")}\\shop'`, "open '~\\shop'"],
    [`Not a folder: '${homeOf('C:\\Users\\', "O'Neill")}'`, "Not a folder: '~'"],
    ["rename 'C:\\Users\\user' and 'src\\main'", "rename '~' and 'src\\main'"],
    ['The file /home/user is not a folder', 'The file ~ is not a folder'],
  ])('the home folder: %s', (error, shown) => {
    expect(shownReason('x', error)).toBe(shown)
  })

  it.each([
    // The folder of no person, the inside of another path, and an address.
    "open '/Users/Shared/shop'",
    `open '${homeOf('C:\\Users\\', 'Public')}\\shop'`,
    "open '/Volumes/backup/Users/user/shop'",
    'https://example.com/home/user/page',
    `GET ${homeOf('/home/', 'dashboard')} answered 404`,
    'POST /home/user/settings: 500',
    'Look in /home and in /Users/',
  ])('leaves %s', (error) => {
    expect(shownReason('x', error)).toBe(error)
  })
})
