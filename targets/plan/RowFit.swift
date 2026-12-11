import SwiftUI

/// One row's own height, and the gap drawn under it.
///
/// Shared by both widgets, which draw the same 22pt row with the same 6pt gap.
/// They did not start that way: the arithmetic below had two separate
/// off-by-one bugs while it lived inside the chore widget, and a second copy in
/// the routine widget would have been a second chance at both.
let rowHeight: CGFloat = 22
let rowGap: CGFloat = 6
/// What a row occupies when something follows it.
let rowPitch: CGFloat = rowHeight + rowGap
/// The "+N more" line: SF 12pt, whose line height is a shade over fourteen.
let footerHeight: CGFloat = 15

/**
 How many rows actually fit, measured rather than guessed.

 It was `family == .systemLarge ? 7 : 3`, which left a large widget with about
 three rows' worth of empty space under the list. Jake: *"The widget also has a
 lot of blank space at the bottom for some reason even though there's more room
 for tasks."*

 Two numbers cannot be right across three families and every screen size Apple
 ships, and the failure is silent in both directions — too few wastes the space,
 too many clips the last row. `GeometryReader` gives the real height, so this is
 arithmetic instead of a guess: subtract the "+N more" line's own pitch so it
 never gets pushed off by the rows it describes, and keep at least one row so a
 very short container still shows something.
 */
func rowsThatFit(in height: CGFloat, total: Int) -> Int {
    /*
     * `rowPitch` counts a row *and* the gap under it, so n rows occupy
     * `n * rowPitch - rowGap` — there is no gap after the last one. The first
     * version divided by the pitch without adding that gap back, and so lost a
     * row whenever the remainder was at least `rowHeight`.
     */
    let withoutFooter = Int(((height + rowGap) / rowPitch).rounded(.down))
    if withoutFooter >= total { return max(1, withoutFooter) }

    /*
     * Room for the "+N more" line, which needs its own height plus the gap
     * above it — not a whole row's pitch, which is what the first version
     * reserved. Over-reserving cost a second row, so a small widget showed two
     * where three fit: fewer rows than the hard-coded number this replaced,
     * while fixing a complaint about empty space.
     */
    let forRows = height + rowGap - (footerHeight + rowGap)
    return max(1, Int((forRows / rowPitch).rounded(.down)))
}
