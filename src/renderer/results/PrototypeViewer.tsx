// The prototype viewer (worfy-results ticket 12; ADR-0120, Amendment of 2026-12-06): an HTML prototype of a Product
// Session topic opens inside worfy, in a modal Dialog of the kit over the window — as Library — from a tile of Results
// and from Library. The header names the prototype and its topic, and holds «Open in the default program» — the way
// it opened before, main asking first (results-actions.ts, openPrototype) — and Close. Esc closes it, also with the
// focus inside the page: the page is a web contents of its own, so main catches the key there and says so
// (`results.prototype.escape`).
//
// The page is a <webview> main lets attach only on the viewer's partition and only at the address of this prototype,
// with no Node, preload, popups, dialogs, downloads, permissions or navigation away; its scheme follows worfy's theme
// (src/main/results/prototype-viewer.ts). A Linked machine's window opens it the same way, naming that Machine: main
// fetches the prototype from there (worfy-results ticket 13), and «Open in the default program» says where the file is.
//
// The Materials tab of the Epic overview opens a prototype of the Epic's materials here too (worfy-epic-overview ticket
// 08), named by its Epic and its path instead of a topic: main reads it inside the read boundary of the `epic` channels,
// and its page may load the files beside it. The header names the prototype and its Epic.
import { createElement, useEffect, useId, useState } from 'react'
import { invoke, subscribe } from '../ipc'
import { Dialog } from '../theme/kit/Dialog'
import './prototype-viewer.css'

/**
 * Which prototype: one of a Product Session topic — the topic and the file in its folder — or one of an Epic's materials,
 * by the Epic and the path the Materials tab has.
 */
export type PrototypeViewerSource = { topic: string; file: string; material?: undefined } | { material: { epic: string; path: string }; topic?: undefined; file?: undefined }

export type PrototypeViewerProps = PrototypeViewerSource & {
  projectId: string
  /** The prototype's title, as its tile shows it. */
  name: string
  /**
   * The Linked machine whose Project's prototype it is (worfy-results ticket 13): main fetches it from there; null or
   * absent — a prototype of this Machine.
   */
  machine?: string | null
  onClose: () => void
  /** Opens the prototype in the default program: main asks first, as before. */
  onOpenOutside: () => void
}

interface ViewerPage {
  token: string
  partition: string
  src: string
}

/** The viewer of one prototype; see the head of the file. */
export function PrototypeViewer({ projectId, topic, file, material, name, machine = null, onClose, onOpenOutside }: PrototypeViewerProps) {
  const titleId = useId()
  const [page, setPage] = useState<ViewerPage | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const epic = material?.epic
  const path = material?.path

  useEffect(() => {
    let live = true
    let opened: string | null = null
    const which = epic !== undefined && path !== undefined ? { epic, path } : { topic: topic ?? '', file: file ?? '' }
    void invoke('results.prototype.open', { projectId, ...which, ...(machine === null ? {} : { machine }) }).then((result) => {
      if (!result.ok) {
        if (live) setFailure(result.error)
        return
      }
      opened = result.value.token
      if (live) setPage(result.value)
      // Closed before main answered: main stops serving the page at once.
      else void invoke('results.prototype.close', { token: opened })
    })
    return () => {
      live = false
      setPage(null)
      if (opened !== null) void invoke('results.prototype.close', { token: opened })
    }
  }, [projectId, topic, file, epic, path, machine])

  // Esc pressed inside the page: main says so for this viewer's page only.
  const token = page?.token ?? null
  useEffect(() => {
    if (token === null) return
    return subscribe('results.prototype.escape', (payload) => {
      if (payload.token === token) onClose()
    })
  }, [token, onClose])

  return (
    <Dialog open onClose={onClose} labelledBy={titleId} className="w-prototype-viewer" backdropClassName="w-prototype-viewer__backdrop" data-testid="prototype-viewer">
      <div className="w-prototype-viewer__head">
        <h2 id={titleId} className="w-prototype-viewer__title">
          {name} <span className="w-prototype-viewer__topic">{topic ?? epic}</span>
        </h2>
        <button type="button" className="w-action" data-testid="prototype-viewer-outside" onClick={onOpenOutside}>
          Open in the default program
        </button>
        <button type="button" className="w-action" data-testid="prototype-viewer-close" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="w-prototype-viewer__body">
        {failure !== null ? (
          <p className="w-prototype-viewer__failure" role="alert">
            The prototype could not be shown: {failure}
          </p>
        ) : page === null ? null : (
          createElement('webview', {
            key: page.token,
            partition: page.partition,
            src: page.src,
            className: 'w-prototype-viewer__page',
            'data-testid': 'prototype-viewer-page',
          })
        )}
      </div>
    </Dialog>
  )
}
