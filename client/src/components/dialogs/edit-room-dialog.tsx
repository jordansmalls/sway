import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { SpinnerButton } from '../buttons/spinner-button';
import { SquarePen } from 'lucide-react';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useState, useEffect, type FormEvent } from 'react';
import { toast } from '@/lib/toast';
import { useUpdateRoomMutation } from '@/api/rooms';
import type { Room } from '@/api/types';
import { useCurrentUser } from '@/api/users';
import { useDemoSession } from '@/components/demo/demo-context';

interface EditRoomDialogProps {
  variant?: React.ComponentProps<typeof Button>['variant'];
  roomData: Room;
  triggerClassName?: string;
  trigger?: React.ReactNode;
}

export function EditRoomDialog({
  variant,
  roomData,
  triggerClassName,
  trigger,
}: EditRoomDialogProps) {
  const [open, setOpen] = useState(false);
  const [roomName, setRoomName] = useState(roomData.roomName);
  const [roomDescription, setRoomDescription] = useState(
    roomData.roomDescription
  );
  const [allowExplicit, setAllowExplicit] = useState(
    roomData.allowExplicit ?? true
  );
  const realUser = useCurrentUser();
  const demo = useDemoSession();
  const user = demo?.user ?? realUser;
  const updateRoomMutation = useUpdateRoomMutation();
  const roomCreatorId =
    typeof roomData.roomCreator === 'string'
      ? roomData.roomCreator
      : roomData.roomCreator?._id;
  const isOwner = Boolean(user?._id && roomCreatorId === user._id);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      setRoomName(roomData.roomName);
      setRoomDescription(roomData.roomDescription);
      setAllowExplicit(roomData.allowExplicit ?? true);
    }

    setOpen(nextOpen);
  };

  // Check auth (ownership)
  useEffect(() => {
    if (open && user && !isOwner) {
      toast.error('Oops! Edit access denied.', {
        flaggedTitle: 'Edit access denied',
        description: "You're not authorized to make changes to this room.",
      });
    }
  }, [isOwner, open, user]);

  // Update handler
  const updateRoomHandler = async (e: FormEvent) => {
    e.preventDefault();

    if (!isOwner) {
      toast.error('Oops! Edit access denied.', {
        flaggedTitle: 'Edit access denied',
        description: "You're not authorized to make changes to this room.",
      });
      return;
    }

    try {
      await updateRoomMutation.mutateAsync({
        roomId: roomData._id,
        roomName,
        roomDescription,
        allowExplicit,
      });

      toast.success('Room updated successfully!', {
        flaggedTitle: 'Room updated',
        description: 'Your changes have been saved.',
      });

      // close dialog
      setOpen(false);
    } catch (err) {
      console.error(err)
      toast.error("Oops! Something went wrong.", {
        flaggedTitle: "Couldn't update room",
        description: "We're having trouble updating the room, please try again.",
      })
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger ?? <Button
          variant={variant}
          size="sm"
          className={cn('shrink-0 text-xs transition ease-in', triggerClassName)}
        >
          <SquarePen />
          <span className="hidden sm:inline">Edit Room</span>
          <span className="sr-only sm:hidden">Edit Room</span>
        </Button>}
      </DialogTrigger>

      <DialogContent className="sm:max-w-[425px]">
        <form onSubmit={updateRoomHandler}>
          <DialogHeader>
            <DialogTitle>Edit Room</DialogTitle>
            <DialogDescription>
              Update your room's name, description, or whether explicit songs
              are allowed. Click save when you’re done.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="roomName">Room Name</Label>
              <Input
                id="roomName"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                required
              />
            </div>

            <div className="grid gap-2">
              <Label htmlFor="roomDescription">Room Description</Label>
              <Input
                id="roomDescription"
                value={roomDescription}
                onChange={(e) => setRoomDescription(e.target.value)}
              />
            </div>

            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="allowExplicit">Allow explicit songs</Label>
                <Switch
                  id="allowExplicit"
                  checked={allowExplicit}
                  onCheckedChange={setAllowExplicit}
                />
              </div>
              {!allowExplicit && (roomData.allowExplicit ?? true) && (
                <p className="text-xs text-muted-foreground">
                  Explicit songs already in the queue stay until you remove
                  them.
                </p>
              )}
            </div>
          </div>

          <DialogFooter>
            <DialogClose asChild>
              <Button variant="outline" type="button">
                Cancel
              </Button>
            </DialogClose>

            <SpinnerButton
              isLoading={updateRoomMutation.isPending}
              loadingText="Updating"
              type="submit"
            >
              Update
            </SpinnerButton>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
