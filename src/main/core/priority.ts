import { constants, setPriority } from 'node:os'

// ---------------------------------------------------------------------------
// Process priority of the cores.
//
// sing-box and xray are on the path of every packet: a voice packet of Discord
// wakes sing-box (TUN), then xray (loopback SOCKS), and the same on the way
// back. At the default «normal» priority a game that keeps the CPU busy wins
// each of those wake-ups — Windows gives the foreground game long time slices,
// and a normal-priority core waits for the end of one at every hop. Measured
// (lab, 8 cores busy, Discord-like 50 pps × 160 B through sing-box → xray →
// VLESS+REALITY+Vision, 70 ms emulated link): median 105–165 ms, p99 270–430,
// max up to 490 instead of 75–80 / ~100; with the cores at «above normal»
// back to 74–76 / 87–118. The cores are I/O-bound (a few % of a core while
// gaming), so the game itself loses nothing noticeable.
//
// «Above normal», not «high»: under a big download xray can take a whole core
// and a «high» process would then take it from the game's threads.
// The TUN core (started by the broker as SYSTEM) gets the same class from the
// broker itself — see CORE_PROCESS_PS in broker.ts.
// ---------------------------------------------------------------------------

/** os.setPriority value: libuv maps it to ABOVE_NORMAL_PRIORITY_CLASS on Windows */
export const CORE_PRIORITY = constants.priority.PRIORITY_ABOVE_NORMAL

/**
 * Raise a core we spawned to «above normal». Never throws: a core at normal
 * priority still works (lags only under a CPU-heavy game).
 */
export function raiseCorePriority(
  pid: number | undefined,
  set: (pid: number, priority: number) => void = setPriority
): boolean {
  if (!pid) return false
  try {
    set(pid, CORE_PRIORITY)
    return true
  } catch {
    return false
  }
}
