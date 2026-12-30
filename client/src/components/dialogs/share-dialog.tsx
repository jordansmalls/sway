import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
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
import RoomQrCodeAdmin from './room-qr-code-admin';
import type { Room } from '@/api/types';
import { Check, Copy, Send } from 'lucide-react';
import { toast } from '@/lib/toast';
import { useDemoSession } from '@/components/demo/demo-context';


interface ShareDialogProps {
  roomCode: string;
  roomData: Room;
  triggerClassName?: string;
}

export function ShareDialog({
  roomCode,
  roomData,
  triggerClassName,
}: ShareDialogProps) {
  const demo = useDemoSession();
  const [copied, setCopied] = useState(false);
  const copiedTimeoutRef = useRef<number | null>(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://app.sway.onl';
  const shareLink = `${origin}/room/${roomCode}`;

  useEffect(() => {
    return () => {
      if (copiedTimeoutRef.current !== null) {
        window.clearTimeout(copiedTimeoutRef.current);
        copiedTimeoutRef.current = null;
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      if (copiedTimeoutRef.current !== null) {
        window.clearTimeout(copiedTimeoutRef.current);
      }
      setCopied(true);
      toast.success('Link copied to clipboard', {
        flaggedTitle: 'Copied to Clipboard.',
        description: 'Share the room link with guests so they can join and request tracks.',
        flaggedDescription: 'Share the link with guests so they can join and request tracks.',
        flagGatedDescription: true,
      });
      copiedTimeoutRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimeoutRef.current = null;
      }, 2000);
    } catch {
      toast.error('Unable to copy link. Copy it manually instead.', {
        flaggedTitle: "Oops. Couldn't copy link.",
        flaggedDescription: 'Your browser blocked clipboard access. Please copy the room link manually instead.',
        flagGatedDescription: true,
      });
    }
  };

  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          disabled={Boolean(demo)}
          title={demo ? 'Demo rooms are private to this session.' : undefined}
          className={cn('shrink-0 text-xs transition ease-in', triggerClassName)}
        >
          <Send />
          <span className="hidden sm:inline">Share</span>
          <span className="sr-only sm:hidden">Share</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share Link to Room</DialogTitle>
          <DialogDescription>
            Anyone who has this link will be able to join this room. You can
            also have them scan this QR live or download it to share easily.
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2">
          <div className="grid flex-1 gap-2">
            <Label htmlFor="link" className="sr-only">
              Link
            </Label>
            <Input id="link" value={shareLink} readOnly />
          </div>
          <Button type="button" size="sm" variant="outline" onClick={handleCopy}>
            {copied ? <Check /> : <Copy />}
            <span>{copied ? 'Copied' : 'Copy Link'}</span>
          </Button>
        </div>

        <div className="text-center">
          <h2 className='text-lg tracking-tight'>
            Room Code: <span className='font-bold'>{roomCode}</span>
          </h2>
        </div>
        <div>
          {roomData.roomQr ? (
            <RoomQrCodeAdmin
              size={250}
              qrDataUrl={roomData.roomQr}
              filename={`${roomData.roomName}-QR-Code`}
            />
          ) : null}
        </div>
        <DialogFooter className="sm:justify-center">
          <DialogClose asChild>
            <Button
              type="button"
              variant="outline"
              className="transition ease-in"
            >
              Close
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
