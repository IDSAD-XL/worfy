// Settings → Machines: the switches of the link of this Machine, and the access level of each
// Linked machine (worfy-link ticket 18; ADR-0066). The switches were under the list of the
// sidebar's Machines section; main keeps all of it in link/settings.json and answers
// `link.setAccess`, `link.setMachineAccess`, `link.setKeepAwake` and `link.setTailscale` with the link state
// (src/renderer/machines/useMachines.ts), which the sidebar reads too.
//
// The levels apply while "Linked machines can work with my Projects" is on: off turns access off for
// every Linked machine, whatever its own level, and the level rows are disabled. A Linked machine
// linked anew starts at Off. Read only still means trust: the hint says so (the owner's answer 2).
//
// "Link through Tailscale" (worfy-link ticket 27; ADR-0070, point 3) is off by default and does not
// depend on access: it decides who may reach the link server at all, linking included.
//
// Each Linked machine's row also says the access both ways and has "Remove" (worfy-link ticket 37),
// which asks to confirm first (machines/MachineDialogs.tsx); Remove works with access off too. A phone's row says that it
// is an iPhone, and when it was last connected (worfy-mobile ticket 02).
//
// "Keep this computer awake for my iPhone" (worfy-mobile ticket 13) is there while a phone is linked; main says what holds
// now (src/main/link/keep-awake.ts, PhoneKeepAwake), and the line under the switch says it in words.
import { useRef, useState } from 'react'
import { ACCESS_HINT, ACCESS_LABEL, ACCESS_LEVEL_HINTS, ACCESS_LEVEL_LABELS, ACCESS_LEVELS, type AccessLevel, type PhoneAwake } from '../../shared/ipc/link'
import { useNow } from '../limits/useLimits'
import { askRemoveMachine } from '../machines/machine-dialogs'
import '../machines/machines.css'
import { useLinked } from '../projects/useProjects'
import { Select, type SelectOption } from '../theme/Select'
import { linkStateNow, machineAccessLines, phoneLine, setKeepAwake, setMachineAccess, setPhoneAwake, setProjectsAccess, setTailscale, useMachines } from '../machines/useMachines'
import { SettingRow, SettingSwitch } from './controls'
import type { SettingsRows } from './search'
import type { SettingsGroup, SettingsIconName } from './sections'

export const order = 40
export const title = 'Machines'
export const group: SettingsGroup = 'App'
export const icon: SettingsIconName = 'monitor'

const KEEP_AWAKE_LABEL = 'Keep this computer awake while linked machines are connected'
const PHONE_AWAKE_LABEL = 'Keep this computer awake for my iPhone'
/** What holds now, a line each. */
const PHONE_AWAKE_LINES: Readonly<Record<PhoneAwake['now'], readonly string[]>> = {
  awake: ['Awake while plugged in', 'A laptop with its lid closed may sleep all the same'],
  battery: ['On battery: the computer may sleep, and the phone will not reach it'],
  'no-access': [`Works for an iPhone with ${ACCESS_LEVEL_LABELS.all}`],
  off: ['The computer may sleep, and the phone will not reach it'],
}
const NEEDS_ACCESS = `Turn on "${ACCESS_LABEL}" first`
const TAILSCALE_LABEL = 'Link through Tailscale'
const TAILSCALE_HINT = 'Lets a Linked machine reach this computer at its Tailscale address. Turn it on on both computers; for an iPhone, here is enough. Off closes the links that came through Tailscale'

/** Whole: the row of a Linked machine depends on the switches around it. */
export const searchWhole = true
export const searchWords = 'link linked computer remote access iPhone phone'
export const searchRows = {
  access: { label: ACCESS_LABEL, description: ACCESS_HINT, words: 'off read only full access remove' },
  keepAwake: { label: KEEP_AWAKE_LABEL, words: 'sleep' },
  phoneAwake: { label: PHONE_AWAKE_LABEL, words: 'sleep phone battery power plugged in lid', available: () => linkStateNow()?.phoneAwake !== undefined },
  tailscale: { label: TAILSCALE_LABEL, description: TAILSCALE_HINT, words: 'VPN network' },
} satisfies SettingsRows

const LEVEL_OPTIONS: readonly SelectOption<AccessLevel>[] = ACCESS_LEVELS.map((value) => ({ value, label: ACCESS_LEVEL_LABELS[value] }))

export default function MachinesSection() {
  const state = useMachines()
  const linked = useLinked()
  const now = useNow()
  const [error, setError] = useState<string>()
  // Answers can come back out of order: the last click decides what the message says. An answer
  // that comes after Settings was closed still reaches the link state (useMachines.ts); only its
  // message has nowhere to go.
  const clicks = useRef(0)

  const access = state?.projectsAccess ?? false
  const keepAwake = state?.keepAwake ?? false
  const tailscale = state?.tailscale ?? false
  // Without this Machine (the link service has not started, or could not) there is nothing to switch.
  const noMachine = state?.machine == null
  // Main keeps this Machine awake only while access is on too (src/main/link/keep-awake.ts,
  // `wanted()`). With access off the switch is disabled and shows "off", which is what happens;
  // the value kept in main is not touched and shows again once access is on.
  const keepAwakeIdle = noMachine || !access
  const phoneAwake = state?.phoneAwake
  const phoneAwakeIdle = phoneAwake?.now === 'no-access'

  const run = (work: Promise<string | undefined>): void => {
    const click = ++clicks.current
    void work.then((refused) => {
      if (click === clicks.current) setError(refused)
    })
  }

  return (
    <>
      <SettingRow row={searchRows.access} disabled={noMachine} testId="settings-machines-access-row">
        <SettingSwitch label={ACCESS_LABEL} testId="link-access-switch" checked={access} disabled={noMachine} onChange={(on) => run(setProjectsAccess(on))} />
      </SettingRow>
      {(state?.linked ?? []).map((machine) => {
        // Off for everyone shows Off for each; the level kept in main shows again once access is on.
        const level = access ? machine.access : 'off'
        const idle = noMachine || !access
        const phone = phoneLine(machine, now)
        const lines = [...(phone === null ? [] : [phone]), ...machineAccessLines(machine, access, linked?.machines.find((each) => each.id === machine.id)?.sharing)]
        return (
          <SettingRow
            key={machine.id}
            label={machine.name}
            description={
              <>
                {ACCESS_LEVEL_HINTS[level]}
                {lines.map((line) => (
                  <span key={line} className="w-machines-settings__access" data-testid="settings-machine-access-line">
                    {line}
                  </span>
                ))}
              </>
            }
            disabled={idle}
            testId={`settings-machines-level-row-${machine.id}`}
          >
            <Select
              aria-label={`Access of ${machine.name} to my Projects`}
              data-testid={`link-machine-access-${machine.id}`}
              value={level}
              options={LEVEL_OPTIONS}
              disabled={idle}
              title={!noMachine && !access ? NEEDS_ACCESS : undefined}
              onChange={(next) => run(setMachineAccess(machine.id, next))}
            />
            <button
              type="button"
              className="w-machines-settings__remove"
              data-testid={`settings-machine-remove-${machine.id}`}
              aria-label={`Remove ${machine.name}`}
              disabled={noMachine}
              onClick={() => askRemoveMachine(machine.id)}
            >
              Remove
            </button>
          </SettingRow>
        )
      })}
      <SettingRow row={searchRows.keepAwake} disabled={keepAwakeIdle} testId="settings-machines-keep-awake-row">
        <SettingSwitch
          label={KEEP_AWAKE_LABEL}
          testId="link-keep-awake-switch"
          checked={keepAwake && !keepAwakeIdle}
          disabled={keepAwakeIdle}
          title={!noMachine && !access ? NEEDS_ACCESS : undefined}
          onChange={(on) => run(setKeepAwake(on))}
        />
      </SettingRow>
      {phoneAwake === undefined ? null : (
        <SettingRow
          row={searchRows.phoneAwake}
          description={PHONE_AWAKE_LINES[phoneAwake.now].map((line) => (
            <span key={line} className="w-machines-settings__access">
              {line}
            </span>
          ))}
          disabled={phoneAwakeIdle}
          testId="settings-machines-phone-awake-row"
        >
          <SettingSwitch
            label={PHONE_AWAKE_LABEL}
            testId="link-phone-awake-switch"
            checked={phoneAwake.on && !phoneAwakeIdle}
            disabled={phoneAwakeIdle}
            title={!access ? NEEDS_ACCESS : phoneAwakeIdle ? PHONE_AWAKE_LINES['no-access'][0] : undefined}
            onChange={(on) => run(setPhoneAwake(on))}
          />
        </SettingRow>
      )}
      <SettingRow row={searchRows.tailscale} disabled={noMachine} testId="settings-machines-tailscale-row">
        <SettingSwitch label={TAILSCALE_LABEL} testId="link-tailscale-switch" checked={tailscale} disabled={noMachine} onChange={(on) => run(setTailscale(on))} />
      </SettingRow>
      {error ? (
        <p role="alert" className="w-machines-settings__error" data-testid="settings-machines-error">
          {error}
        </p>
      ) : null}
    </>
  )
}
