import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '../../ui/textarea';
import { toast } from '@/lib/toast';
import { useState } from 'react';
import { useCreateRoomMutation } from '@/api/rooms';
import { useAccountUsageQuery } from '@/api/usage';
import { Link, useNavigate } from 'react-router-dom';
import { getApiErrorMessage } from '@/api/client';
import { Progress } from '@/components/ui/progress';
import { getQuotaIndicatorClass } from '@/lib/usage-calculator';

export function CreateRoomForm({
  className,
  ...props
}: React.ComponentProps<'div'>) {
  const [roomName, setRoomName] = useState('');
  const [roomDescription, setRoomDescription] = useState('');
  const [allowExplicit, setAllowExplicit] = useState(true);

  const createRoom = useCreateRoomMutation();
  const usageQuery = useAccountUsageQuery('30d');
  const roomQuota = usageQuery.data?.usage.quotas.rooms;
  const planName = usageQuery.data?.usage.plan.name ?? 'Free';
  const roomLimitReached = Boolean(roomQuota && !roomQuota.unlimited && roomQuota.status === 'exceeded');
  const navigate = useNavigate();

  const handleCreateRoom = async (e: React.FormEvent) => {
    e.preventDefault();

    createRoom.mutate(
      { roomName, roomDescription, allowExplicit },
      {
        onSuccess: (data) => {
          toast.success("Success!", {
            flaggedTitle: "Room created",
            description: `The ${data.newRoom.roomName} room has been created and is now active.`,
          })
          navigate(`/room/admin/${data.newRoom.roomCode}`);
        },
        onError: (error) => {
          toast.error("Couldn't create room", {
            description: getApiErrorMessage(error, 'Failed to create room, please try again.'),
          });
        },
      }
    );
  };

  return (
    <div className={cn('flex flex-col gap-6', className)} {...props}>
      <Card>
        <CardHeader className="text-center">
          <CardTitle className="text-xl">
            Let's Get This Party Started.
          </CardTitle>
          <CardDescription>
            Give your room a name, description, and we'll handle the rest.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateRoom}>
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="roomName">Room Name</FieldLabel>
                <Input
                  id="roomName"
                  type="text"
                  placeholder="John's 30th Birthday!"
                  required
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="roomDescription">
                  Room Description
                </FieldLabel>
                <Textarea
                  id="roomDescription"
                  placeholder="Come join us in celebrating John turning big 30!"
                  required
                  aria-required
                  rows={4}
                  value={roomDescription}
                  onChange={(e) => setRoomDescription(e.target.value)}
                />
              </Field>
              <Field orientation="horizontal">
                <FieldContent>
                  <FieldLabel htmlFor="allowExplicit">
                    Allow explicit songs
                  </FieldLabel>
                  <FieldDescription>
                    When off, guests can't request songs Spotify marks
                    explicit. You can change this later.
                  </FieldDescription>
                </FieldContent>
                <Switch
                  id="allowExplicit"
                  checked={allowExplicit}
                  onCheckedChange={setAllowExplicit}
                />
              </Field>
              {roomQuota ? (
                <div className="space-y-2 rounded-lg border bg-muted/25 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">
                      {planName} plan room allowance
                    </span>
                    <span className="text-muted-foreground tabular-nums">
                      {roomQuota.unlimited
                        ? `${roomQuota.used} created · Unlimited`
                        : `${roomQuota.used} / ${roomQuota.limit} used this cycle`}
                    </span>
                  </div>
                  {!roomQuota.unlimited ? (
                    <Progress
                      value={roomQuota.percentUsed}
                      className="h-1.5"
                      indicatorClassName={getQuotaIndicatorClass(roomQuota.status)}
                    />
                  ) : null}
                  {roomLimitReached ? (
                    <p className="text-xs text-destructive">
                      You&apos;ve reached your {planName} plan room limit for this cycle.{' '}
                      <Link to="/usage" className="underline underline-offset-2">
                        View usage &amp; limits
                      </Link>
                    </p>
                  ) : (
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        {roomQuota.unlimited
                          ? 'Create as many rooms as you need.'
                          : `${roomQuota.remaining} room${roomQuota.remaining === 1 ? '' : 's'} remaining this cycle`}
                      </span>
                      <Link to="/usage" className="underline underline-offset-2 hover:text-foreground">
                        Usage
                      </Link>
                    </div>
                  )}
                </div>
              ) : null}
              <Field>
                <Button type="submit" disabled={createRoom.isPending || roomLimitReached}>
                  {createRoom.isPending
                    ? 'Creating...'
                    : roomLimitReached
                      ? 'Room limit reached'
                      : 'Create'}
                </Button>
                <FieldDescription className="text-center">
                  The room name and description will be visible to everyone who
                  joins your room.
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
      <FieldDescription className="px-6 text-center">
        By clicking create, you agree to our{' '}
        <a href="https://www.sway.onl/terms" target="_blank">
          Terms and Conditions
        </a>{' '}
        and{' '}
        <a href="https://www.sway.onl/privacy-policy" target="_blank">
          Privacy Policy
        </a>
        .
      </FieldDescription>
      <FieldDescription className="text-center">
        <Link to="/dashboard">Back to Dashboard</Link>
      </FieldDescription>
    </div>
  );
}