import { useState } from 'react';
import {
  ChevronsUpDown,
  Gauge,
  Sun,
  LogOut,
  Moon,
  Monitor,
  User,
  Settings,
} from 'lucide-react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuShortcut
} from '@/components/ui/dropdown-menu';

import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuPortal,
} from '@/components/ui/dropdown-menu';
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar';
import { useNavigate } from 'react-router-dom';
import { useLogoutMutation } from '@/api/auth';
import { toast } from '@/lib/toast';

import { useTheme } from '../theme/theme-provider';

type NavUserInfo = {
  username?: string;
  name?: string;
  email?: string;
  avatar?: string;
  plan?: 'free' | 'pro' | 'studio';
} | null;

export function NavUser({
  user,
  showEmail = true,
  showInitials = true,
  circularAvatar = false,
}: {
  user?: NavUserInfo;
  showEmail?: boolean;
  showInitials?: boolean;
  circularAvatar?: boolean;
}) {
  const { isMobile } = useSidebar();
  const { setTheme } = useTheme();
  const displayName = user?.username || user?.name || 'User';
  const displayEmail = user?.email || '';
  const displayPlan =
    user?.plan === 'studio'
      ? 'Studio'
      : user?.plan === 'pro'
        ? 'Pro'
        : 'Free';
  const initials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'U';

  const navigate = useNavigate();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const { mutateAsync: logout } = useLogoutMutation();

  const handleLogout = async () => {
    if (isLoggingOut) return;

    try {
      setIsLoggingOut(true);
      await logout();

      toast.success('See you next time!', {
        flaggedTitle: 'See You Next Time!',
        description: 'You have been successfully logged out.',
        flaggedDescription: 'You have been successfully logged out.',
      });
      navigate('/login', { replace: true });
    } catch (err) {
      console.error('There was an error attempting to log out:', err);
      toast.error('Oops! Something went wrong.', {
        flaggedTitle: "Oops. Couldn't sign out.",
        description: "We're having trouble logging you out, please try again.",
        flaggedDescription: "We're having trouble logging you out. Please try again.",
      });
      setIsLoggingOut(false);
    }
  };

  const handleSettings = () => {
    navigate('/settings');
  };

  const handleProfile = () => {
    navigate(`/${user?.username}`);
  };

  return (
    <SidebarMenu className="!text-tighter">
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <Avatar className={`size-7.5 ${circularAvatar ? 'rounded-full' : 'rounded-md'}`}>
                <AvatarFallback className={`${circularAvatar ? 'rounded-full' : 'rounded-md'} bg-gradient-to-br from-violet-500 via-fuchsia-500 to-orange-400 text-[10px] font-semibold text-white`}>
                  {showInitials ? initials : null}
                </AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <div className="flex items-center gap-[.1rem]">
                  <span className="truncate font-medium text-sidebar-foreground">{displayName}</span>
                  <svg
                    xmlns="http://www.w3.org/2000/svg"
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="dodgerblue"
                    stroke="white"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z" />
                    <path d="m9 12 2 2 4-4" />
                  </svg>
                </div>
                {showEmail && displayEmail ? (
                  <span className="truncate text-xs">{displayEmail}</span>
                ) : null}
              </div>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            side={isMobile ? 'bottom' : 'right'}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                <Avatar className={`h-8 w-8 ${circularAvatar ? 'rounded-full' : 'rounded-md'}`}>
                  <AvatarFallback className={`${circularAvatar ? 'rounded-full' : 'rounded-md'} bg-gradient-to-br from-violet-500 via-fuchsia-500 to-orange-400 text-xs font-semibold text-white`}>
                    {showInitials ? initials : null}
                  </AvatarFallback>
                </Avatar>
                <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
                  <div className="flex items-center gap-[.1rem]">
                    <span className="truncate font-medium text-sidebar-foreground">{displayName}</span>
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="dodgerblue"
                      stroke="white"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z" />
                      <path d="m9 12 2 2 4-4" />
                    </svg>
                  </div>
                  {displayEmail ? (
                    <span className="truncate text-xs text-muted-foreground">{displayEmail}</span>
                  ) : null}
                </div>
                <Badge variant="secondary" className="ml-auto capitalize">
                  {displayPlan}
                </Badge>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={() => navigate('/usage')}>
                <Gauge className="text-amber-500 dark:text-icon-gold" />
                Usage &amp; Plan
              </DropdownMenuItem>
              <DropdownMenuItem disabled>
                Upgrade to Pro
                <DropdownMenuShortcut className="tracking-tight">
                  Coming Soon
                </DropdownMenuShortcut>
              </DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuGroup>
              <DropdownMenuItem onClick={handleProfile}>
                <User className="text-[#C39D03]" />
                Profile
              </DropdownMenuItem>
              <DropdownMenuItem onClick={handleSettings}>
                <Settings className="dark:text-icon-orange" />
                Settings
              </DropdownMenuItem>
              {/* Theme Toggle Submenu */}
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Sun className="h-4 w-4 rotate-0 scale-100 transition-all dark:-rotate-90 dark:scale-0" />
                  <Moon className="absolute h-4 w-4 rotate-90 scale-0 transition-all dark:rotate-0 dark:scale-100" />
                  <span>Theme</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuPortal>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem onClick={() => setTheme('light')}>
                      <Sun className="mr-2 h-4 w-4" />
                      <span>Light</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setTheme('dark')}>
                      <Moon className="mr-2 h-4 w-4" />
                      <span>Dark</span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setTheme('system')}>
                      <Monitor className="mr-2 h-4 w-4" />
                      <span>System</span>
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuPortal>
              </DropdownMenuSub>
            </DropdownMenuGroup>

            <DropdownMenuItem
              disabled={isLoggingOut}
              onSelect={(event) => {
                event.preventDefault();
                void handleLogout();
              }}
            >
              <LogOut />
              {isLoggingOut ? 'Logging out...' : 'Log out?'}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
