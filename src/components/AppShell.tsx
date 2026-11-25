import React, { useState } from 'react';
import {
  Bell,
  Compass,
  LayoutDashboard,
  Loader2,
  LogOut,
  Map as MapIcon,
  MapPin,
  Menu,
  Navigation,
  Sparkles,
  User as UserIcon,
  Users,
  Wind,
  X,
} from 'lucide-react';
import { AppRoute } from '../types/domain';

interface AppShellProps {
  currentRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  userName: string;
  userCity: string;
  activeLocationLabel?: string;
  locationStatus?: 'resolving' | 'gps' | 'district' | 'fallback';
  unreadCount: number;
  onLogout: () => Promise<void>;
  quotaExceeded: boolean;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: AppRoute; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'map', label: 'Interactive Map', icon: MapIcon },
  { id: 'air-quality', label: 'Air Quality & Forecast', icon: Wind },
  { id: 'navigation', label: 'Smog-Aware Routes', icon: Navigation },
  { id: 'assistant', label: 'AI Assistant', icon: Sparkles },
  { id: 'groups', label: 'Family Groups', icon: Users },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'profile', label: 'Profile', icon: UserIcon },
];

export const AppShell: React.FC<AppShellProps> = ({
  currentRoute,
  onNavigate,
  userName,
  userCity,
  activeLocationLabel,
  locationStatus = 'district',
  unreadCount,
  onLogout,
  quotaExceeded,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeTitle = NAV_ITEMS.find((n) => n.id === currentRoute)?.label || 'VayuSetu';

  // Format header display label cleanly and privacy-sensitively
  const displayLocation = (activeLocationLabel || userCity || 'India').trim();

  return (
    <div className="min-h-screen bg-[#F1E8D8] text-[#302F2C] flex flex-col">
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      <div className="flex-1 flex flex-col lg:flex-row">
        {/* Desktop Sidebar */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:shrink-0 bg-[#FAF7F0] border-r border-[#DED7CA] p-5 justify-between">
          <div>
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="flex items-center gap-2.5 text-lg font-semibold tracking-tight text-[#302F2C] mb-8 px-2"
            >
              <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
                <rect width="28" height="28" rx="7" fill="#642D3D" />
                <path
                  d="M7 16.5C9.5 13 12 13 14 15.5C16 18 18.5 18 21 14"
                  stroke="#F1E8D8"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <path
                  d="M7 11.5C9.5 8.5 12 8.5 14 10.5C16 12.5 18.5 12.5 21 9.5"
                  stroke="#A3B1A0"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span>VayuSetu</span>
            </button>

            <nav className="space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = currentRoute === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#642D3D] text-[#FAF7F0]'
                        : 'text-[#302F2C] hover:bg-[#F1E8D8]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'notifications' && unreadCount > 0 && (
                      <span
                        className={`text-xs tabular-nums ${
                          active ? 'text-[#F1E8D8]' : 'text-[#642D3D] font-semibold'
                        }`}
                      >
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="pt-5 border-t border-[#DED7CA] space-y-4">
            <div className="px-1">
              <p className="text-sm font-medium text-[#302F2C] truncate">{userName}</p>
              <p className="text-xs text-[#85877F] truncate">{userCity}</p>
            </div>

            <button
              type="button"
              onClick={() => void onLogout()}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-[#85877F] hover:text-[#B63838] hover:bg-[#B63838]/10 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              <span>Sign Out</span>
            </button>
          </div>
        </aside>

        {/* Main Workspace Area */}
        <div className="flex-1 flex flex-col min-w-0">
          {/* Compact Workspace Header */}
          <header className="bg-[#FAF7F0] border-b border-[#DED7CA] px-5 py-3.5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((v) => !v)}
                aria-label="Toggle navigation menu"
                className="lg:hidden p-2 rounded-lg border border-[#DED7CA] text-[#302F2C]"
              >
                {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
              </button>
              <div className="min-w-0">
                <h1 className="text-base md:text-lg font-semibold text-[#302F2C] truncate">
                  {activeTitle}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <div className="hidden sm:flex items-center gap-1.5 text-xs text-[#85877F] whitespace-nowrap bg-[#F1E8D8]/50 px-2.5 py-1 rounded-full border border-[#DED7CA]">
                {locationStatus === 'resolving' ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#642D3D]" />
                    <span className="text-[#642D3D] font-medium">Detecting location...</span>
                  </>
                ) : locationStatus === 'gps' ? (
                  <>
                    <Compass className="w-3.5 h-3.5 text-[#66836B]" />
                    <span className="font-medium text-[#302F2C]">{displayLocation}</span>
                    <span className="text-[#85877F] text-[10px] uppercase font-semibold tracking-wider bg-[#66836B]/15 text-[#66836B] px-1.5 py-0.5 rounded">GPS</span>
                  </>
                ) : (
                  <>
                    <MapPin className="w-3.5 h-3.5 text-[#642D3D]" />
                    <span className="font-medium text-[#302F2C]">{displayLocation}</span>
                    <span className="text-[#85877F]">· Environmental Monitor</span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('map')}
                className="px-3.5 py-1.5 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-xs font-medium hover:bg-[#522432] transition-colors whitespace-nowrap shrink-0"
              >
                Open Map
              </button>
            </div>
          </header>

          {/* Mobile Drawer */}
          {mobileMenuOpen && (
            <div className="lg:hidden bg-[#FAF7F0] border-b border-[#DED7CA] p-4 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = currentRoute === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onNavigate(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex items-center justify-between px-3 py-2.5 rounded-lg text-xs font-medium ${
                        active
                          ? 'bg-[#642D3D] text-[#FAF7F0]'
                          : 'bg-[#F1E8D8]/60 text-[#302F2C]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Icon className="w-4 h-4" />
                        <span>{item.label}</span>
                      </span>
                      {item.id === 'notifications' && unreadCount > 0 && (
                        <span className="tabular-nums font-semibold">{unreadCount}</span>
                      )}
                    </button>
                  );
                })}
              </div>
              <div className="pt-3 border-t border-[#DED7CA] flex items-center justify-between gap-3">
                <span className="text-xs text-[#85877F] truncate">
                  {userName} · {userCity}
                </span>
                <button
                  type="button"
                  onClick={() => void onLogout()}
                  className="text-xs font-medium text-[#B63838] px-3 py-1.5"
                >
                  Sign Out
                </button>
              </div>
            </div>
          )}

          {/* Content Viewport */}
          <main className="flex-1 p-5 md:p-7 max-w-[1280px] w-full mx-auto">{children}</main>
        </div>
      </div>
    </div>
  );
};
