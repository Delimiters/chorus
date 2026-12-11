import AppIntents
import WidgetKit

/// Ticking a chore from the home screen.
///
/// The hold and the queue live in `TapQueues.swift`, shared with the routine
/// widget's intents: the two surfaces behave the same way under a finger
/// because it is the same gesture, and they keep separate UserDefaults keys so
/// neither can retire or replay the other's row.
///
/// iOS 17 and up lets a widget run an App Intent from a Button without
/// launching the app, which is the whole reason this widget is worth building:
/// the common interaction with Chorus is "that's done", and making you open an
/// app to say so is most of the friction.
///
/// It writes an *intent to complete* into the shared container and reloads the
/// timeline. The app picks that up and does the real write — against the
/// engine, with the right occurrence key and the right `completedOn` — the
/// next time it runs. Doing the Supabase write from here would mean a second
/// copy of the completion rules living in Swift, and the two would disagree
/// about exactly the things this project has already been bitten by: which day
/// a tick belongs to, and what it does to an interval chore's next date.
@available(iOS 17.0, *)
struct TickIntent: AppIntent {
    static var title: LocalizedStringResource = "Mark done"
    static var description = IntentDescription("Marks a chore done on today's plan.")

    @Parameter(title: "Occurrence")
    var occurrenceKey: String

    init() {}

    init(occurrenceKey: String) {
        self.occurrenceKey = occurrenceKey
    }

    func perform() async throws -> some IntentResult {
        /*
         * The hold first, then the snapshot. A finished row is otherwise
         * hidden the instant it is written, so setting these the other way
         * round would make the row vanish under the finger that tapped it —
         * which is the thing the hold exists to prevent.
         */
        TapHold.plan.hold(occurrenceKey)
        TapQueue.plan.add(occurrenceKey)
        Snapshot.markDone(id: occurrenceKey)
        WidgetCenter.shared.reloadTimelines(ofKind: "ChorusWidget")
        return .result()
    }
}

/**
 Taking a tick back from the home screen.

 Emily, on build 79: *"on the widget it's too easy to accidentally check a row,
 and then when she tried to uncheck that one she was accidentally checking
 other things"*.

 The second half of that was the worse half, and it was a design mistake rather
 than a mis-tap: a finished row was deliberately **not** a button, on the
 reasoning that a filled box which does nothing is a lie. True, and it left the
 widget with no way to undo at all — so the only thing to do with an accidental
 tick was tap at it again, which hit the rows either side. The app has had an
 undo toast since Emily's *"i accidentally checked something off and it
 disappeared 😭"*; the home screen needs the same recoverability, not a
 narrower target alone.
 */
@available(iOS 17.0, *)
struct UntickIntent: AppIntent {
    static var title: LocalizedStringResource = "Mark not done"
    static var description = IntentDescription("Takes back a tick on today's plan.")

    @Parameter(title: "Occurrence")
    var occurrenceKey: String

    init() {}

    init(occurrenceKey: String) {
        self.occurrenceKey = occurrenceKey
    }

    func perform() async throws -> some IntentResult {
        // Held too, so an un-tick and a re-tick in quick succession both keep
        // the row under the finger rather than shuffling the list twice.
        TapHold.plan.hold(occurrenceKey)
        TapQueue.plan.addUntick(occurrenceKey)
        Snapshot.markUndone(id: occurrenceKey)
        WidgetCenter.shared.reloadTimelines(ofKind: "ChorusWidget")
        return .result()
    }
}
