import AppIntents
import SwiftUI
import WidgetKit

// MARK: - Timeline

struct RoutineEntry: TimelineEntry {
    let date: Date
    let snapshot: RoutineSnapshot?
    /**
     A finished row to keep showing anyway, because it was just tapped.

     Nil in every entry but the first one after a tap. Two entries come back
     from `getTimeline` in that case — this one now, and one without it at the
     moment the hold expires — so the row stays put for ten seconds and then
     steps aside with no reload spent: WidgetKit pre-renders future entries.
     */
    let holding: String?
}

/// When the routine widget asks itself what to show.
///
/// Same two mechanisms as the chore widget. The app calls
/// `reloadAllTimelines()` whenever its own data changes, which is free and
/// immediate while the app is open. For everything else — the day rolling over,
/// a tick made on the other phone to a shared item — the timeline asks again on
/// its own. iOS budgets that to roughly 40–70 reloads a day across *all* of an
/// app's widgets, which is the reason the two snapshots are separate files: a
/// chore tick must not spend a reload redrawing a routine whose content has not
/// moved.
struct RoutineProvider: TimelineProvider {
    func placeholder(in context: Context) -> RoutineEntry {
        RoutineEntry(date: Date(), snapshot: nil, holding: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (RoutineEntry) -> Void) {
        completion(RoutineEntry(date: Date(), snapshot: RoutineSnapshot.load(), holding: nil))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<RoutineEntry>) -> Void) {
        let now = Date()
        let snapshot = RoutineSnapshot.load()
        let next = Calendar.current.date(byAdding: .minute, value: 30, to: now) ?? now

        guard let held = TapHold.routine.current(now: now) else {
            completion(
                Timeline(
                    entries: [RoutineEntry(date: now, snapshot: snapshot, holding: nil)],
                    policy: .after(next)
                )
            )
            return
        }

        completion(
            Timeline(
                entries: [
                    RoutineEntry(date: now, snapshot: snapshot, holding: held.key),
                    RoutineEntry(date: held.until, snapshot: snapshot, holding: nil),
                ],
                policy: .after(next)
            )
        )
    }
}

// MARK: - Views

/// One routine row: the box, the title, and the bucket it belongs to.
///
/// ## What is tappable
///
/// **The box ticks. The title opens the app.** The same split the chore widget
/// arrived at after Emily's build-79 report, applied from the start here: a
/// 22pt-tall full-width live target on a home screen you also swipe and
/// long-press is easy to hit by accident, and a routine gets tapped more often
/// than a chore list does.
///
/// A finished row is a button too, running `RoutineUntickIntent`.
/// Recoverability first — the chore widget had to learn that twice.
///
/// There is no ink stripe. Every row in this widget belongs to the same person,
/// so a per-row colour would encode nothing; the ink appears once, in the
/// header, which is also the rule the app follows (`docs/DESIGN_SYSTEM.md`:
/// ink never appears alone).
struct RoutineRowView: View {
    let row: RoutineSnapshot.Row
    /// Whether there is room to say which part of the day this belongs to.
    let showBucket: Bool

    var body: some View {
        HStack(spacing: 8) {
            if row.done {
                Button(intent: RoutineUntickIntent(occurrenceKey: row.id)) {
                    target
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(row.title), done. Take it back")
            } else {
                Button(intent: RoutineTickIntent(occurrenceKey: row.id)) {
                    target
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Mark \(row.title) done")
            }

            /*
             * Inert, so it falls through to opening the app. This is the half
             * of the row that is safe to touch, and it is most of it.
             */
            Text(row.title)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(row.done ? Color.faint : Color.ink)
                .strikethrough(row.done, color: .faint)
                .lineLimit(1)

            Spacer(minLength: 4)

            /*
             * The bucket, in the space the Spacer was already holding — so it
             * costs no row height and no layout arithmetic. Dropped on a small
             * widget, where the title has about thirteen characters to work
             * with and context loses to legibility.
             *
             * `fixedSize` because a truncated "MORNIN" would be worse than not
             * saying it; the title gives way instead, and it is already
             * `lineLimit(1)`.
             */
            if showBucket {
                Text(row.bucket.uppercased())
                    .font(.system(size: 9, weight: .semibold))
                    .kerning(0.8)
                    .foregroundStyle(Color.faint)
                    .fixedSize()
            }
        }
        .frame(height: rowHeight)
    }

    /// The box, inside a target big enough to mean it.
    ///
    /// 44pt — `MIN_TARGET` — and the full height of the row, which is as much
    /// as a 22pt row can give. `src/design/tapTargets.test.ts` cannot see
    /// Swift, so this is the note that says so.
    ///
    /// `.leading`, so the extra width goes to the right of the box rather than
    /// being split either side. Centred, the 20pt box sat 12pt off the edge and
    /// pushed the title 24pt right — paying twice for the same 44pt.
    private var target: some View {
        box
            .frame(width: 44, height: rowHeight, alignment: .leading)
            .contentShape(Rectangle())
    }

    private var box: some View {
        RoundedRectangle(cornerRadius: 5)
            .strokeBorder(row.done ? Color.ink : Color.faint, lineWidth: 1.6)
            .background(
                RoundedRectangle(cornerRadius: 5).fill(row.done ? Color.ink : .clear)
            )
            .frame(width: 20, height: 20)
            .overlay(
                Image(systemName: "checkmark")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundStyle(Color.paper)
                    .opacity(row.done ? 1 : 0)
            )
    }
}

struct RoutineWidgetView: View {
    let entry: RoutineEntry
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    /**
     The rows worth a slot: what is left, plus whatever was just tapped.

     A finished row is **not** shown. Jake, about the chore widget: *"once you
     check something it just stays on there indefinitely rather than being
     eventually replaced by another task"* — and sinking them to the bottom only
     replaced them once there was enough left to push them off. A routine is
     longer than a day's chores and gets ticked in bursts, so on a three-row
     widget that would be most of the face, most of the morning.

     The header keeps saying "3 of 7", so nothing is hidden about the day; the
     *list* is just about what remains.

     The exception is the row under your finger. Hiding it the instant it is
     ticked would take the undo with it.

     No ordering happens here. The app writes the rows outstanding-first in the
     day's own order, so dropping the finished ones leaves the next ones as it
     chose them; a second copy of that rule in Swift is the drift
     `POSTMORTEM-SWIFT.md` is about.
     */
    private func candidates(_ snapshot: RoutineSnapshot) -> [RoutineSnapshot.Row] {
        snapshot.rows.filter { !$0.done || $0.id == entry.holding }
    }

    /**
     The rows that actually fit, with the held one guaranteed to be among them.

     `prefix` alone is not enough, and the gap opens on the flow people actually
     use: tap a row on the widget, then open the app. The app drains the tick,
     writes the completion, and republishes — and the projection sinks finished
     rows to the end. So the row under your finger, which `candidates` has just
     gone to the trouble of keeping, arrives last and falls into "+2 more" while
     the hold is still running. The undo is gone, which is the entire thing the
     hold exists for.

     When that happens the held row takes the last visible slot. It costs ten
     seconds of one outstanding item's visibility, which is the right way round.
     The "+N more" count is unchanged by the swap — one row in, one row out.
     */
    private func windowed(_ rows: [RoutineSnapshot.Row], shown: Int) -> [RoutineSnapshot.Row] {
        var visible = Array(rows.prefix(shown))
        guard let held = entry.holding,
              !visible.contains(where: { $0.id == held }),
              let row = rows.first(where: { $0.id == held })
        else { return visible }

        /*
         `rowsThatFit` returns `max(1, …)` on both paths and the caller only
         renders when `candidates` is non-empty, so `prefix` is never empty
         here. Asserted rather than handled: an arm for it would be dead *and*
         dishonest, showing one row while the footer went on printing "+N more"
         for all of them.
         */
        assert(!visible.isEmpty, "windowed() called with no visible rows")

        visible[visible.count - 1] = row
        return visible
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let snapshot = entry.snapshot {
                header(snapshot)

                if snapshot.rows.isEmpty {
                    /*
                     * A real state, and a different one from the file being
                     * absent: this person has nothing in their routine for
                     * today, which is worth saying plainly rather than as a
                     * blank panel.
                     */
                    Spacer()
                    Text("Nothing in your routine today.")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Color.ink)
                    Spacer()
                } else if candidates(snapshot).isEmpty {
                    Spacer()
                    Text("Routine done.")
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(Color.ink)
                    Spacer()
                } else {
                    let rows = candidates(snapshot)
                    GeometryReader { geometry in
                        let shown = rowsThatFit(in: geometry.size.height, total: rows.count)
                        VStack(alignment: .leading, spacing: rowGap) {
                            ForEach(windowed(rows, shown: shown)) { row in
                                RoutineRowView(row: row, showBucket: family != .systemSmall)
                            }
                            if rows.count > shown {
                                Text("+\(rows.count - shown) more")
                                    .font(.system(size: 12, weight: .medium))
                                    .foregroundStyle(Color.faint)
                            }
                            Spacer(minLength: 0)
                        }
                    }
                }
            } else {
                // Never been told, as opposed to nothing to do. Different
                // state, different words — a widget claiming an empty routine
                // it has not been given would be lying confidently.
                Text("Open Chorus")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(Color.ink)
                Text("to set up your routine here")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(Color.faint)
            }
        }
        .containerBackground(Color.paper, for: .widget)
    }

    /// "ROUTINE · 3 of 7", with the owner's ink as the one piece of colour.
    ///
    /// The dot is drawn in their ink and sits beside the word, which is the
    /// app's rule: ink never appears alone, always next to something that says
    /// what it means.
    private func header(_ snapshot: RoutineSnapshot) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Circle()
                .fill(inkColor(snapshot.ink, snapshot.inkDark, scheme))
                .frame(width: 6, height: 6)
            Text("ROUTINE")
                .font(.system(size: 10, weight: .semibold))
                .kerning(1.2)
                .foregroundStyle(Color.faint)
            Spacer()
            Text("\(snapshot.doneCount) of \(snapshot.totalCount)")
                .font(.system(size: 12, weight: .semibold))
                .monospacedDigit()
                .foregroundStyle(Color.faint)
        }
    }
}

// MARK: - Widget

struct RoutineWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "ChorusRoutineWidget", provider: RoutineProvider()) { entry in
            RoutineWidgetView(entry: entry)
        }
        .configurationDisplayName("Your routine")
        .description("What is left in today's routine. Tap a row to tick it off.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
