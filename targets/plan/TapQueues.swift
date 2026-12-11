import Foundation

/**
 How long a row just touched on the home screen stays where it is.

 Ten seconds, Jake's call. The app's undo toast is five, and matching it was the
 argument for five here — but reaching for an undo on a home screen you have
 just tapped by accident is a slower business than catching a toast in an app
 you are already looking at.

 It is the widget's whole undo window: after this the row is gone from the
 widget and taking it back means opening the app. That is the trade for the row
 not sitting there all day, which is what Jake reported.

 One value for both widgets. The chores and the routine behave the same way on
 a home screen because they are the same gesture, and two numbers that were
 meant to agree are two numbers that eventually will not.
 */
let holdSeconds: TimeInterval = 10

/**
 The row to keep showing even though it is finished, and until when.

 **Widget-local state, deliberately not part of a snapshot.** A snapshot is the
 app's description of the day and its field list is pinned by
 `src/core/widget/contract.test.ts`; "I tapped this four seconds ago" is not a
 fact about the day, it is a fact about this device's last few seconds. Putting
 it here keeps the cross-process contract exactly as narrow as it was.

 ## One type, two instances, separate keys

 The chore widget and the routine widget each hold their own last tap. Sharing
 one pair of keys would be nearly harmless — occurrence keys do not collide
 across the two, so neither would ever hold the other's row — but "nearly" is
 doing a lot of work there, and the failure would be a row in one widget
 refusing to retire because the other widget was tapped. Two instances of one
 tested type costs a line and removes the question.
 */
struct TapHold {
    let keyName: String
    let untilName: String

    static let plan = TapHold(keyName: "recentTapKey", untilName: "recentTapUntil")
    static let routine = TapHold(
        keyName: "recentRoutineTapKey",
        untilName: "recentRoutineTapUntil"
    )

    private var defaults: UserDefaults? {
        UserDefaults(suiteName: Snapshot.appGroup)
    }

    func hold(_ id: String) {
        guard let defaults else { return }
        defaults.set(id, forKey: keyName)
        defaults.set(Date().addingTimeInterval(holdSeconds), forKey: untilName)
    }

    /// The key still being held, and when it expires — nil once it has.
    func current(now: Date = Date()) -> (key: String, until: Date)? {
        guard let defaults,
              let key = defaults.string(forKey: keyName),
              let until = defaults.object(forKey: untilName) as? Date,
              until > now
        else { return nil }
        return (key, until)
    }
}

/**
 Taps made on the home screen that the app has not yet written down.

 A queue rather than a flag, because several can happen between two launches —
 and keyed by occurrence, so replaying it twice is the same as replaying it
 once. That idempotency is not incidental: the unique constraints on
 `(chore_id, occurrence_key)` and `(routine_item_id, occurrence_key)` are what
 make the app's own optimistic ticking safe, and this rides on the same
 guarantee.

 ## Why there are two arrays per queue and not one signed value

 A tick inserts a completion and an un-tick deletes one. They are not opposites
 in the database, and the app replays each through the mutation that already
 knows how.

 Keeping them apart also means a tick and an un-tick of the same thing between
 two launches resolve to whichever the person did last, because each `enqueue`
 withdraws the key from the other array.

 Precisely: it leaves **one** intention queued, not an empty pair. A cancelled
 tick-then-un-tick leaves an un-tick, which the app's drain then no-ops because
 the occurrence is not completed — so that guard is load-bearing rather than
 redundant. Removing it would let the leftover un-tick delete a completion the
 *other* person made in the meantime.

 ## Why the two widgets get separate queues

 Not tidiness. The app replays a chore tick through `useToggleCompletion` and a
 routine tick through `useToggleRoutine`, and the second may also complete a
 linked chore in the same transaction. A single queue would make the app guess
 which kind of thing each key named — and the guess would be made by looking a
 key up in a list that may not have loaded yet, which is exactly how the first
 version of the chore drain threw away every tick made before the app opened.
 */
struct TapQueue {
    let pendingKey: String
    let untickKey: String

    static let plan = TapQueue(pendingKey: "pendingTicks", untickKey: "pendingUnticks")
    static let routine = TapQueue(
        pendingKey: "pendingRoutineTicks",
        untickKey: "pendingRoutineUnticks"
    )

    private var defaults: UserDefaults? {
        UserDefaults(suiteName: Snapshot.appGroup)
    }

    private func enqueue(_ key: String, into queue: String, cancelling other: String) {
        guard let defaults else { return }

        /*
         * The opposite intention, withdrawn.
         *
         * Tick then un-tick before the app next opens should leave nothing to
         * replay, not one of each — and without this the app would apply them
         * in queue order and land wherever that happened to put it.
         */
        let opposite = (defaults.stringArray(forKey: other) ?? []).filter { $0 != key }
        if opposite.isEmpty {
            defaults.removeObject(forKey: other)
        } else {
            defaults.set(opposite, forKey: other)
        }

        var keys = defaults.stringArray(forKey: queue) ?? []
        guard !keys.contains(key) else { return }
        keys.append(key)
        defaults.set(keys, forKey: queue)
    }

    func add(_ key: String) {
        enqueue(key, into: pendingKey, cancelling: untickKey)
    }

    func addUntick(_ key: String) {
        enqueue(key, into: untickKey, cancelling: pendingKey)
    }
}
