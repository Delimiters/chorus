import ActivityKit
import ExpoModulesCore
import WidgetKit

/**
 The whole native surface between JavaScript and the home screen.

 A widget and a Live Activity each run in their own process. Neither can
 execute the app's JavaScript, and neither can see inside the app's sandbox —
 the only thing all three share is the App Group container, which nothing in
 Expo can reach. So this module exists to do four things and deliberately
 nothing else:

 - write the snapshots the two widgets read,
 - ask WidgetKit to redraw now rather than at its own leisure,
 - drain the ticks made from the home screen, for the app to replay through
   the real completion path,
 - start, update and end the Live Activity.

 **It computes nothing.** The snapshot arrives as a JSON string the app already
 built from the projection it is rendering, and this writes those bytes
 unexamined. Anything cleverer here would be a second scheduler living in
 Swift, which is the exact failure `docs/POSTMORTEM-SWIFT.md` is about.
 */
public class WidgetBridgeModule: Module {
    /*
     * These three literals are duplicated in `targets/plan/Snapshot.swift` and
     * `targets/plan/TickIntent.swift`, because the extension and the app are
     * separate compilation units. `src/core/widget/contract.test.ts`
     * fails if they stop matching — the alternative is an app writing to one
     * path and a widget reading another, with no error on either side.
     */
    private static let appGroup = "group.com.delimiters.chorus"
    private static let snapshotFile = "plan-snapshot.json"
    private static let pendingTicksKey = "pendingTicks"
    private static let pendingUnticksKey = "pendingUnticks"

    /*
     * The routine widget's own projection, in the same container.
     *
     * A separate file rather than a second section of the first, so a chore
     * tick does not rewrite the routine's bytes — and, more to the point, does
     * not ask WidgetKit to redraw a widget whose content has not changed. iOS
     * budgets roughly 40-70 reloads a day across all of an app's widgets.
     */
    private static let routineSnapshotFile = "routine-snapshot.json"
    private static let pendingRoutineTicksKey = "pendingRoutineTicks"
    private static let pendingRoutineUnticksKey = "pendingRoutineUnticks"

    private static func url(for file: String) -> URL? {
        FileManager.default
            .containerURL(forSecurityApplicationGroupIdentifier: appGroup)?
            .appendingPathComponent(file)
    }

    private static var snapshotURL: URL? { url(for: snapshotFile) }
    private static var routineSnapshotURL: URL? { url(for: routineSnapshotFile) }

    /// The queue, as it stands. Shared by both widgets' read functions.
    private static func queue(_ key: String) -> [String] {
        guard let defaults = UserDefaults(suiteName: appGroup) else { return [] }
        return defaults.stringArray(forKey: key) ?? []
    }

    /**
     Forgets the keys the app has now written down.

     Removes only what it is given, rather than clearing the lot: a tap made
     *while* the app was replaying an earlier batch would otherwise be thrown
     away unprocessed.
     */
    private static func acknowledge(_ keys: [String], in key: String) {
        guard let defaults = UserDefaults(suiteName: appGroup) else { return }
        let done = Set(keys)
        let remaining = queue(key).filter { !done.contains($0) }
        if remaining.isEmpty {
            defaults.removeObject(forKey: key)
        } else {
            defaults.set(remaining, forKey: key)
        }
    }

    /// Writes a snapshot file atomically. False when the App Group is absent.
    private static func write(_ json: String, to url: URL?) -> Bool {
        guard let url, let data = json.data(using: .utf8) else { return false }
        do {
            // Atomic: a widget may read at any moment, including during this
            // write, and half a JSON document decodes to nothing.
            try data.write(to: url, options: .atomic)
            return true
        } catch {
            return false
        }
    }

    public func definition() -> ModuleDefinition {
        Name("WidgetBridge")

        /**
         Writes the snapshot and returns whether it landed.

         Returns `false` rather than throwing when the App Group is not
         reachable, which happens on a build whose provisioning profile lacks
         the group. The caller treats that as "no widget on this install" and
         carries on: a failed widget write must never break the app's own
         rendering.
         */
        Function("writeSnapshot") { (json: String) -> Bool in
            Self.write(json, to: Self.snapshotURL)
        }

        /**
         The routine widget's snapshot. Same contract, different file.

         Its own function rather than a `file` argument, so JavaScript cannot
         pass a path and the set of files this module will ever write stays
         visible in the source — which is also what `contract.test.ts` reads.
         */
        Function("writeRoutineSnapshot") { (json: String) -> Bool in
            Self.write(json, to: Self.routineSnapshotURL)
        }

        /**
         Asks one widget kind to rebuild its timeline.

         **Scoped, and it has to be.** This was `reloadAllTimelines()`, which
         undid the reason the two snapshots are separate files: a chore tick
         rewrote only `plan-snapshot.json`, and then asked the routine widget to
         redraw content that had not moved. iOS budgets roughly 40-70 reloads a
         day across *all* of an app's widgets, so with both widgets placed the
         budget went twice as fast — which is the stale-all-evening failure the
         split was justified by.

         The kind strings are the ones in each `StaticConfiguration`, and
         `src/core/widget/contract.test.ts` pins that they match and differ.
         */
        Function("reloadTimelines") { (kind: String) in
            WidgetCenter.shared.reloadTimelines(ofKind: kind)
        }

        /**
         The ticks made from the home screen. **Does not clear them.**

         Read-then-acknowledge, in two calls, because the first version took and
         cleared in one and lost ticks for real. Two ways:

         - On a cold start the app's queries have not resolved, so every key
           looked up nothing and was dropped as "archived" — a tick made on the
           lock screen before opening the app simply vanished.
         - Offline, the completion mutation rejects immediately (`retry: 0`) and
           the optimistic update rolls back, leaving no record anywhere that the
           tap happened.

         Neither failed loudly, and the only feedback channel — the box filling
         in the widget — lives in this process and would never be corrected.
         Now nothing is forgotten until the database has it.
         */
        Function("pendingTicks") { () -> [String] in
            Self.queue(Self.pendingTicksKey)
        }

        /**
         Un-ticks made on the home screen. **Does not clear them.**

         A second queue rather than a signed value in the first: a tick inserts
         a completion and an un-tick deletes one, and the app replays each
         through the mutation that already knows how. The widget's two intents
         remove the key from the other queue as they write, so tapping twice
         before the app opens leaves nothing to replay rather than one of each.
         */
        Function("pendingUnticks") { () -> [String] in
            Self.queue(Self.pendingUnticksKey)
        }

        /// Forgets the un-ticks the app has now written down.
        Function("acknowledgeUnticks") { (keys: [String]) in
            Self.acknowledge(keys, in: Self.pendingUnticksKey)
        }

        /**
         The routine widget's two queues, and their acknowledgements.

         **Separate queues, not a shared one**, and the reason is not tidiness:
         the app replays a chore tick through `useToggleCompletion` and a
         routine tick through `useToggleRoutine`, which may also complete a
         linked chore in the same transaction. One queue would make the app
         guess which kind of thing each key named, and the only way to guess is
         to look the key up in a list that may not have loaded yet — which is
         exactly how the first version of the chore drain threw away every tick
         made before the app was opened.
         */
        Function("pendingRoutineTicks") { () -> [String] in
            Self.queue(Self.pendingRoutineTicksKey)
        }

        Function("acknowledgeRoutineTicks") { (keys: [String]) in
            Self.acknowledge(keys, in: Self.pendingRoutineTicksKey)
        }

        Function("pendingRoutineUnticks") { () -> [String] in
            Self.queue(Self.pendingRoutineUnticksKey)
        }

        Function("acknowledgeRoutineUnticks") { (keys: [String]) in
            Self.acknowledge(keys, in: Self.pendingRoutineUnticksKey)
        }

        /// Forgets the ticks the app has now written down. See `acknowledge`.
        Function("acknowledgeTicks") { (keys: [String]) in
            Self.acknowledge(keys, in: Self.pendingTicksKey)
        }

        /**
         Starts the activity, or updates the one already running.

         There is at most one. A second would be a second lock-screen card
         saying almost the same thing, and ActivityKit gives no way to replace
         one atomically — so the running one is found and updated instead, which
         is also what makes this safe to call on every foreground.
         */
        AsyncFunction("showActivity") {
            (day: String, title: String, occurrenceKey: String, remaining: Int, total: Int,
             ink: String?, inkDark: String?) -> Bool in
            guard #available(iOS 16.2, *) else { return false }
            guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }

            let state = PlanAttributes.ContentState(
                title: title,
                occurrenceKey: occurrenceKey,
                remaining: remaining,
                total: total,
                ink: ink,
                inkDark: inkDark
            )

            /*
             * `staleDate` is what stops a stale card lying. Four hours out, iOS
             * dims the activity to say "this may be out of date" rather than
             * presenting an old chore list as current. The app refreshes it
             * every foreground, so in practice it is only reached by a phone
             * left alone — exactly when the dimming is right.
             */
            let content = ActivityContent(
                state: state,
                staleDate: Date().addingTimeInterval(4 * 60 * 60)
            )

            /*
             * An activity whose `day` differs is yesterday's. Ending it is the
             * point: iOS keeps one alive for up to eight hours, which spans a
             * day break, and a card headed with the wrong day is worse than no
             * card.
             *
             * The whole array is walked, with a flag — not `return`ed from on
             * the first match. `Activity.activities` has no documented
             * ordering, so returning early left yesterday's card up whenever it
             * happened to sort second: the exact thing this loop exists to
             * prevent, working or not depending on array order.
             */
            var updated = false
            for activity in Activity<PlanAttributes>.activities {
                if activity.attributes.day == day, !updated {
                    await activity.update(content)
                    updated = true
                } else {
                    await activity.end(nil, dismissalPolicy: .immediate)
                }
            }
            if updated { return true }

            do {
                _ = try Activity.request(
                    attributes: PlanAttributes(day: day),
                    content: content,
                    pushType: nil
                )
                return true
            } catch {
                /*
                 * Thrown when the user has denied activities, or when the app is
                 * in the background — iOS only lets a foreground app start one.
                 * Both are ordinary, so neither is an error worth surfacing.
                 */
                return false
            }
        }

        /// Ends every running activity. Called when the plan is finished, and
        /// when the day rolls over.
        AsyncFunction("endActivities") { () -> Bool in
            guard #available(iOS 16.2, *) else { return false }
            for activity in Activity<PlanAttributes>.activities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
            return true
        }
    }
}
