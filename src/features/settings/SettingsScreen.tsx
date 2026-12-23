/**
 * Settings, grouped by what a change actually affects.
 *
 * Household settings are shared and either person can change them. Everything
 * else — notifications, display — is per phone, because a reminder is scheduled
 * by the device that shows it and cannot be set for somebody else.
 *
 * ── A note on the copy ────────────────────────────────────────────────────
 *
 * Every hint here describes what the setting does for the person reading it.
 * It does not explain why the default was chosen, name internal concepts
 * ("buckets", "the queue"), or refer to how the app is built. That is what this
 * screen used to do — Jake: *"super AI sounding descriptions that like
 * reference specific context of our conversations"* — and it read as notes to
 * ourselves left on the page.
 */

import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform, ScrollView, Switch, View, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  DAY_START_MAX,
  DAY_START_MIN,
  describeDayStart,
  safeDayStart,
} from '@/core/civil/daybreak';
import type { CivilTime, Weekday } from '@/core/civil/types';
import { MAX_PENDING } from '@/core/notify/plan';
import {
  useHousehold,
  useMembers,
  useSetPlanGroupOrder,
  useSetPushEnabled,
  useUpdateHousehold,
  type PlanGroupOrder,
} from '@/data/hooks/useHousehold';
import { notificationsAvailable } from '@/data/notifications';
import { SectionHeader } from '@/design/ChoreRow';
import { BackBar, Button, ErrorState, LoadingState, Stack, Txt } from '@/design/components';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { FieldGroup, SegmentedControl, Stepper } from '@/design/controls';
import { INSISTENCE_LEVELS, describeInsistence, insistenceLabel } from '@/core/notify/insistence';
import { useTheme } from '@/design/theme';
import { radius, space } from '@/design/tokens';
import { useReminderStore } from '@/stores/reminderStore';
import { BUCKETS, bucketRange, describeBucket, type TimeBucket } from '@/core/routines/buckets';
import { SingleTimeField } from '@/features/common/SingleTimeField';
import { useRoutineItems, useSetShareRoutine } from '@/data/hooks/useRoutines';
import { useUserId } from '@/stores/sessionStore';
import { useViewPreference, useViewStore } from '@/stores/viewStore';
import { useDeleteAccount } from '@/data/hooks/useAuth';
import { REMINDER_TIMES } from '@/design/times';

/**
 * One-tap choices per bucket, inside that bucket's own window.
 *
 * Offering 7am for the Night reminder would schedule it outside the window it
 * is about, so each list is drawn from its own part of the day.
 */
const BUCKET_PRESETS: Record<TimeBucket, readonly CivilTime[]> = {
  morning: ['06:00', '07:00', '08:00', '09:00'] as CivilTime[],
  afternoon: ['12:00', '12:30', '13:00', '15:00'] as CivilTime[],
  evening: ['17:00', '17:30', '18:00', '19:00'] as CivilTime[],
  night: ['20:00', '20:30', '21:00', '22:00'] as CivilTime[],
};

/** Times people actually pick. A free-text time field is a keyboard for nothing. */
const WEEK_STARTS: readonly { value: string; label: string }[] = [
  { value: '0', label: 'Sunday' },
  { value: '1', label: 'Monday' },
  { value: '6', label: 'Saturday' },
];

/** From the manifest, so a version bump needs no code change. */
const appVersion = Constants.expoConfig?.version ?? '—';
const buildNumber =
  Platform.OS === 'ios'
    ? (Constants.expoConfig?.ios?.buildNumber ?? '—')
    : String(Constants.expoConfig?.android?.versionCode ?? '—');

export function SettingsScreen() {
  const { compactRows } = useViewPreference();
  const setCompactRows = useViewStore((state) => state.setCompactRows);
  const router = useRouter();
  /**
   * Two steps, and the confirming step spells out what survives.
   *
   * Apple requires deletion to be reachable in-app; it does not require it to
   * be reachable by accident. The wording matters more than the extra tap —
   * "your completions stay, your housemate keeps their history" is the part
   * nobody would guess.
   */
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const deleteAccount = useDeleteAccount();
  const { colors } = useTheme();
  const household = useHousehold();
  const updateHousehold = useUpdateHousehold();

  const policy = useReminderStore((s) => s.policy);
  const setEnabled = useReminderStore((s) => s.setEnabled);
  const setDefaultTime = useReminderStore((s) => s.setDefaultTime);
  const setIncludeUnassigned = useReminderStore((s) => s.setIncludeUnassigned);
  const setRoutineInsistence = useReminderStore((s) => s.setRoutineInsistence);
  const setWatchHousemateRoutine = useReminderStore((s) => s.setWatchHousemateRoutine);
  const setIncludeOthers = useReminderStore((s) => s.setIncludeOthers);
  const setIncludeRoutines = useReminderStore((s) => s.setIncludeRoutines);
  const setBucketTime = useReminderStore((s) => s.setBucketTime);
  const userId = useUserId();
  const members = useMembers();
  const setPlanGroupOrder = useSetPlanGroupOrder();
  /* Chores while the query is in flight — the order the app shipped with, so
     the control does not visibly flip a moment after the screen opens. */
  const planGroupOrder: PlanGroupOrder =
    (members.data ?? []).find((m) => m.userId === userId)?.planGroupOrder ?? 'chores';
  const routineItems = useRoutineItems();
  const setShareRoutine = useSetShareRoutine();
  const sharedByMe = routineItems.data?.sharedByMe ?? false;
  const myRoutineCount = routineItems.data?.items.filter((i) => i.ownerId === userId).length ?? 0;

  const weekStartsOn = String(household.data?.weekStartsOn ?? 0);
  // Follows the column's default while the household is still loading, so the
  // switch does not flash the wrong way and correct itself a frame later. It
  // was left at `false` when the default flipped, which is exactly that flash.
  const autoPlan = household.data?.autoPlan ?? true;
  // Clamped through the same helper the data layer uses, so a loading household
  // shows the default rather than hour zero and then corrects itself.
  const dayStartsAtHour = safeDayStart(household.data?.dayStartsAtHour);

  /*
   * Defaults to on while the members query is in flight, matching the column,
   * so the switch does not flash off and correct itself.
   */
  const setPushEnabled = useSetPushEnabled();
  const pushEnabled = (members.data ?? []).find((m) => m.userId === userId)?.pushEnabled ?? true;
  const timeZone = household.data?.timeZone ?? 'UTC';

  /** The device's zone, for the "this looks wrong" case below. */
  const deviceZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return null;
    }
  }, []);

  if (household.isLoading) return <LoadingState />;
  if (household.error) return <ErrorState message={(household.error as Error).message} />;

  const row = (label: string, hint: string | null, control: React.ReactNode) => (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space.sm,
        paddingHorizontal: space.md,
        borderRadius: radius.md,
        backgroundColor: colors.sunken,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>
        <Txt variant="body">{label}</Txt>
        {hint === null ? null : (
          <Txt variant="small" tone="faint">
            {hint}
          </Txt>
        )}
      </View>
      {control}
    </View>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }} edges={['top']}>
      <ScrollView
        /*
          Shrinks the scroller by the keyboard rather than letting the keyboard
          cover it. Applied to every scroll view in the app that contains a text
          input, after Jake hit it on the notes page: *"keyboard needs to make
          the whole view shrink so nothing's behind it (it should really do that
          everywhere in the app probably)"*. Android resizes the window itself,
          so this is iOS-only by design.
        */
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: space.lg, paddingBottom: space.xxxl }}
      >
        <BackBar onPress={() => (router.canGoBack() ? router.back() : router.replace('/house'))} />

        <Txt variant="display" accessibilityRole="header">
          Settings
        </Txt>

        <SectionHeader title="Household" />
        <Stack gap={space.sm}>
          <FieldGroup
            label="Week starts on"
            hint="Changes which day weekly chores start on, and the date picker."
          >
            <SegmentedControl
              segments={WEEK_STARTS}
              value={weekStartsOn}
              onChange={(value) =>
                updateHousehold.mutate({ weekStartsOn: Number(value) as Weekday })
              }
              label="Week starts on"
            />
          </FieldGroup>

          {/*
            Under "Household", not "Your daily plan", even though it is about
            the plan. It is one answer for both people: it decides what a plan
            row *means*, and two answers would make the same row read as "I am
            doing this" on one phone and "the app put this here" on the other.
          */}
          {row(
            'Add overdue chores',
            'Both plans always start with what is due today, plus anything either of you has flagged. Turn this on to add what is still late from earlier days as well — one-time tasks included, however old.',
            <Switch
              value={autoPlan}
              onValueChange={(value) => updateHousehold.mutate({ autoPlan: value })}
              accessibilityLabel="Add overdue chores"
            />,
          )}

          {/*
            Phrased as when the day *ends*, which is how Jake asked for it —
            *"make it so the day ends at like 3am"* — and how anybody thinks
            about it at one in the morning. The stored value is the hour the next
            day begins, which is the same fact said the other way round and the
            form the engine needs.
          */}
          <FieldGroup
            label="Day ends at"
            hint={`Anything finished before ${describeDayStart(dayStartsAtHour)} counts towards the day before, so a late night does not land on tomorrow. Shared, because you share a plan. Nothing already recorded is rewritten — but moving this line now can put something you ticked tonight on the other side of it.`}
          >
            <Stepper
              value={dayStartsAtHour}
              onChange={(hour) => updateHousehold.mutate({ dayStartsAtHour: hour })}
              min={DAY_START_MIN}
              max={DAY_START_MAX}
              label="day ends at"
              unit={describeDayStart}
            />
          </FieldGroup>

          {row(
            'Time zone',
            deviceZone !== null && deviceZone !== timeZone
              ? `This phone is set to ${deviceZone}, but chore dates follow ${timeZone}.`
              : 'Decides when a day starts and ends for due dates.',
            <Txt variant="small" tone="faint">
              {timeZone}
            </Txt>,
          )}
        </Stack>

        {/*
          Its own section, and pointedly not under "on this phone".
          
          Every other view preference here is per device. This one is on your
          profile, because two people can want opposite answers and an account
          is what tells them apart — filing it under a heading that says "this
          phone" would be a lie about where it lives and who it follows.
        */}
        <SectionHeader title="Your daily plan" />
        <Stack gap={space.sm}>
          <FieldGroup
            label="Show first"
            hint="Which group leads your plan. Yours, not the household's — your housemate keeps their own order."
          >
            <SegmentedControl
              segments={[
                { value: 'chores', label: 'Chores' },
                { value: 'oneOff', label: 'One-time tasks' },
              ]}
              value={planGroupOrder}
              onChange={(order) => setPlanGroupOrder.mutate(order)}
              label="Which group leads your plan"
            />
            {/* The write rolls back on failure, so the control springs back to
                where it was. Unexplained, that reads as a broken toggle. */}
            {setPlanGroupOrder.error == null ? null : (
              <Txt variant="small" tone="danger">
                {(setPlanGroupOrder.error as Error).message}
              </Txt>
            )}
          </FieldGroup>
        </Stack>

        <SectionHeader title="Display on this phone" />
        <Stack gap={space.sm}>
          {row(
            'Compact rows',
            'Show each chore on one line on Today and the plan. Tap the chevron on a row for its schedule, notes and steps.',
            <Switch
              value={compactRows}
              onValueChange={setCompactRows}
              accessibilityLabel="Compact rows"
            />,
          )}
        </Stack>

        {/*
          Its own section, above the per-phone ones, because it is the only
          notification setting that follows *you* rather than the device —
          it lives on your membership row, so it is the same answer on every
          phone you sign in to.
        */}
        <SectionHeader title="About your housemate" />
        <Stack gap={space.sm}>
          {row(
            'Tell me what they do',
            'A notification when they finish a chore or add a new one. Yours alone — they cannot change it for you, and you cannot change theirs.',
            <Switch
              value={pushEnabled}
              onValueChange={(value) => setPushEnabled.mutate(value)}
              accessibilityLabel="Tell me what they do"
            />,
          )}
          {setPushEnabled.error == null ? null : (
            <Txt variant="small" tone="danger">
              {(setPushEnabled.error as Error).message}
            </Txt>
          )}
        </Stack>

        <SectionHeader title="Notifications on this phone" />
        <Stack gap={space.sm}>
          {!notificationsAvailable ? (
            <Txt variant="small" tone="faint">
              Reminders only work in the Chorus app on your phone, not in a browser.
            </Txt>
          ) : (
            <>
              {row(
                'Chore reminders',
                'A notification when one of your chores is due. Set on this phone, for this phone.',
                <Switch
                  value={policy.enabled}
                  onValueChange={setEnabled}
                  accessibilityLabel="Chore reminders"
                />,
              )}

              {policy.enabled ? (
                <>
                  <FieldGroup
                    label="Default time"
                    hint="When to remind you about chores that have no time of their own."
                  >
                    <SegmentedControl
                      segments={REMINDER_TIMES}
                      value={policy.defaultTime}
                      onChange={(value) => setDefaultTime(value as CivilTime)}
                      label="Reminder time"
                    />
                  </FieldGroup>

                  {row(
                    'Unassigned chores',
                    'Chores nobody is assigned to. Your housemate only gets these if they turn it on as well.',
                    <Switch
                      value={policy.includeUnassigned}
                      onValueChange={setIncludeUnassigned}
                      accessibilityLabel="Remind me about unassigned chores"
                    />,
                  )}

                  {row(
                    "Everyone else's chores",
                    'Chores assigned to somebody other than you.',
                    <Switch
                      value={policy.includeOthers}
                      onValueChange={setIncludeOthers}
                      accessibilityLabel="Remind me about other people's chores"
                    />,
                  )}

                  {row(
                    'Routine reminders',
                    'One reminder per part of the day, covering the routine items you asked to be reminded about — plus one for anything you gave a specific time.',
                    <Switch
                      value={policy.includeRoutines}
                      onValueChange={setIncludeRoutines}
                      accessibilityLabel="Routine reminders"
                    />,
                  )}

                  {policy.includeRoutines ? (
                    <>
                      {/*
                        The time set here is when the reminder is *sent*, not
                        when that part of the day begins — morning begins at
                        05:00, which nobody wants to be told about their
                        stretches. The window is shown beside each so the two
                        cannot be mistaken for one another.
                      */}
                      <Txt variant="small" tone="faint" style={{ paddingHorizontal: space.md }}>
                        Choose when each reminder is sent. The times in brackets are the part of the
                        day it covers.
                      </Txt>
                      {BUCKETS.map((bucket) => {
                        const range = bucketRange(bucket);
                        return (
                          <SingleTimeField
                            key={bucket}
                            label={`${describeBucket(bucket)} (${range.from}–${range.to})`}
                            value={policy.bucketTimes[bucket]}
                            presets={BUCKET_PRESETS[bucket]}
                            onChange={(time) => setBucketTime(bucket, time)}
                          />
                        );
                      })}
                    </>
                  ) : null}

                  {policy.includeRoutines ? (
                    <>
                      <SectionHeader title="Reminding you about your routine" />
                      {/*
                        A list with a description on every option, not a
                        segmented control with one caption under it.

                        Jake: *"Just make sure the setting options are clear and
                        coherent; you have a habit of making cryptic settings
                        labels."* The first version was four adjectives —
                        Gentle, Insistent, Relentless — which is a coherent
                        scale of feeling that says nothing about what any of
                        them do, and a single caption under a segmented control
                        makes the reader click through the options to find out.

                        Both the names and the descriptions come from
                        `core/notify/insistence.ts`, beside the behaviour they
                        describe, so neither can drift from it.
                      */}
                      {INSISTENCE_LEVELS.map((level) => {
                        const selected = policy.routineInsistence === level;
                        return (
                          <Pressable
                            key={level}
                            onPress={() => setRoutineInsistence(level)}
                            accessibilityRole="radio"
                            accessibilityState={{ selected }}
                            accessibilityLabel={insistenceLabel(level)}
                            accessibilityHint={describeInsistence(level)}
                            style={{
                              flexDirection: 'row',
                              alignItems: 'flex-start',
                              gap: space.md,
                              // The whole row is the target, and it clears the
                              // 44pt minimum on its own without a minHeight.
                              paddingVertical: space.md,
                              paddingHorizontal: space.md,
                              borderRadius: radius.md,
                              backgroundColor: selected ? colors.raised : colors.sunken,
                            }}
                          >
                            <View style={{ flex: 1, gap: 2 }}>
                              <Txt variant="body">{insistenceLabel(level)}</Txt>
                              <Txt variant="small" tone="faint">
                                {describeInsistence(level)}
                              </Txt>
                            </View>
                            {selected ? (
                              <MaterialCommunityIcons
                                name="check"
                                size={20}
                                color={colors.text}
                                accessibilityElementsHidden
                              />
                            ) : null}
                          </Pressable>
                        );
                      })}
                      {policy.routineInsistence !== 'off' ? (
                        <Txt variant="small" tone="faint" style={{ paddingHorizontal: space.md }}>
                          You do not need to switch items on one by one — these cover all of them.
                          Ticking something off stops the rest of its reminders next time this phone
                          opens the app.
                        </Txt>
                      ) : null}
                    </>
                  ) : null}

                  <Txt variant="small" tone="faint" style={{ paddingHorizontal: space.md }}>
                    {`Your phone holds about ${MAX_PENDING} reminders at a time. Past that, the soonest ones win.`}
                  </Txt>

                  <SectionHeader title="Your housemate's routine" />
                  {row(
                    'Tell me what they have left to do',
                    'Three hours after each part of their day, you get one alert saying how many items they have left — and nothing at all if they have finished. Makes a sound. Only works if they have switched on “Share my routine”.',
                    <Switch
                      value={policy.watchHousemateRoutine}
                      onValueChange={setWatchHousemateRoutine}
                      accessibilityLabel="Tell me what they have left to do"
                    />,
                  )}
                  {policy.watchHousemateRoutine ? (
                    <Txt variant="small" tone="faint" style={{ paddingHorizontal: space.md }}>
                      The number is counted when the alert is scheduled. If they finish after that,
                      this phone cancels the alert next time you open the app — so if your phone has
                      been asleep, the number you see can be out of date.
                    </Txt>
                  ) : null}

                  {/*
                    "New chores" used to be a switch here. It wrote a
                    preference that nothing reads: announcing a chore your
                    housemate just added needs a push from their phone to
                    yours, which needs a paid Apple account. A control that
                    cannot do anything is worse than its absence — this screen
                    already refuses to show a reminder switch on a build that
                    cannot schedule reminders, for the same reason.

                    `announceNewChores` stays in the store, so the setting
                    returns with the feature rather than being re-invented.
                  */}
                </>
              ) : null}
            </>
          )}
        </Stack>

        {/*
          Sharing follows you rather than this phone: it is stored on your
          household membership, so it holds wherever you sign in.
        */}
        <SectionHeader title="Routines" />
        <Stack gap={space.sm}>
          {row(
            'Share my routine',
            sharedByMe
              ? 'Your housemate can see your routine and what you have ticked off. They cannot change it.'
              : myRoutineCount === 0
                ? 'Your routine is private until you turn this on.'
                : `Turning this on shows all ${myRoutineCount} items in your routine, not just new ones.`,
            <Switch
              value={sharedByMe}
              onValueChange={(shared) => setShareRoutine.mutate({ shared })}
              disabled={setShareRoutine.isPending}
              accessibilityLabel="Share my routine with the household"
            />,
          )}

          {setShareRoutine.isError ? (
            <Txt variant="small" tone="danger" style={{ paddingHorizontal: space.md }}>
              That did not save. Check your connection and try again.
            </Txt>
          ) : null}
        </Stack>

        <SectionHeader title="Account" />
        <Stack gap={space.sm}>
          {confirmingDelete ? (
            <>
              <Txt variant="small" tone="danger">
                This deletes your account and signs you out. Chores you ticked off stay in the
                household&apos;s history under your name. If nobody is left in the household, it is
                deleted too. This cannot be undone.
              </Txt>
              <Button
                label="Yes, delete my account"
                variant="danger"
                onPress={() => deleteAccount.mutate()}
                loading={deleteAccount.isPending}
              />
              <Button
                label="Keep my account"
                variant="ghost"
                onPress={() => setConfirmingDelete(false)}
              />
            </>
          ) : (
            <Button
              label="Delete my account"
              variant="ghost"
              onPress={() => setConfirmingDelete(true)}
            />
          )}
          {deleteAccount.error ? (
            <Txt variant="small" tone="danger">
              {(deleteAccount.error as Error).message}
            </Txt>
          ) : null}
        </Stack>

        {/* Read from the manifest, so bumping app.json is the only step. */}
        <Txt
          variant="small"
          tone="faint"
          selectable
          style={{ paddingTop: space.xl, textAlign: 'center' }}
        >
          {`Chorus ${appVersion} (${buildNumber})`}
        </Txt>
      </ScrollView>
    </SafeAreaView>
  );
}
