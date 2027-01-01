import { useRef, useState } from 'react';
import { useGoLiveRoomMutation, useRoomDetailsQuery, useUpdateRoomMutation } from '../../api';
import { getApiErrorMessage } from '@/api/client';
import { consumeLocalRequestSubmission } from '@/api/requests';
import { useCurrentUserQuery } from '../../api/users';
import { useParams, Navigate, useNavigate } from 'react-router-dom';
import { ShareDialog } from '../../components/dialogs/share-dialog';
import { EditRoomDialog } from '../../components/dialogs/edit-room-dialog';
import EndRoomDialog from '../../components/dialogs/end-room-dialog';
import { ModeratorsDialog } from '../../components/dialogs/moderators-dialog';
import RequestDialogAdmin from '../../components/dialogs/request-dialog-admin';
import RequestListAdmin from '../../components/rooms/request-list-admin';
import { BoothTeamBar } from '../../components/rooms/booth-team-bar';
import { ModeratorChat } from '../../components/rooms/moderator-chat';
import { useRoomRealtime } from '@/hooks/use-room-realtime';
import { useRoomModeratorRealtime } from '@/hooks/use-moderator-realtime';
import { useBrowserNotifications } from '@/hooks/use-browser-notifications';
import { useRoomRequestNotifications } from '@/hooks/use-room-request-notifications';
import { toast } from '@/lib/toast';
import { Button } from '../../components/ui/button';
import { Bell, BellOff, BellRing, Folder, MonitorUp, Pause, Play, Radio, ShieldCheck, SquareArrowOutUpRight } from 'lucide-react';
import { countDoNotPlayItems } from '@/lib/room-guardrails';



import { SidebarTrigger } from '../../components/ui/sidebar';
import NotFound from '../def/NotFound';
import RoomStatusBadge from '../../components/rooms/room-status-badge';
import { RoomPresenceBadge } from '../../components/rooms/room-presence-badge';
import { Badge } from '../../components/ui/badge';
import { AppLoading } from '@/components/app-loading';
import { RecommendedTracks } from '@/components/rooms/recommended-tracks';
import { useDemoSession } from '@/components/demo/demo-context';
import { roomExperiencePath } from '@/lib/demo-session';
import { hasModeratorsFeature } from '@/lib/feature-flags';


const RoomAdmin = () => {
  const demo = useDemoSession();
  const { roomCode: rawRoomCode } = useParams<{ roomCode: string }>();
  const roomCode = rawRoomCode?.toUpperCase() ?? '';
  const navigate = useNavigate();

  const {
    data: roomData,
    isLoading: roomLoading,
    isError: roomError,
  } = useRoomDetailsQuery(roomCode);
  const {
    data: userData,
    isLoading: userLoading,
    isError: userError,
  } = useCurrentUserQuery();

  const room = roomData?.roomDetails;
  const user = userData?.user;
  const redirectedToEndedRef = useRef(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const goLiveMutation = useGoLiveRoomMutation();
  const updateRoomMutation = useUpdateRoomMutation();
  const browserNotifications = useBrowserNotifications();

  const modsEnabled = !demo && hasModeratorsFeature(user);
  const roomCreatorId =
    typeof room?.roomCreator === 'string'
      ? room.roomCreator
      : room?.roomCreator?._id;
  const isOwner = Boolean(
    user && room && (roomCreatorId === user._id || (modsEnabled && room.viewerRole === 'owner'))
  );
  const isModerator = Boolean(modsEnabled && !isOwner && room?.viewerRole === 'moderator');
  const hasBoothAccess = isOwner || isModerator;

  const handleChatOpenChange = (nextOpen: boolean) => {
    setChatOpen(nextOpen);
    if (nextOpen) {
      setUnreadChatCount(0);
    }
  };

  const navigateToEnded = () => {
    if (redirectedToEndedRef.current) return;
    redirectedToEndedRef.current = true;
    navigate(roomExperiencePath(`/room/${roomCode}/ended`), {
      state: {
        isDj: true,
        roomName: room?.roomName,
        djUsername: room?.djUsername ?? user?.username ?? null,
      },
    });
  };

  const { notifyIncomingRequest } = useRoomRequestNotifications({
    roomId: room?._id ?? '',
    roomName: room?.roomName,
    active: Boolean(room?.active && hasBoothAccess && !demo),
    browserNotificationsEnabled: browserNotifications.enabled,
  });

  // The whole admin page shares one live subscription (the request list included).
  useRoomRealtime(room?._id ?? '', roomCode, {
    role: 'dj',
    onRequestCreated: (request) => {
      if (consumeLocalRequestSubmission(room?._id ?? '', request)) return;
      toast.success('New Song Request!', {
        description: `${request.track.title} by ${request.track.artist} was just requested.`,
      });
      notifyIncomingRequest(request);
    },
    onRoomEnded: () => {
      toast.info("Party's Over.", {
        description: 'This room has ended. Check out the room recap or tracklist.',
      });
      navigateToEnded();
    },
  });

  const { boothMembers, setMyStatus } = useRoomModeratorRealtime(room?._id ?? '', {
    enabled: Boolean(modsEnabled && hasBoothAccess && room?._id),
    onChatMessage: (message) => {
      if (!chatOpen && message.senderId !== user?._id) {
        setUnreadChatCount((count) => count + 1);
      }
    },
    onRevoked: () => {
      if (isModerator) {
        toast.info('Moderator Access Ended.', {
          description: 'The host removed your moderator access for this room.',
        });
        navigate('/dashboard', { replace: true });
      }
    },
  });

  const guestClick = () => {
    navigate(roomExperiencePath(`/room/${roomCode}`))
  }

  const displayClick = () => {
    if (demo) {
      navigate(roomExperiencePath(`/room/${roomCode}/display`));
      return;
    }
    window.open(`/room/${roomCode}/display`, '_blank', 'noopener,noreferrer');
  }

  const handleGoLive = () => {
    if (!room || goLiveMutation.isPending) return;
    goLiveMutation.mutate(room._id, {
      onSuccess: () => {
        toast.success("You're live!", {
          description: 'Pre-event mode ended. Guests can now see the live room.',
        });
      },
      onError: (error) => {
        toast.error("Couldn't go live", {
          description: getApiErrorMessage(error, 'Please try again in a moment.'),
        });
      },
    });
  };

  const handleToggleAcceptingRequests = () => {
    if (!room || updateRoomMutation.isPending) return;
    const nextAccepting = room.acceptingRequests === false;
    updateRoomMutation.mutate(
      {
        roomId: room._id,
        acceptingRequests: nextAccepting,
      },
      {
        onSuccess: () => {
          toast.success(nextAccepting ? 'Requests resumed' : 'Requests paused', {
            description: nextAccepting
              ? 'Guests can submit new song requests again.'
              : 'New requests are paused while queue voting remains open.',
          });
        },
        onError: (error) => {
          toast.error("Couldn't update request intake", {
            description: getApiErrorMessage(error, 'Please try again in a moment.'),
          });
        },
      }
    );
  };

  const handleToggleBrowserNotifications = async () => {
    const result = await browserNotifications.toggle();
    if (result === 'enabled') {
      toast.success('Browser Alerts Enabled.', {
        description: "You'll be notified of new requests when you're in another tab or app.",
      });
    } else if (result === 'disabled') {
      toast.info('Browser Alerts Muted.', {
        description: 'Desktop alerts are paused. The browser tab badge will still show unread requests.',
      });
    } else if (result === 'denied') {
      toast.error('Browser Alerts Blocked.', {
        description: 'Allow notifications for Sway in your browser settings to turn alerts on.',
      });
    } else if (result === 'unsupported') {
      toast.info('Browser Alerts Unavailable.', {
        description: 'This browser does not support desktop notifications.',
      });
    }
  };

  if (roomLoading || userLoading)
    return <AppLoading label="Opening your room" className="min-h-[70vh]" />;
  if (roomError || userError)
  return (
    <NotFound />
  )
  if (!room || !user)
    return <AppLoading label="Opening your room" className="min-h-[70vh]" />;

  if (!hasBoothAccess) {
    return <Navigate to="/not-room-owner" replace />;
  }

  const isPreEvent = room.preEventMode === true;
  const isPaused = room.acceptingRequests === false;
  const isCrateOnly = room.crateOnlyMode === true;
  const doNotPlayCount = countDoNotPlayItems(room.doNotPlay);

  return (
    <>
        <header className="sticky top-0 z-10 flex h-[60px] shrink-0 items-center bg-card">
          <div className="flex min-w-0 items-center gap-3 px-4 sm:px-6">
            <SidebarTrigger className="-ml-2 shrink-0" />
            <div className="flex min-w-0 items-center gap-2">
              <Folder className={`size-4 shrink-0 text-muted-foreground ${room.active ? "dark:text-icon-gold" : "dark:text-icon-gray"}`} />
              <span className="truncate text-sm font-semibold">{room.roomName}</span>
              <RoomStatusBadge active={room.active} />
              <RoomPresenceBadge
                active={room.active}
                liveGuests={room.liveGuests}
                uniqueGuests={room.uniqueGuests}
                peakConcurrentGuests={room.peakConcurrentGuests}
                className="shrink-0"
              />
              {isPreEvent && (
                <Badge variant="secondary" className="shrink-0">Pre-Event</Badge>
              )}
              {isPaused && (
                <Badge
                  variant="outline"
                  className="shrink-0 border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                >
                  Paused
                </Badge>
              )}
              {isCrateOnly && (
                <Badge variant="secondary" className="hidden shrink-0 sm:inline-flex">
                  Crate-Only
                </Badge>
              )}
              {doNotPlayCount > 0 && (
                <Badge variant="secondary" className="hidden shrink-0 sm:inline-flex tabular-nums">
                  DNP: {doNotPlayCount}
                </Badge>
              )}
              {room.allowExplicit === false && (
                <Badge variant="secondary" className="hidden shrink-0 md:inline-flex">Clean only</Badge>
              )}
              {isModerator && (
                <Badge variant="secondary" className="hidden shrink-0 gap-1 sm:inline-flex">
                  <ShieldCheck className="size-3" />
                  Moderator{room.djUsername ? ` · @${room.djUsername}` : ''}
                </Badge>
              )}
            </div>
          </div>
        </header>

        <section className="mx-auto flex w-full min-w-0 max-w-7xl flex-1 flex-col gap-4 overflow-y-auto px-4 py-2 sm:px-6">
          <div className="flex w-full flex-wrap items-center gap-2">
            {isOwner && !demo && room.active && isPreEvent && (
              <Button
                variant="default"
                size="sm"
                onClick={handleGoLive}
                disabled={goLiveMutation.isPending}
                className="shrink-0 text-xs"
              >
                <Radio />
                <span>{goLiveMutation.isPending ? 'Going Live…' : 'Go Live'}</span>
              </Button>
            )}
            {isOwner && !demo && room.active && (
              <Button
                variant="outline"
                size="sm"
                onClick={handleToggleAcceptingRequests}
                disabled={updateRoomMutation.isPending}
                className="shrink-0 text-xs"
              >
                {isPaused ? <Play /> : <Pause />}
                <span>{isPaused ? 'Resume Requests' : 'Pause Requests'}</span>
              </Button>
            )}
            {isOwner && <EditRoomDialog variant="outline" roomData={room} />}
            <Button
              variant="outline"
              size="sm"
              onClick={guestClick}
              className="shrink-0 text-xs"
            >
              <SquareArrowOutUpRight />
              <span className="hidden sm:inline">View Room</span>
              <span className="sr-only sm:hidden">View Room</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={displayClick}
              className="shrink-0 text-xs"
            >
              <MonitorUp />
              <span className="hidden sm:inline">Display</span>
              <span className="sr-only sm:hidden">Display room</span>
            </Button>
            {!demo && room.active && browserNotifications.supported && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleToggleBrowserNotifications()}
                aria-pressed={browserNotifications.enabled}
                className="shrink-0 text-xs"
              >
                {browserNotifications.enabled ? (
                  <BellRing />
                ) : browserNotifications.permission === 'denied' ? (
                  <BellOff />
                ) : (
                  <Bell />
                )}
                <span className="hidden sm:inline">
                  {browserNotifications.enabled
                    ? 'Alerts On'
                    : browserNotifications.permission === 'denied'
                      ? 'Alerts Blocked'
                      : 'Enable Alerts'}
                </span>
                <span className="sr-only sm:hidden">
                  {browserNotifications.enabled
                    ? 'Disable browser alerts'
                    : 'Enable browser alerts'}
                </span>
              </Button>
            )}
            <ShareDialog roomCode={rawRoomCode || ''} roomData={room} />
            {modsEnabled && (
              <>
                <ModeratorsDialog
                  roomId={room._id}
                  roomName={room.roomName}
                  roomActive={room.active}
                  isOwner={isOwner}
                  currentUserId={user._id}
                />
                <ModeratorChat
                  roomId={room._id}
                  roomName={room.roomName}
                  roomActive={room.active}
                  currentUserId={user._id}
                  open={chatOpen}
                  onOpenChange={handleChatOpenChange}
                  unreadCount={unreadChatCount}
                />
              </>
            )}
            {isOwner && (
              <EndRoomDialog
                variant="destructive"
                roomId={roomData.roomDetails._id}
                loadingText="Please wait"
                onRoomEnded={navigateToEnded}
                description={demo ? 'This ends your demo room and takes you to the room recap. You can reset the demo at any time while your session is active.' : undefined}
              />
            )}
            <RequestDialogAdmin
              roomId={room._id}
              triggerText="Add Song to Request List"
              requestedBy={user.username || (isModerator ? 'Moderator' : 'DJ')}
              allowExplicit={room.allowExplicit}
            />
          </div>
          {modsEnabled && room.active && (
            <BoothTeamBar
              members={boothMembers}
              currentUserId={user._id}
              currentRole={isOwner ? 'owner' : 'moderator'}
              onChangeStatus={setMyStatus}
            />
          )}
          {isOwner && (
            <RecommendedTracks
              key={room._id}
              userId={user._id}
              roomId={room._id}
              requestedBy={user.username || 'DJ'}
              active={room.active}
              allowExplicit={room.allowExplicit}
            />
          )}
          <RequestListAdmin />
        </section>
    </>
  );
};

export default RoomAdmin;
