import { useEffect, useState, type CSSProperties } from 'react'
import { isPhone, type LinkedMachineView } from '../../../shared/ipc/link'
import { useNow } from '../../limits/useLimits'
import { askRemoveMachine, openChangeAddress, openLinkMachine } from '../../machines/machine-dialogs'
import { machinesDot } from '../../machines/machines-dot'
import '../../machines/machines.css'
import { machineAccessLines, phoneLine, reconnectMachine, useMachines } from '../../machines/useMachines'
import { useLinked } from '../../projects/useProjects'
import { ContextMenu } from '../../theme/kit/ContextMenu'
import { MenuItem } from '../../theme/kit/Menu'
import { ListRow, StatusChip } from '../../theme/primitives'
import { setRailBadge } from '../sidebar-scope'
import { SidebarSection } from '../SidebarSection'

/**
 * The Machines the Projects are grouped by (worfy-link ticket 09): at the foot of the rail
 * (worfy-polish ticket 94), its button with the dot of machines-dot.ts.
 */
export const order = 15
export const railTitle = 'Machines'
export const railEnd = true

export function RailIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1.8" y="2.5" width="12.4" height="8.5" rx="1.3" />
      <path d="M5.5 14h5M8 11v3" />
    </svg>
  )
}

const styles = {
  list: { margin: 0, padding: 0, listStyle: 'none' },
  message: { margin: '2px 8px 4px', fontSize: 'var(--text-12)', lineHeight: '16px', color: 'var(--blocked-text)', overflowWrap: 'anywhere' },
  unavailable: { background: 'var(--surface-raised)', color: 'var(--text-muted)' },
  details: { display: 'flex', flexDirection: 'column', gap: 2, padding: '0 8px 4px 31px', fontSize: 'var(--text-12)', lineHeight: '16px' },
  access: { margin: 0, color: 'var(--text-secondary)' },
  hint: { margin: 0, color: 'var(--text-muted)', overflowWrap: 'anywhere' },
  // Under the icon too. At the default sidebar width Remove wraps to a second line; that is intended:
  // the labels stay whole rather than shrink.
  actions: { display: 'flex', flexWrap: 'wrap', gap: 'var(--space-1)', margin: '2px 0 0 -23px' },
  action: {
    height: 22,
    padding: '0 6px',
    whiteSpace: 'nowrap',
    borderRadius: 'var(--radius-button)',
    border: '1px solid var(--border)',
    background: 'var(--surface-raised)',
    color: 'var(--text)',
    fontSize: 'var(--text-12)',
  },
  footer: { display: 'flex', padding: '2px 8px 4px' },
  linkButton: {
    alignSelf: 'flex-start',
    height: 22,
    padding: '0 var(--space-2)',
    borderRadius: 'var(--radius-button)',
    border: '1px solid var(--border)',
    background: 'var(--surface-raised)',
    color: 'var(--text)',
    fontSize: 'var(--text-12)',
  },
} satisfies Record<string, CSSProperties>

const machineIcon = (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="2" y="3" width="12" height="8" rx="1.5" />
    <path d="M6 13.5h4M8 11v2.5" />
  </svg>
)

const phoneIcon = (
  <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4.5" y="1.5" width="7" height="13" rx="1.5" />
    <path d="M7.25 12.2h1.5" />
  </svg>
)

/**
 * A Machine name whose trailing "(…)" — "(dev)" of a development build — stays visible when the
 * row is too narrow: the name before it is cut with an ellipsis instead. Two worfy on one Mac
 * differ only by it.
 */
export function MachineName({ name }: { name: string }) {
  const match = /^(.*\S)(\s+\([^()]+\))$/.exec(name)
  const base = match?.[1] ?? name
  const suffix = match?.[2] ?? ''
  return (
    <span style={{ display: 'flex', minWidth: 0, fontWeight: 600 }}>
      <span data-testid="machine-name" style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {base}
      </span>
      {suffix ? (
        <span data-testid="machine-name-suffix" style={{ flex: 'none', whiteSpace: 'pre' }}>
          {suffix}
        </span>
      ) : null}
    </span>
  )
}

/** The state of a row in words, always with its colour (F-SPEC: a status colour never stands alone). */
function MachineState({ machine }: { machine: LinkedMachineView }) {
  if (machine.certificateChanged) return <StatusChip status="blocked" label="Certificate changed" />
  if (machine.state === 'online') return <StatusChip status="ready" label="Online" />
  return (
    <span className="w-chip w-chip--bordered" style={styles.unavailable}>
      {machine.state === 'sleeping' ? 'Sleeping' : 'Offline'}
    </span>
  )
}

const rowTitle = (machine: LinkedMachineView): string =>
  machine.certificateChanged
    ? `${machine.name} answered with another certificate. Remove it, then link it again with Link a machine`
    : machine.state === 'online'
      ? `${machine.name} is connected`
      : isPhone(machine.platform)
        ? `${machine.name} is offline; it connects by itself when worfy is open on it`
        : machine.state === 'sleeping'
          ? `${machine.name} went to sleep; worfy reconnects when it wakes`
          : `${machine.name} is offline; worfy keeps trying`

/** Not connected, whatever the reason: the row offers Reconnect, Change address… and Remove; of a phone, which worfy does not dial, Remove alone. */
const offline = (machine: LinkedMachineView): boolean => machine.certificateChanged || machine.state !== 'online'

interface MenuProps {
  machine: LinkedMachineView
  x: number
  y: number
  onReconnect: () => void
  onChangeAddress: () => void
  onRemove: () => void
  onClose: () => void
}

/**
 * The context menu of a Machine row: the kit's ContextMenu (theme/kit/ContextMenu.tsx, worfy-ui-kit
 * ticket 12). Escape, a choice, a click elsewhere or leaving the window closes it, and the focus goes
 * back to where it was. Reconnect is inactive while worfy dials the Machine. A phone has Remove alone.
 */
function MachineMenu({ machine, x, y, onReconnect, onChangeAddress, onRemove, onClose }: MenuProps) {
  const dialled = !isPhone(machine.platform)
  return (
    <ContextMenu at={{ x, y }} onClose={onClose} label={`Machine ${machine.name}`}>
      {dialled && offline(machine) ? (
        <MenuItem className="w-row" disabled={machine.dialing === true} onClick={onReconnect}>
          {machine.dialing === true ? 'Connecting…' : 'Reconnect'}
        </MenuItem>
      ) : null}
      {dialled ? (
        <MenuItem className="w-row" onClick={onChangeAddress}>
          Change address…
        </MenuItem>
      ) : null}
      <MenuItem className="w-row" onClick={onRemove}>
        Remove
      </MenuItem>
    </ContextMenu>
  )
}

/**
 * The details under a Machine's row (worfy-link ticket 37): the access both ways, the hint main gives
 * (another version of worfy, or the Windows firewall), and for a Machine without a connection the
 * buttons Reconnect, Change address… and Remove. Reconnect is inactive while worfy dials it. A phone's say that it is an
 * iPhone and when it was last connected, and have Remove alone (worfy-mobile ticket 02).
 */
function MachineDetails({ machine, access, onReconnect }: { machine: LinkedMachineView; access: string[]; onReconnect: () => void }) {
  const dialing = machine.dialing === true
  const phone = phoneLine(machine, useNow())
  return (
    <div style={styles.details}>
      {phone === null ? null : (
        <p style={styles.access} data-testid="machine-phone-line">
          {phone}
        </p>
      )}
      {access.map((line) => (
        <p key={line} style={styles.access} data-testid="machine-access-line">
          {line}
        </p>
      ))}
      {machine.hint ? (
        <p style={styles.hint} data-testid="machine-hint">
          {machine.hint}
        </p>
      ) : null}
      {offline(machine) ? (
        <div style={styles.actions}>
          {phone === null ? (
            <>
              <button
                type="button"
                style={styles.action}
                data-testid="machine-reconnect"
                disabled={dialing}
                aria-label={`Reconnect ${machine.name}`}
                title={dialing ? `worfy is connecting to ${machine.name}` : `Connect to ${machine.name} now`}
                onClick={onReconnect}
              >
                {dialing ? 'Connecting…' : 'Reconnect'}
              </button>
              <button type="button" style={styles.action} data-testid="machine-change-address" aria-label={`Change address of ${machine.name}`} onClick={() => openChangeAddress(machine.id)}>
                Change address…
              </button>
            </>
          ) : null}
          <button type="button" style={styles.action} data-testid="machine-remove" aria-label={`Remove ${machine.name}`} onClick={() => askRemoveMachine(machine.id)}>
            Remove
          </button>
        </div>
      ) : null}
    </div>
  )
}

/**
 * The "Machines" section (worfy-link ticket 02): the Linked machines with their state and access,
 * Reconnect, Change address… and Remove on a Machine without a connection and in a row's context
 * menu (worfy-link ticket 37), and "Link a machine…" under the list. With no Linked machine, only
 * the button.
 *
 * Next to the heading and on its rail button, a dot says whether a Linked machine is online, or that
 * a certificate changed (machines-dot.ts). The switches of the link are in
 * Settings → Machines (src/renderer/settings/MachinesSection.tsx).
 */
export default function MachinesSection() {
  const state = useMachines()
  const linked = useLinked()
  const [menu, setMenu] = useState<{ machine: LinkedMachineView; x: number; y: number }>()
  const [error, setError] = useState<string>()
  const dot = machinesDot(state?.linked ?? [])
  const dotKind = dot?.kind
  const dotLabel = dot?.label
  useEffect(() => {
    setRailBadge('MachinesSection', dotKind === undefined || dotLabel === undefined ? undefined : { tone: dotKind === 'online' ? 'ready' : 'blocked', label: dotLabel })
    return () => setRailBadge('MachinesSection', undefined)
  }, [dotKind, dotLabel])

  const run = async (work: Promise<string | undefined>): Promise<void> => {
    setError(await work)
  }

  return (
    <SidebarSection
      id="MachinesSection"
      title="Machines"
      testId="machines-section"
      // The status colour without a caption: the dot says it in its tooltip and to a screen reader.
      meta={dot ? <span className="w-machines-dot" role="img" aria-label={dot.label} title={dot.label} data-state={dot.kind} data-testid="machines-dot" /> : null}
      notice={
        error ? (
          <p role="alert" data-testid="machines-error" style={styles.message}>
            {error}
          </p>
        ) : null
      }
      overlay={
        menu ? (
          <MachineMenu
            machine={menu.machine}
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(undefined)}
            onReconnect={() => {
              const id = menu.machine.id
              setMenu(undefined)
              void run(reconnectMachine(id))
            }}
            onChangeAddress={() => {
              setMenu(undefined)
              openChangeAddress(menu.machine.id)
            }}
            onRemove={() => {
              setMenu(undefined)
              askRemoveMachine(menu.machine.id)
            }}
          />
        ) : null
      }
    >
      <ul style={styles.list} aria-label="Linked machines">
        {state?.linked.map((machine) => (
          <li
            key={machine.id}
            data-testid="machine-row"
            data-machine-id={machine.id}
            data-state={machine.certificateChanged ? 'certificate-changed' : machine.state}
            title={rowTitle(machine)}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenu({ machine, x: event.clientX, y: event.clientY })
            }}
          >
            <ListRow label={<MachineName name={machine.name} />} icon={isPhone(machine.platform) ? phoneIcon : machineIcon} trailing={<MachineState machine={machine} />} />
            <MachineDetails
              machine={machine}
              access={machineAccessLines(machine, state?.projectsAccess ?? false, linked?.machines.find((each) => each.id === machine.id)?.sharing)}
              onReconnect={() => void run(reconnectMachine(machine.id))}
            />
          </li>
        ))}
      </ul>

      <div style={styles.footer}>
        <button type="button" style={styles.linkButton} data-testid="link-machine-button" onClick={openLinkMachine}>
          Link a machine…
        </button>
      </div>
    </SidebarSection>
  )
}
