import Foundation

/// What the app leaves for the routine widget to read.
///
/// The sibling of `Snapshot`, and the same contract in every structural
/// respect: a projection, not a database. No schedules, no rules, no dates to
/// compare. The engine stays the single place that decides what is due; this is
/// the answer it already computed, written down. Anything clever here would be
/// a second scheduler, and the two would drift — the failure
/// `docs/POSTMORTEM-SWIFT.md` exists to describe.
///
/// ## Three ways this differs from `Snapshot`, each deliberate
///
/// **The ink is on the snapshot, not the rows.** A chore can belong to either
/// person or to nobody, so its colour travels per row. A routine item has
/// exactly one owner by construction — this is *your* routine — so one pair of
/// hexes describes the whole file.
///
/// **Each row's bucket arrives as a finished label.** "Morning", not
/// "morning". Nothing here maps a bucket key to a name, because the app already
/// has that table in `src/core/routines/buckets.ts` and a second copy is the
/// drift above.
///
/// **It is a separate file in the same container.** Two widgets, two
/// projections, one App Group. A single file holding both would mean every
/// chore tick rewrote the routine's bytes and asked WidgetKit to redraw a
/// widget whose content had not changed — and iOS budgets roughly 40–70
/// reloads a day.
struct RoutineSnapshot: Codable {
    struct Row: Codable, Identifiable {
        /// The occurrence key. What a tick is addressed to, and unique per day.
        let id: String
        let title: String
        let done: Bool
        /// The bucket's display name, as the app spells it: "Morning".
        let bucket: String
    }

    let day: String
    let doneCount: Int
    let totalCount: Int
    /// The owner's ink on the paper ground; nil before the app has a roster.
    let ink: String?
    /// The same ink on the night ground. Hand-lifted, not derived — see
    /// src/design/inks.ts.
    let inkDark: String?
    let rows: [Row]
    /**
     When the app last wrote this, as ISO 8601 text.

     **A `String`, not a `Date`.** `Snapshot.swift` carries the full story: it
     was a `Date` with `dateDecodingStrategy = .iso8601`, and JavaScript's
     `new Date().toISOString()` always emits three fractional digits, which that
     strategy rejects. Every snapshot failed to decode, `load()` returned nil
     for ever, and the widget showed "Open Chorus" permanently with nothing
     logged on either side. Kept as text because nothing compares it.
     */
    let writtenAt: String

    /// The same container as the chore snapshot, a different file in it.
    static let fileName = "routine-snapshot.json"

    static var fileURL: URL? {
        FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: Snapshot.appGroup)?
            .appendingPathComponent(fileName)
    }

    /// Reads the snapshot, or nil when the app has never written one.
    ///
    /// Returning nil rather than an empty day matters: an empty day is a real
    /// state ("nothing in your routine today") and the widget says so plainly.
    /// "I have not been told yet" is a different thing and gets different words.
    static func load() -> RoutineSnapshot? {
        guard let url = fileURL, let data = try? Data(contentsOf: url) else { return nil }
        // No `dateDecodingStrategy`: there are no dates in here, deliberately.
        return try? JSONDecoder().decode(RoutineSnapshot.self, from: data)
    }

    private func with(rows: [Row], doneDelta: Int) -> RoutineSnapshot {
        RoutineSnapshot(
            day: day,
            doneCount: doneCount + doneDelta,
            totalCount: totalCount,
            ink: ink,
            inkDark: inkDark,
            rows: rows,
            writtenAt: writtenAt
        )
    }

    private static func rewrite(_ next: RoutineSnapshot) {
        guard let url = fileURL, let data = try? JSONEncoder().encode(next) else { return }
        try? data.write(to: url, options: .atomic)
    }

    /// Ticks one row in place, so the box fills the instant it is tapped.
    ///
    /// The app is the one that actually writes the completion — this only moves
    /// the local file so the tap is acknowledged now rather than at the end of a
    /// round trip the user cannot see.
    ///
    /// Neither this nor `markUndone` re-sorts `rows`, deliberately: the ordering
    /// rule lives in `src/core/widget/routineSnapshot.ts` and a second copy here
    /// is the drift this type's header is about. The consequence is that a row
    /// ticked from the home screen keeps its slot until the app next publishes,
    /// which is what the hold in `TapQueues.swift` is for.
    static func markDone(id: String) {
        guard let current = load() else { return }
        let counted = current.rows.first { $0.id == id }?.done == false
        let rows = current.rows.map { row in
            row.id == id
                ? Row(id: row.id, title: row.title, done: true, bucket: row.bucket)
                : row
        }
        rewrite(current.with(rows: rows, doneDelta: counted ? 1 : 0))
    }

    /// Takes a tick back in place, so the widget reflects an undo immediately.
    ///
    /// The mirror of `markDone`, and not optional: a finished row that was not a
    /// button left an accidental tick on the chore widget with no way back
    /// except tapping at it again, which hit the rows either side. Emily, on
    /// build 79. The routine widget starts with the undo rather than learning
    /// the same lesson twice.
    static func markUndone(id: String) {
        guard let current = load() else { return }
        // Only if it was actually counted, so a double tap cannot take the
        // count below the truth.
        let counted = current.rows.first { $0.id == id }?.done == true
        let rows = current.rows.map { row in
            row.id == id
                ? Row(id: row.id, title: row.title, done: false, bucket: row.bucket)
                : row
        }
        rewrite(current.with(rows: rows, doneDelta: counted ? -1 : 0))
    }
}
