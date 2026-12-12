// The check main runs on every <webview> that asks to attach (src/main/browser/attach-policy.ts,
// ADR-0078 item 3): the guest page gets no preload, no Node, an isolated and sandboxed renderer,
// only a Browser partition, and nothing that weakens the page (web security off, insecure content,
// Blink or experimental features, plugins, a nested <webview>). The preferences here are the ones Electron hands to
// `will-attach-webview`: what the <webview> element's attributes ask for, after the embedder's
// security options were inherited.
import { describe, expect, it } from 'vitest'
import { PDF_PARTITION, pdfAttachRefusal, SNAPSHOT_PARTITION, snapshotAttachRefusal, VIEWER_PARTITION, viewerAttachRefusal, webviewAttachRefusal, type WebviewAttach } from '../../src/main/browser/attach-policy'
import { browserPartition, browserPartitions } from '../../src/shared/browser/partition'

const PARTITIONS = ['worfy-browser-test']

/** What a correct <webview> of the Browser layer attaches with. */
function good(): WebviewAttach {
  return {
    // webSecurity, plugins and enableBlinkFeatures as Electron fills them from a <webview> without
    // the disablewebsecurity, plugins and blinkfeatures attributes.
    webPreferences: {
      nodeIntegration: false,
      nodeIntegrationInSubFrames: false,
      contextIsolation: true,
      sandbox: true,
      partition: 'worfy-browser-test',
      webSecurity: true,
      plugins: false,
      enableBlinkFeatures: '',
    },
    params: { src: 'http://127.0.0.1:8080/page.html', partition: 'worfy-browser-test' },
  }
}

const refused = (attach: WebviewAttach, partitions: readonly string[] = PARTITIONS): boolean => webviewAttachRefusal(attach, partitions) !== null

describe('webviewAttachRefusal', () => {
  it('refuses a <webview> with a preload, whether it comes as a preference or as the attribute', () => {
    const withPreference = good()
    withPreference.webPreferences.preload = '/tmp/evil.js'
    expect(webviewAttachRefusal(withPreference, PARTITIONS)).toMatch(/preload/)
    const withAttribute = good()
    withAttribute.params.preload = 'file:///tmp/evil.js'
    expect(webviewAttachRefusal(withAttribute, PARTITIONS)).toMatch(/preload/)
  })

  it('refuses a <webview> with Node, in the page or in its frames', () => {
    const node = good()
    node.webPreferences.nodeIntegration = true
    expect(webviewAttachRefusal(node, PARTITIONS)).toMatch(/nodeIntegration/)
    const frames = good()
    frames.webPreferences.nodeIntegrationInSubFrames = true
    expect(webviewAttachRefusal(frames, PARTITIONS)).toMatch(/nodeIntegrationInSubFrames/)
  })

  it('refuses a <webview> without context isolation or without the sandbox, also when the preference is missing', () => {
    for (const key of ['contextIsolation', 'sandbox'] as const) {
      const off = good()
      off.webPreferences[key] = false
      expect(webviewAttachRefusal(off, PARTITIONS), key).toMatch(new RegExp(key))
      const missing = good()
      delete missing.webPreferences[key]
      expect(refused(missing), `${key} missing`).toBe(true)
    }
  })

  it('refuses a <webview> with web security off (the disablewebsecurity attribute, webSecurity=no)', () => {
    const off = good()
    off.webPreferences.webSecurity = false
    expect(webviewAttachRefusal(off, PARTITIONS)).toMatch(/webSecurity/)
  })

  it('refuses a <webview> whose webSecurity is not a boolean: Electron reads an empty string as off', () => {
    const odd = good()
    odd.webPreferences.webSecurity = '' as unknown as boolean
    expect(webviewAttachRefusal(odd, PARTITIONS)).toMatch(/webSecurity/)
  })

  it('refuses a <webview> that runs insecure content', () => {
    const insecure = good()
    insecure.webPreferences.allowRunningInsecureContent = true
    expect(webviewAttachRefusal(insecure, PARTITIONS)).toMatch(/allowRunningInsecureContent/)
  })

  it('refuses a <webview> with Blink features turned on (the blinkfeatures attribute)', () => {
    const blink = good()
    blink.webPreferences.enableBlinkFeatures = 'CSSPseudoHas'
    expect(webviewAttachRefusal(blink, PARTITIONS)).toMatch(/enableBlinkFeatures/)
  })

  it('refuses a <webview> with experimental features', () => {
    const experimental = good()
    experimental.webPreferences.experimentalFeatures = true
    expect(webviewAttachRefusal(experimental, PARTITIONS)).toMatch(/experimentalFeatures/)
  })

  it('refuses a <webview> with plugins (the plugins attribute)', () => {
    const plugins = good()
    plugins.webPreferences.plugins = true
    expect(webviewAttachRefusal(plugins, PARTITIONS)).toMatch(/plugins/)
  })

  it('refuses a <webview> whose page may itself hold a <webview>', () => {
    const nested = good()
    nested.webPreferences.webviewTag = true
    expect(webviewAttachRefusal(nested, PARTITIONS)).toMatch(/webviewTag/)
  })

  it('refuses a weakening preference given as a string, which Electron reads as a truthy boolean', () => {
    for (const key of ['allowRunningInsecureContent', 'experimentalFeatures', 'plugins', 'webviewTag'] as const) {
      const odd = good()
      odd.webPreferences[key] = 'maybe' as unknown as boolean
      expect(webviewAttachRefusal(odd, PARTITIONS), key).toMatch(new RegExp(key))
    }
  })

  it('refuses a partition that is not in the list: another one, a persist: twin, the default (empty or missing)', () => {
    for (const partition of ['persist:worfy-browser-test', 'other', '', undefined]) {
      const attach = good()
      if (partition === undefined) delete attach.webPreferences.partition
      else attach.webPreferences.partition = partition
      expect(webviewAttachRefusal(attach, PARTITIONS), String(partition)).toMatch(/partition/)
    }
  })

  it('checks the partition the guest really gets: the preferences, not the attribute', () => {
    const attach = good()
    attach.params.partition = 'worfy-browser-test'
    attach.webPreferences.partition = 'other'
    expect(refused(attach)).toBe(true)
  })

  it('refuses every partition when the list is empty', () => {
    expect(refused(good(), [])).toBe(true)
  })

  it('allows a <webview> without a preload, without Node, isolated, sandboxed, on a partition of the list', () => {
    expect(webviewAttachRefusal(good(), PARTITIONS)).toBeNull()
    // An empty preload attribute is no preload.
    const empty = good()
    empty.params.preload = ''
    expect(webviewAttachRefusal(empty, PARTITIONS)).toBeNull()
    // Any partition of the list, not only the first.
    const second = good()
    second.webPreferences.partition = 'b'
    expect(webviewAttachRefusal(second, ['a', 'b'])).toBeNull()
    // The weakening preferences absent (Electron's defaults are the safe ones) or set to their safe value.
    const absent = good()
    delete absent.webPreferences.webSecurity
    delete absent.webPreferences.plugins
    delete absent.webPreferences.enableBlinkFeatures
    expect(webviewAttachRefusal(absent, PARTITIONS)).toBeNull()
    const safe = good()
    Object.assign(safe.webPreferences, { allowRunningInsecureContent: false, experimentalFeatures: false, webviewTag: false })
    expect(webviewAttachRefusal(safe, PARTITIONS)).toBeNull()
  })
})

// worfy-browser ticket 03: the list main hands the check is the partitions of the Browser profiles
// of the Projects of this Machine (browserProfilePartitions, src/main/browser/profiles.ts).
describe('webviewAttachRefusal over the partitions of Browser profiles', () => {
  const ALPHA = 'alpha-0a1b2c3d'
  const BETA = 'beta-99999999'
  /** alpha has Default and admin; beta is not a Project of this Machine; user was deleted from alpha. */
  const partitions = browserPartitions([ALPHA], () => ['default', 'admin-aaaaaa'])
  const on = (partition: string | null): WebviewAttach => {
    const attach = good()
    attach.webPreferences.partition = partition ?? ''
    attach.params.partition = partition ?? ''
    return attach
  }

  it('lets a <webview> attach on a profile of a Project of this Machine', () => {
    expect(webviewAttachRefusal(on(browserPartition(ALPHA, 'default')), partitions)).toBeNull()
    expect(webviewAttachRefusal(on(browserPartition(ALPHA, 'admin-aaaaaa')), partitions)).toBeNull()
  })

  it('refuses the partition of another Project, also under a profile id this Project has', () => {
    expect(webviewAttachRefusal(on(browserPartition(BETA, 'default')), partitions)).toMatch(/only on a Browser partition/)
    expect(webviewAttachRefusal(on(browserPartition(BETA, 'admin-aaaaaa')), partitions)).toMatch(/only on a Browser partition/)
  })

  it('refuses the partition of a deleted Browser profile', () => {
    expect(webviewAttachRefusal(on(browserPartition(ALPHA, 'user-bbbbbb')), partitions)).toMatch(/only on a Browser partition/)
    // Once a profile is deleted, the list main reads at the next attach no longer holds it.
    const afterDelete = browserPartitions([ALPHA], () => ['default'])
    expect(webviewAttachRefusal(on(browserPartition(ALPHA, 'admin-aaaaaa')), afterDelete)).toMatch(/only on a Browser partition/)
  })
})

// The page a Card's picture is taken from (worfy-results ticket 07; ADR-0121; ADR-0078 item 3 as amended).
describe('the snapshot page of a Card', () => {
  const SRC = 'worfy-card://c1.0000000a/index.html'
  /** The snapshot <webview> of CardSnapshot.tsx: the walls of a Browser's page, on the snapshot partition, at the page main waits for. */
  function snapshot(): WebviewAttach {
    const attach = good()
    return { webPreferences: { ...attach.webPreferences, partition: SNAPSHOT_PARTITION }, params: { src: SRC, partition: SNAPSHOT_PARTITION } }
  }

  it('attaches on a partition in memory, never one that keeps its storage on disk', () => {
    expect(SNAPSHOT_PARTITION.startsWith('persist:')).toBe(false)
    expect(snapshotAttachRefusal(snapshot(), SRC)).toBeNull()
  })

  it('attaches only the page main waits for: none while no picture is under way, nor another page', () => {
    expect(snapshotAttachRefusal(snapshot(), null)).toMatch(/no snapshot of this page/)
    const other = snapshot()
    other.params.src = 'worfy-card://c2.0000000a/index.html'
    expect(snapshotAttachRefusal(other, SRC)).toMatch(/no snapshot of this page/)
  })

  it('keeps the walls of a Browser’s page: no preload, no Node, isolated and sandboxed', () => {
    for (const weaken of [
      (attach: WebviewAttach) => (attach.params.preload = 'file:///x.js'),
      (attach: WebviewAttach) => (attach.webPreferences.nodeIntegration = true),
      (attach: WebviewAttach) => (attach.webPreferences.contextIsolation = false),
      (attach: WebviewAttach) => (attach.webPreferences.sandbox = false),
      (attach: WebviewAttach) => (attach.webPreferences.webSecurity = false),
    ]) {
      const attach = snapshot()
      weaken(attach)
      expect(snapshotAttachRefusal(attach, SRC)).not.toBeNull()
    }
  })

  it('opens no popup: allowpopups is refused', () => {
    const attach = snapshot()
    attach.params.allowpopups = true
    expect(snapshotAttachRefusal(attach, SRC)).toMatch(/allowpopups/)
  })

  it('attaches with the parameters Electron really sends: every attribute of the element, a missing boolean one as false', () => {
    // Electron's WebViewImpl.buildParams puts each attribute of the <webview> into the parameters: a BooleanAttribute
    // gives hasAttribute() — false when the element has none — and a string one '' (CI run 47582237509: every snapshot
    // page was refused, so no picture was ever taken).
    const attach = snapshot()
    attach.params = {
      instanceId: '1',
      partition: SNAPSHOT_PARTITION,
      src: SRC,
      httpreferrer: '',
      useragent: '',
      nodeintegration: false,
      nodeintegrationinsubframes: false,
      plugins: false,
      disablewebsecurity: false,
      allowpopups: false,
      preload: '',
      blinkfeatures: '',
      disableblinkfeatures: '',
      webpreferences: '',
    }
    expect(snapshotAttachRefusal(attach, SRC)).toBeNull()
  })

  it('a Browser partition is not the snapshot’s, and the snapshot partition is no Browser’s', () => {
    const browser = good()
    expect(snapshotAttachRefusal(browser, 'http://127.0.0.1:8080/page.html')).toMatch(/only on worfy-card-snapshot/)
    expect(webviewAttachRefusal(snapshot(), PARTITIONS)).toMatch(/only on a Browser partition/)
  })
})

// The prototype viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): the live page of a prototype
// opened inside worfy.
describe('the page of the prototype viewer', () => {
  const SRC = 'worfy-prototype://prototypes-0000000a/look/board.html'
  /** The <webview> of PrototypeViewer.tsx, with the parameters Electron really sends: every attribute, a missing boolean one as false. */
  function viewer(): WebviewAttach {
    const attach = good()
    return {
      webPreferences: { ...attach.webPreferences, partition: VIEWER_PARTITION },
      params: {
        instanceId: '1',
        partition: VIEWER_PARTITION,
        src: SRC,
        httpreferrer: '',
        useragent: '',
        nodeintegration: false,
        nodeintegrationinsubframes: false,
        plugins: false,
        disablewebsecurity: false,
        allowpopups: false,
        preload: '',
        blinkfeatures: '',
        disableblinkfeatures: '',
        webpreferences: '',
      },
    }
  }

  it('attaches on a partition of its own in memory, at the address of the prototype its window opens', () => {
    expect(VIEWER_PARTITION.startsWith('persist:')).toBe(false)
    expect(VIEWER_PARTITION).not.toBe(SNAPSHOT_PARTITION)
    expect(viewerAttachRefusal(viewer(), SRC)).toBeNull()
  })

  it('attaches only the prototype its window opens: none while it opens none, nor another address', () => {
    expect(viewerAttachRefusal(viewer(), null)).toMatch(/opening no such prototype/)
    for (const src of ['worfy-prototype://prototypes-0000000a/look/other.html', 'worfy-prototype://prototypes-0000000a/other/board.html', 'https://example.com/', 'worfy-card://c1.0000000a/index.html']) {
      const other = viewer()
      other.params.src = src
      expect(viewerAttachRefusal(other, SRC), src).toMatch(/opening no such prototype/)
    }
  })

  it('keeps the walls of a Browser’s page: no preload, no Node, isolated and sandboxed', () => {
    for (const [name, weaken] of [
      ['a preload attribute', (attach: WebviewAttach) => (attach.params.preload = 'file:///x.js')],
      ['a preload preference', (attach: WebviewAttach) => (attach.webPreferences.preload = '/x.js')],
      ['nodeintegration', (attach: WebviewAttach) => (attach.webPreferences.nodeIntegration = true)],
      ['nodeintegrationinsubframes', (attach: WebviewAttach) => (attach.webPreferences.nodeIntegrationInSubFrames = true)],
      ['no context isolation', (attach: WebviewAttach) => (attach.webPreferences.contextIsolation = false)],
      ['no sandbox', (attach: WebviewAttach) => (attach.webPreferences.sandbox = false)],
      ['no web security', (attach: WebviewAttach) => (attach.webPreferences.webSecurity = false)],
    ] as const) {
      const attach = viewer()
      weaken(attach)
      expect(viewerAttachRefusal(attach, SRC), name).not.toBeNull()
    }
  })

  it('opens no popup: allowpopups is refused, whatever its value', () => {
    for (const value of [true, '', 'true']) {
      const attach = viewer()
      attach.params.allowpopups = value
      expect(viewerAttachRefusal(attach, SRC), JSON.stringify(value)).toMatch(/allowpopups/)
    }
  })

  it('attaches on no other partition: a Browser’s, the snapshot’s, the default', () => {
    for (const partition of [PARTITIONS[0]!, SNAPSHOT_PARTITION, '', `persist:${VIEWER_PARTITION}`]) {
      const attach = viewer()
      attach.webPreferences.partition = partition
      expect(viewerAttachRefusal(attach, SRC), partition).toMatch(/only on worfy-prototype-viewer/)
    }
  })

  it('a Browser and the snapshot page of a Card cannot take the viewer’s partition', () => {
    expect(webviewAttachRefusal(viewer(), PARTITIONS)).toMatch(/only on a Browser partition/)
    expect(webviewAttachRefusal(viewer(), browserPartitions(['alpha-0a1b2c3d'], () => ['default']))).toMatch(/only on a Browser partition/)
    expect(snapshotAttachRefusal(viewer(), SRC)).toMatch(/only on worfy-card-snapshot/)
  })
})

// worfy-epic-overview ticket 07: a PDF of an Epic's materials in place, as the result of ticket 01 proposes.
describe('the page of the PDF viewer', () => {
  const SRC = 'worfy-pdf://0f4e2a6c-1111-4222-8333-944445555666/paper.pdf'
  /** The <webview> of the Materials tab, with the parameters Electron really sends. */
  function pdf(): WebviewAttach {
    const attach = good()
    return {
      webPreferences: { ...attach.webPreferences, partition: PDF_PARTITION },
      params: { instanceId: '1', partition: PDF_PARTITION, src: SRC, nodeintegration: false, nodeintegrationinsubframes: false, plugins: false, disablewebsecurity: false, allowpopups: false, preload: '', blinkfeatures: '', webpreferences: '' },
    }
  }

  it('attaches on a partition of its own in memory, at the address of the PDF its window opens', () => {
    expect(PDF_PARTITION.startsWith('persist:')).toBe(false)
    expect([VIEWER_PARTITION, SNAPSHOT_PARTITION]).not.toContain(PDF_PARTITION)
    expect(pdfAttachRefusal(pdf(), SRC)).toBeNull()
  })

  it('attaches only the PDF its window opens: none while it opens none, nor another address', () => {
    expect(pdfAttachRefusal(pdf(), null)).toMatch(/opening no such PDF/)
    for (const src of ['worfy-pdf://0f4e2a6c-1111-4222-8333-944445555666/other.pdf', 'file:///etc/hosts', 'https://example.com/a.pdf']) {
      const other = pdf()
      other.params.src = src
      expect(pdfAttachRefusal(other, SRC), src).toMatch(/opening no such PDF/)
    }
  })

  it('keeps the walls: no preload, no Node, isolated, sandboxed, no popup, no plugins attribute', () => {
    for (const [name, weaken] of [
      ['a preload attribute', (attach: WebviewAttach) => (attach.params.preload = 'file:///x.js')],
      ['a preload preference', (attach: WebviewAttach) => (attach.webPreferences.preload = '/x.js')],
      ['nodeintegration', (attach: WebviewAttach) => (attach.webPreferences.nodeIntegration = true)],
      ['nodeintegrationinsubframes', (attach: WebviewAttach) => (attach.webPreferences.nodeIntegrationInSubFrames = true)],
      ['no context isolation', (attach: WebviewAttach) => (attach.webPreferences.contextIsolation = false)],
      ['no sandbox', (attach: WebviewAttach) => (attach.webPreferences.sandbox = false)],
      ['no web security', (attach: WebviewAttach) => (attach.webPreferences.webSecurity = false)],
      ['allowpopups', (attach: WebviewAttach) => (attach.params.allowpopups = true)],
      ['the plugins attribute', (attach: WebviewAttach) => (attach.params.plugins = true)],
      ['the plugins attribute, empty', (attach: WebviewAttach) => (attach.params.plugins = '')],
      ['the plugins preference', (attach: WebviewAttach) => (attach.webPreferences.plugins = true)],
    ] as const) {
      const attach = pdf()
      weaken(attach)
      expect(pdfAttachRefusal(attach, SRC), name).not.toBeNull()
    }
  })

  it('attaches on no other partition, and no other <webview> takes its partition', () => {
    for (const partition of [PARTITIONS[0]!, SNAPSHOT_PARTITION, VIEWER_PARTITION, '', `persist:${PDF_PARTITION}`]) {
      const attach = pdf()
      attach.webPreferences.partition = partition
      expect(pdfAttachRefusal(attach, SRC), partition).toMatch(/only on worfy-pdf-viewer/)
    }
    expect(webviewAttachRefusal(pdf(), PARTITIONS)).toMatch(/only on a Browser partition/)
    expect(viewerAttachRefusal(pdf(), SRC)).toMatch(/only on worfy-prototype-viewer/)
    expect(snapshotAttachRefusal(pdf(), SRC)).toMatch(/only on worfy-card-snapshot/)
  })
})
