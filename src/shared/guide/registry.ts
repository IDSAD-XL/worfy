// The registry of Topics of the worfy Guide (worfy-guide ticket 03, ADR-0090): one line per Topic,
// so that parallel pull requests that add Topics barely touch the same lines. It is part of the
// app's first chunk — the Command palette builds a row per Topic from it — so it holds only what
// the palette needs: the id, the English title and the search words. Everything a Topic says lives
// in its folder src/renderer/guide/topics/<id>/ (topic.json, en.json, ru.json, Scene.tsx), which only
// the Guide's own chunk loads (GuideHost.tsx). test/unit/guide-content.test.tsx checks that each entry
// has a folder, each folder an entry, and that the title here is the title of en.json. It lives in
// shared because main reads it too: the Assistant names the Topics that cover a feature page
// (worfy-assistant ticket 17, src/main/assistant/help/feature-pages.ts).

export interface GuideTopicEntry {
  /** The name of its folder under topics/. */
  readonly id: string
  /** The English title, as en.json has it: the palette's row says "Guide: <title>". */
  readonly title: string
  /** More words the palette finds the Topic by. */
  readonly keys?: readonly string[]
  /** A Topic for checking the Guide itself: never shown in a packaged build (the epic's spec). */
  readonly devOnly?: boolean
}

/** In the order of the Guide's list; the first one shown is the Topic the Guide opens at. */
export const GUIDE_TOPICS: readonly GuideTopicEntry[] = [
  { id: 'map-of-worfy', title: 'Map of worfy', keys: ['overview', 'concepts', 'how worfy fits together'] },
  { id: 'autopilot', title: 'Autopilot', keys: ['run waves', 'unattended', 'stop autopilot', 'force stop', 'journal'] },
  { id: 'canvas', title: 'Canvas', keys: ['done shelf', 'focus mode'] },
  { id: 'sessions', title: 'Sessions', keys: ['subagent', 'transcript', 'limits', 'claude home', 'sequence', 'turn', 'work track'] },
  { id: 'browser', title: 'Browser', keys: ['chromium', 'sign-in', 'origins'] },
  { id: 'terminal', title: 'Terminal', keys: ['terminal ai', 'shell', 'zsh'] },
  { id: 'harness', title: 'Harness', keys: ['plugin', 'skills', 'hooks', 'profile'] },
  { id: 'workflow', title: 'Workflow', keys: ['pipeline', 'binding', 'epics and tickets', 'epic overview', 'spec'] },
  { id: 'cards', title: 'Cards', keys: ['card api', 'canvas mcp', 'create_card', 'window.worfy'] },
  { id: 'link', title: 'Link', keys: ['linked machine', 'tailscale', 'pairing code'] },
  { id: 'gate-and-github', title: 'Gate and GitHub', keys: ['gate full', 'ci badges', 'verdict'] },
  { id: 'projects', title: 'Projects', keys: ['silent mode', 'full mode', 'workflow folder'] },
  { id: 'the-window-and-your-data', title: 'The window and your data', keys: ['data folder', 'notifications', 'diagnostics', 'theme'] },
  { id: 'vendors', title: 'Vendors', keys: ['codex', 'chatgpt sign-in', 'vendor accounts', 'default vendor'] },
  { id: 'integrations', title: 'Integrations', keys: ['mcp server', 'connector', 'jira', 'linear', 'notion', 'sentry', 'figma', 'add to claude.ai'] },
  { id: 'schedules', title: 'Schedules', keys: ['needs accept', 'rrule', 'catch-up', 'recurring prompt'] },
  { id: 'assistant', title: 'Assistant', keys: ['duties', 'action modes', 'attention items', 'morning summary', 'speech card'] },
  { id: 'masking', title: 'Masking', keys: ['placeholders', 'secrets', 'masked values', 'send as is', 'detect only'] },
  { id: 'product-session', title: 'Product Session', keys: ['mind map', 'critic', 'accepted advice'] },
  { id: 'code-stories', title: 'Code stories', keys: ['story view', 'pr story', 'story-check'] },
  { id: 'pull-requests', title: 'Pull requests', keys: ['review mode', 'submit review', 'draft replies', 'pr-reply', 'review threads', 'comments on lines', 'merge-base'] },
  { id: 'evidence-and-acceptance', title: 'Evidence and Acceptance', keys: ['privacy check', 'evidence-check', 'stable copy', 'evidence matrix', 'scrub'] },
  { id: 'run-history', title: 'Run history', keys: ['where the limits went', 'problems only', 'guard refused', 'run journal'] },
  { id: 'updates', title: 'Updates', keys: ['stable copy', 'roll back', "what's new", 'update automatically', 'wave boundary'] },
  { id: 'getting-started', title: 'Getting started', keys: ['onboarding', 'welcome', 'demo project'] },
  { id: 'skeleton', title: 'How the Guide works', keys: ['guide test', 'skeleton'], devOnly: true },
]

/**
 * The Topics a build shows: all of them in a build known not to be packaged (`pnpm dev`, the e2e
 * tests), the ones without devOnly in a packaged build — and while that is not known yet (null).
 */
export function shownTopics(packaged: boolean | null): GuideTopicEntry[] {
  return GUIDE_TOPICS.filter((topic) => topic.devOnly !== true || packaged === false)
}
