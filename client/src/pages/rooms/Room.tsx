import { SwayLogo } from '@/components/sway-logo';
import React, { useState } from 'react';
import { CalendarClock, Disc3, PauseCircle, Plus, Users } from 'lucide-react';
import { useDemoSession } from '@/components/demo/demo-context';
import { AnimatedThemeToggler } from '@/registry/magicui/animated-theme-toggler';
import { useParams } from 'react-router-dom';
import { ShareDialog } from '../../components/dialogs/share-dialog';
import RequestDialog from '../../components/dialogs/request-dialog';
import { Badge } from '@/components/ui/badge';
import { useRoomDetailsQuery } from '@/api/rooms';
import { useRoomRealtime } from '@/hooks/use-room-realtime';
import { formatScheduledAt } from '@/lib/room-guardrails';
import RoomEnded from './RoomEnded';
import Footer from '../../components/footer';
import RequestList from '../../components/rooms/request-list';
import NowPlaying from '../../components/rooms/now-playing';

const Room: React.FC = () => {
  const demo = useDemoSession();
  const { roomCode: rawRoomCode } = useParams();
  const roomCode = rawRoomCode ? rawRoomCode.toUpperCase() : '';
  const [roomEnded, setRoomEnded] = useState(false);
  const roomQuery = useRoomDetailsQuery(roomCode);
  const roomData = roomQuery.data?.roomDetails;
  const roomId = roomData?._id ?? '';

  useRoomRealtime(roomId, roomCode, { role: 'guest', onRoomEnded: () => setRoomEnded(true) });

  if (roomEnded || roomData?.active === false) return <RoomEnded roomCode={roomCode} roomName={roomData?.roomName} djUsername={roomData?.djUsername} />;
  if (roomQuery.isLoading) return <p className="p-8 text-center text-sm text-muted-foreground">Loading room…</p>;
  if (roomQuery.isError || !roomData) return <p className="p-8 text-center text-sm text-destructive">Room could not be loaded.</p>;

  const liveGuests = roomData.liveGuests ?? 0;
  const isPreEvent = roomData.preEventMode === true;
  const isPaused = roomData.acceptingRequests === false;
  const isCrateOnly = roomData.crateOnlyMode === true;
  const scheduledLabel = isPreEvent ? formatScheduledAt(roomData.scheduledAt) : null;

  return (
    <div className="min-h-dvh bg-gradient-to-b from-primary/[0.055] via-background to-background dark:bg-background dark:bg-none">
      <div className="mx-auto w-full max-w-3xl px-4 pb-28 sm:px-6 sm:pb-12">
        <header className="flex h-16 items-center justify-between sm:h-20">
          <a href={demo ? '/demo' : '/'} className="flex items-center gap-2" aria-label="Sway home">
            <SwayLogo className="h-6" />
          </a>
          <div className="flex items-center gap-2">
            <AnimatedThemeToggler className="size-11 rounded-full" />
            <ShareDialog roomCode={roomData.roomCode} roomData={roomData} triggerClassName="h-11 min-w-11 rounded-full bg-background/80 px-3 shadow-sm backdrop-blur" />
          </div>
        </header>

        <main>
          <section className="pb-6 pt-5 text-center sm:pb-9 sm:pt-8">
            <div className="mx-auto mb-4 inline-flex items-center gap-2 rounded-full border bg-background/70 px-3 py-1.5 shadow-xs backdrop-blur">
              <span
                className={
                  isPreEvent
                    ? 'size-2 rounded-full bg-sky-500 shadow-[0_0_0_3px] shadow-sky-500/15'
                    : 'size-2 rounded-full bg-emerald-500 shadow-[0_0_0_3px] shadow-emerald-500/15'
                }
              />
              <span className="text-xs font-medium text-muted-foreground">
                {demo ? 'Demo Room' : isPreEvent ? 'Pre-Event Requests Open' : 'Live Room'}
              </span>
              {scheduledLabel && (
                <>
                  <span aria-hidden="true" className="text-xs text-muted-foreground/50">·</span>
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-foreground/85">
                    <CalendarClock className="size-3 text-muted-foreground" aria-hidden="true" />
                    {scheduledLabel}
                  </span>
                </>
              )}
              {liveGuests > 0 ? (
                <>
                  <span aria-hidden="true" className="text-xs text-muted-foreground/50">·</span>
                  <span
                    className="inline-flex items-center gap-1 text-xs font-medium tabular-nums text-foreground/85"
                    aria-label={`${liveGuests} ${liveGuests === 1 ? 'person' : 'people'} in this room`}
                  >
                    <Users className="size-3 text-muted-foreground" />
                    {liveGuests.toLocaleString()} here
                  </span>
                </>
              ) : null}
            </div>
            <h1 className="text-balance text-3xl font-bold tracking-tighter sm:text-5xl">{roomData.roomName}</h1>
            {roomData.roomDescription && <p className="mx-auto mt-2 max-w-xl text-pretty text-sm leading-6 text-muted-foreground sm:mt-3 sm:text-base">{roomData.roomDescription}</p>}
            {(roomData.allowExplicit === false || isCrateOnly) && (
              <div className="mx-auto mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
                {roomData.allowExplicit === false && (
                  <span>Explicit songs are turned off in this room.</span>
                )}
                {isCrateOnly && (
                  <span className="inline-flex items-center gap-1.5">
                    <Badge variant="secondary" className="gap-1 font-medium">
                      <Disc3 className="size-3" aria-hidden="true" />
                      Crate-Only
                    </Badge>
                    <span>Songs must be in the DJ&apos;s library</span>
                  </span>
                )}
              </div>
            )}
          </section>

          <div className="space-y-5 sm:space-y-7">
            {isPaused && (
              <div
                role="status"
                className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200"
              >
                <PauseCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                <div className="min-w-0">
                  <span className="font-medium">Requests are paused by the DJ.</span>{' '}
                  <span className="text-amber-800/80 dark:text-amber-200/80">
                    You can still vote on songs in the queue.
                  </span>
                </div>
              </div>
            )}

            <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_30px_-16px_rgba(0,0,0,0.35)] backdrop-blur-lg sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:shadow-none sm:backdrop-blur-none">
              <div className="mx-auto flex max-w-3xl items-center gap-3 rounded-2xl sm:border sm:bg-card sm:p-4 sm:shadow-sm">
                <div className="hidden min-w-0 flex-1 sm:block">
                  <h2 className="font-semibold leading-tight tracking-tight">
                    {isPaused ? 'Requests are paused' : 'Have a song in mind?'}
                  </h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {isPaused
                      ? 'Voting stays open while the DJ catches up.'
                      : 'Add it to the queue and let the room vote.'}
                  </p>
                </div>
                <RequestDialog
                  pulsating={!isPaused}
                  disabled={isPaused}
                  roomId={roomData._id}
                  triggerText={isPaused ? 'Requests paused' : 'Request a song'}
                  allowExplicit={roomData.allowExplicit}
                  doNotPlay={roomData.doNotPlay}
                  crateOnlyMode={isCrateOnly}
                  classes="h-12 w-full rounded-xl bg-[#1e90ff] text-white text-sm font-semibold shadow-sm sm:h-10 sm:w-auto sm:rounded-full sm:px-5"
                  triggerIcon={<Plus className="size-4" aria-hidden="true" />}
                />
              </div>
            </div>

            <NowPlaying roomId={roomId} />
            <section aria-labelledby="request-queue-heading">
              <div className="mb-3 space-y-1 px-1">
                <h2 id="request-queue-heading" className="text-xl font-semibold tracking-tight sm:text-2xl">Request queue</h2>
                <p className="text-xs text-muted-foreground">Vote for your favorite!</p>
              </div>
              <RequestList roomId={roomData._id} />
            </section>
          </div>
        </main>
      </div>
      <Footer />
    </div>
  );
};

export default Room;
