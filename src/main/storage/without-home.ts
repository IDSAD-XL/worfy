/**
 * `text` with a folder of this computer, most often the home folder, written `~`: in either spelling of its separators, also
 * doubled as JSON writes them, and in any letter case. A folder whose name only begins the same stays.
 */
export function withoutHome(text: string, home: string): string {
  const names = home.split(/[\\/]+/).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return names.length < 2 || names.at(-1) === '' ? text : text.replace(new RegExp(`${names.join('[\\\\/]+')}(?![\\w.-])`, 'gi'), '~')
}
