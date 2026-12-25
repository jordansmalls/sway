import { SwayLogo } from '@/components/sway-logo';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { useRoomDetailsQuery } from '@/api/rooms';
import { useCurrentUserQuery } from '@/api/users';
import { useDemoSession } from '@/components/demo/demo-context';
import { Button } from '@/components/ui/button';
import { roomExperiencePath } from '@/lib/demo-session';

interface RoomEndedProps {
  roomCode?: string;
  roomName?: string;
  djUsername?: string | null;
  isDj?: boolean;
}

type RoomEndedLocationState = {
  roomName?: string;
  isDj?: boolean;
  djUsername?: string | null;
};

const RoomEnded: React.FC<RoomEndedProps> = ({
  roomCode,
  roomName,
  djUsername,
  isDj,
}) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { roomCode: routeRoomCode } = useParams<{ roomCode: string }>();
  const demo = useDemoSession();
  const locationState = location.state as RoomEndedLocationState | null;
  const resolvedRoomCode = (roomCode ?? routeRoomCode ?? '').toUpperCase();
  const roomQuery = useRoomDetailsQuery(resolvedRoomCode);
  const userQuery = useCurrentUserQuery();
  const room = roomQuery.data?.roomDetails;
  const user = userQuery.data?.user;
  const roomCreatorId =
    typeof room?.roomCreator === 'string'
      ? room.roomCreator
      : room?.roomCreator?._id;
  // In demo mode, /users/me returns the synthetic demo DJ for both guest and DJ tokens,
  // so only trust explicit DJ state/prop in demo mode.
  const viewerIsDj = demo
    ? Boolean(isDj || locationState?.isDj)
    : Boolean(
        isDj ||
          locationState?.isDj ||
          (user?._id && roomCreatorId && user._id === roomCreatorId)
      );
  const resolvedRoomName =
    roomName ?? locationState?.roomName ?? room?.roomName ?? '';
  const resolvedDjUsername =
    djUsername ??
    locationState?.djUsername ??
    room?.djUsername ??
    demo?.user?.username ??
    null;

  const openRecap = () => {
    if (!resolvedRoomCode) return;
    navigate(roomExperiencePath(`/room/${resolvedRoomCode}/recap`), {
      state: { isDj: viewerIsDj },
    });
  };

  const openTracklist = () => {
    if (!resolvedRoomCode) return;
    navigate(roomExperiencePath(`/${resolvedRoomCode}/tracklist`));
  };

  const leaveRoom = () => {
    if (viewerIsDj) {
      navigate(demo ? '/demo' : '/dashboard');
      return;
    }
    navigate(demo ? '/demo' : '/join-room');
  };

  return (
    <main className={`${demo ? 'min-h-full' : 'min-h-svh'} bg-white text-zinc-950 dark:bg-background dark:text-foreground`}>
      <section className={`flex ${demo ? 'min-h-full' : 'min-h-svh'} flex-col px-6 py-7 sm:px-10 lg:px-14 xl:px-20`}>
        <div className="flex flex-1 items-center justify-center py-12">
          <div className="w-full max-w-md">
            <div className="mb-9 flex flex-col items-center text-center">
              <a
                href="https://www.sway.onl"
                className="mb-7 flex w-fit items-center gap-2.5 text-xl font-bold tracking-[-0.04em]"
              >
                <SwayLogo className="h-8" />
              </a>
              <h1 className="max-w-sm text-balance text-3xl font-black leading-[1.04] tracking-[-0.035em] sm:text-4xl">
                {resolvedRoomName ? (
                  <>
                    <span className="block">{resolvedRoomName}</span>
                    <span className="mt-1 block font-medium tracking-[-0.03em] text-zinc-500 dark:text-muted-foreground">
                      is over for tonight.
                    </span>
                  </>
                ) : (
                  'The room is over.'
                )}
              </h1>
              <p className="mt-3 max-w-sm text-sm font-normal leading-6 text-zinc-500 dark:text-muted-foreground">
                Thanks for stopping by.
                {resolvedDjUsername ? (
                  <>
                    {' '}
                    Hosted by{' '}
                    <span className="font-medium tracking-[-0.025em] text-zinc-950 dark:text-foreground">
                      @{resolvedDjUsername}
                    </span>
                    .
                  </>
                ) : null}
              </p>
            </div>

            <div className="grid gap-3">
              <Button
                onClick={openRecap}
                disabled={!resolvedRoomCode}
                className="h-12 w-full rounded-xl bg-black text-base font-semibold text-white shadow-none transition-colors duration-300 ease-out hover:bg-zinc-800 dark:bg-primary dark:text-primary-foreground dark:hover:bg-primary/90"
              >
                View Recap
              </Button>
              <Button
                variant="outline"
                onClick={openTracklist}
                disabled={!resolvedRoomCode}
                className="h-12 w-full rounded-xl border-zinc-200 bg-white text-base font-semibold shadow-none transition-colors duration-300 ease-out hover:bg-zinc-100 dark:border-input dark:bg-background dark:hover:bg-accent"
              >
                View tracklist
              </Button>
              {viewerIsDj ? (
                <Button
                  variant="ghost"
                  onClick={leaveRoom}
                  className="h-12 w-full rounded-xl text-base font-semibold shadow-none transition-colors duration-300 ease-out hover:bg-zinc-100 dark:hover:bg-accent"
                >
                  Back to Dashboard
                </Button>
              ) : (
                <Button
                  variant="ghost"
                  onClick={leaveRoom}
                  className="h-12 w-full rounded-xl text-base font-semibold shadow-none transition-colors duration-300 ease-out hover:bg-zinc-100 dark:hover:bg-accent"
                >
                  Join another room
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
};

export default RoomEnded;
