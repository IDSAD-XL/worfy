import { useStill } from './loading'
import './spinner.css'

/**
 * The ring that turns beside the words of a short action under way (worfy-polish ticket 621). The words say what goes on:
 * a screen reader does not hear the ring, and with reduced motion it stands still. Where something is read that will fill
 * the place, its outlines show instead (Skeleton.tsx).
 */
export function Spinner({ size = 10, className }: { size?: number; className?: string }) {
  return <span className={className === undefined ? 'w-spinner' : `w-spinner ${className}`} style={{ width: size, height: size }} data-still={useStill()} aria-hidden="true" />
}
