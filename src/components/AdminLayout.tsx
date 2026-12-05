import React, { useState, useEffect } from 'react';
import { AdminPanel } from './AdminPanel';
import { Match, Transaction, User, AppNotice, AppSettings, AppNotification, BannerSlide, TabType, CmsContent } from '../types';

interface AdminLayoutProps {
  matches: Match[];
  onAddMatch: (match: Match) => void;
  onUpdateMatch: (match: Match) => void;
  onDeleteMatch: (id: string) => void;
  onMoveMatchUp: (index: number) => void;
  onMoveMatchDown: (index: number) => void;
  transactions: Transaction[];
  onApproveTransaction: (id: string, deliveredCode?: string) => Promise<boolean> | boolean | void;
  onRejectTransaction: (id: string) => Promise<boolean> | boolean | void;
  onAdminDirectPayout: (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket',
    receiver: string,
    note: string,
    targetUserId?: string,
    targetUserName?: string
  ) => Promise<boolean> | boolean | void;
  onToast: (msg: string) => void;
  notice: AppNotice;
  onUpdateNotice: (notice: AppNotice) => void;
  settings: AppSettings;
  onUpdateSettings: (settings: Partial<AppSettings>) => Promise<boolean> | boolean | void;
  notifications: AppNotification[];
  onSendNotification: (notif: any) => void;
  onDeleteNotification: (id: string) => void;
  banners: BannerSlide[];
  onUpdateBanners: (banners: BannerSlide[]) => void;
  cmsContent?: CmsContent;
  onUpdateCms?: (cms: CmsContent) => void;
  user: User;
  onAdjustUserBalance: (
    amount: number,
    type: 'add' | 'deduct',
    reason: string,
    targetUserId?: string,
    targetUserName?: string,
    walletModule?: 'tournament' | 'diamond'
  ) => Promise<boolean> | boolean | void;
  onLockAdmin: () => void;
  adminRole: 'owner' | 'moderator';
  onSetAdminRole: (role: 'owner' | 'moderator') => void;
  onRefresh?: () => Promise<void> | void;
  deferredPrompt?: any;
}

export const AdminLayout: React.FC<AdminLayoutProps> = (props) => {
  return (
    <div className="h-[100dvh] max-h-[100dvh] overflow-hidden bg-slate-950 text-white font-sans overscroll-y-contain">
      <AdminPanel
        {...props}
        deferredPrompt={props.deferredPrompt}
        onClose={() => {
          props.onLockAdmin();
        }}
      />
    </div>
  );
};
