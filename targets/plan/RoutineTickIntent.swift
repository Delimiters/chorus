import AppIntents
import WidgetKit

/// Ticking a routine item from the home screen.
///
/// The whole reason the routine widget is worth building: a personal routine is
/// a list you touch several times a day, at the moments you are least likely to
/// want to unlock a phone and find an app. iOS 17 and up lets a widget run an
/// App Intent from a Button without launching anything.
///
/// It writes an *intent to complete* into the shared container and reloads the
/// timeline. The app does the real write the next time it runs — through
/// `tick_routine`, which is one transaction over the routine completion and, if
/// the item is linked, the chore's. Doing that here would mean a second copy of
/// the completion rules in Swift, and the two would disagree about exactly the
/// things this project has already been bitten by: which day a tick belongs to,
/// and what it does to a linked chore.
@available(iOS 17.0, *)
struct RoutineTickIntent: AppIntent {
    static var title: LocalizedStringResource = "Mark routine item done"
    static var description = IntentDescription("Ticks something off today's routine.")

    @Parameter(title: "Occurrence")
    var occurrenceKey: String

    init() {}

    init(occurrenceKey: String) {
        self.occurrenceKey = occurrenceKey
    }

    func perform() async throws -> some IntentResult {
        /*
         * The hold first, then the snapshot. A finished row sinks beneath what
         * is left and falls off the end of a short widget, so setting these the
         * other way round would make the row vanish under the finger that
         * tapped it — which is the thing the hold exists to prevent.
         */
        TapHold.routine.hold(occurrenceKey)
        TapQueue.routine.add(occurrenceKey)
        RoutineSnapshot.markDone(id: occurrenceKey)
        WidgetCenter.shared.reloadTimelines(ofKind: "ChorusRoutineWidget")
        return .result()
    }
}

/**
 Taking a routine tick back from the home screen.

 Present from the first version rather than added after a complaint, which is
 the one thing worth saying about it. The chore widget shipped without it on the
 reasoning that a filled box which does nothing is a lie — true, and it left an
 accidental tick with no way back except tapping at it again, which hit the rows
 either side. Emily, on build 79: *"on the widget it's too easy to accidentally
 check a row, and then when she tried to uncheck that one she was accidentally
 checking other things"*.

 A routine is tapped more often than a chore list, so the same mistake would be
 made more often.
 */
@available(iOS 17.0, *)
struct RoutineUntickIntent: AppIntent {
    static var title: LocalizedStringResource = "Mark routine item not done"
    static var description = IntentDescription("Takes back a tick on today's routine.")

    @Parameter(title: "Occurrence")
    var occurrenceKey: String

    init() {}

    init(occurrenceKey: String) {
        self.occurrenceKey = occurrenceKey
    }

    func perform() async throws -> some IntentResult {
        // Held too, so an un-tick and a re-tick in quick succession both keep
        // the row under the finger rather than shuffling the list twice.
        TapHold.routine.hold(occurrenceKey)
        TapQueue.routine.addUntick(occurrenceKey)
        RoutineSnapshot.markUndone(id: occurrenceKey)
        WidgetCenter.shared.reloadTimelines(ofKind: "ChorusRoutineWidget")
        return .result()
    }
}
