import React, { useState, useEffect, useCallback } from 'react';
import {
  Match,
  MatchCategoryKey,
  Transaction,
  User,
  AppNotice,
  AppNotification,
  AppSettings,
  BannerSlide,
  TabType,
  TopupPackage,
  CmsContent,
} from '../types';
import { LoginScreen } from './LoginScreen';
import { SignUpScreen } from './SignUpScreen';
import { PlayScreen } from './PlayScreen';
import { ResultsScreen } from './ResultsScreen';
import { ProfileScreen } from './ProfileScreen';
import { MyMatchesScreen } from './MyMatchesScreen';
import { ShopScreen } from './ShopScreen';
import { MatchListScreen } from './MatchListScreen';
import { MatchDetailsScreen } from './MatchDetailsScreen';
import { JoinMatchModal } from './JoinMatchModal';
import { WalletModal } from './WalletModal';
import { WithdrawModal } from './WithdrawModal';
import { RulesModal } from './RulesModal';
import { TopPlayersModal } from './TopPlayersModal';
import { DeveloperModal } from './DeveloperModal';
import { MyProfileModal } from './MyProfileModal';
import { ReferEarnModal } from './ReferEarnModal';
import { InstallModal } from './InstallModal';
import { NotificationModal } from './NotificationModal';
import { ForgotPasswordModal } from './ForgotPasswordModal';
import { openExternalUrl } from '../utils/urlHelper';
import { updateUserProfileRemote } from '../api';
import { PullToRefreshContainer } from './PullToRefreshContainer';
import { BottomNav } from './BottomNav';
import { FloatingSupport } from './FloatingSupport';
import { FloatingInstallBanner } from './FloatingInstallBanner';
import { LandingPage } from './LandingPage';
import { UserThemeProvider, useUserTheme } from '../context/UserThemeContext';

interface UserAppProps {
  authState: 'landing' | 'login' | 'signup' | 'authenticated';
  setAuthState: (state: 'landing' | 'login' | 'signup' | 'authenticated') => void;
  user: User;
  setUser: React.Dispatch<React.SetStateAction<User>>;
  matches: Match[];
  transactions: Transaction[];
  appSettings: AppSettings;
  banners: BannerSlide[];
  cmsContent?: CmsContent;
  notifications: AppNotification[];
  onLogin: (credentials: any) => void;
  onSignUp: (userData: any) => void;
  onLogout: () => void;
  handleManualRefresh: () => Promise<void>;
  handleConfirmJoinMatch: (
    matchId: string,
    slot: number,
    ign: string,
    uid: string,
    entryMode?: 'Solo' | 'Duo',
    ign2?: string,
    uid2?: string
  ) => void;
  handleDeposit: (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket' | 'Upay',
    sender: string,
    transactionId: string,
    walletModule?: 'tournament' | 'diamond'
  ) => Promise<{ success: boolean; error?: string; autoApproved?: boolean; status?: string }> | { success: boolean; error?: string; autoApproved?: boolean; status?: string } | void;
  handleWithdraw: (
    amount: number,
    method: 'bKash' | 'Nagad' | 'Rocket',
    account: string
  ) => Promise<{ success: boolean; error?: string }> | { success: boolean; error?: string } | void;
  handleSuccessShopOrder: (
    item: TopupPackage,
    uid: string,
    deliveredCode?: string,
    costInfo?: string,
    paymentMethod?: string,
    passedOrderId?: string,
    createdTxn?: Transaction
  ) => void;
  handleUserLeaveMatch: (matchId: string) => void;
  handleNotificationClick: (notif: AppNotification) => void;
  handleMarkAllNotificationsRead: () => void;
  handleClearAllNotifications: () => void;
  handleDeleteNotification: (id: string) => void;
  showToast: (msg: string) => void;
  deferredPrompt: any;
  isAdminMode: boolean;
  onOpenAdmin?: () => void;
}

const UserAppContent: React.FC<UserAppProps> = ({
  authState,
  setAuthState,
  user,
  setUser,
  matches,
  transactions,
  appSettings,
  banners,
  notifications,
  onLogin,
  onSignUp,
  onLogout,
  handleManualRefresh,
  handleConfirmJoinMatch,
  handleDeposit,
  handleWithdraw,
  handleSuccessShopOrder,
  handleUserLeaveMatch,
  handleNotificationClick: globalHandleNotificationClick,
  handleMarkAllNotificationsRead,
  handleClearAllNotifications,
  handleDeleteNotification,
  showToast,
  deferredPrompt,
  isAdminMode,
  onOpenAdmin,
}) => {
  const { isDark, toggleTheme } = useUserTheme();

  const normalizeUserTab = useCallback((rawTab?: string | null): TabType | null => {
    if (!rawTab || typeof rawTab !== 'string') return null;
    const cleaned = rawTab.trim().toLowerCase();
    if (
      cleaned === 'play' ||
      cleaned === 'my_matches' ||
      cleaned === 'results' ||
      cleaned === 'shop' ||
      cleaned === 'shop_orders' ||
      cleaned === 'profile'
    ) {
      return (cleaned === 'shop_orders' ? 'shop' : cleaned) as TabType;
    }
    return null;
  }, []);

  const [currentTab, setCurrentTab] = useState<TabType>(() => {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const tabParam = params.get('tab')?.trim().toLowerCase();
        if (
          tabParam === 'play' ||
          tabParam === 'my_matches' ||
          tabParam === 'results' ||
          tabParam === 'shop' ||
          tabParam === 'shop_orders' ||
          tabParam === 'profile'
        ) {
          return (tabParam === 'shop_orders' ? 'shop' : tabParam) as TabType;
        }
      } catch {}
    }
    return 'play';
  });
  const [openShopOrdersSignal, setOpenShopOrdersSignal] = useState<number>(() => {
    if (typeof window !== 'undefined') {
      try {
        const params = new URLSearchParams(window.location.search);
        const tabParam = params.get('tab')?.trim().toLowerCase();
        if (params.get('open_orders') === '1' || tabParam === 'shop_orders') {
          return 1;
        }
      } catch {}
    }
    return 0;
  });
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedDetailsMatch, setSelectedDetailsMatch] = useState<Match | null>(null);
  const [joiningMatch, setJoiningMatch] = useState<Match | null>(null);
  
  const [showWallet, setShowWallet] = useState(false);
  const [walletPaymentContext, setWalletPaymentContext] = useState<'tournament' | 'topup'>('tournament');
  const [showWithdraw, setShowWithdraw] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [selectedRulesMatch, setSelectedRulesMatch] = useState<Match | null>(null);
  const [showTopPlayers, setShowTopPlayers] = useState(false);
  const [showDeveloper, setShowDeveloper] = useState(false);
  const [showEditProfile, setShowEditProfile] = useState(false);
  const [showReferEarn, setShowReferEarn] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [showNotificationModal, setShowNotificationModal] = useState(false);
  const [showForgotPassword, setShowForgotPassword] = useState(false);

  const applyTabNavigation = useCallback((rawTab?: string | null, openOrdersFlag?: boolean) => {
    if (!rawTab || typeof rawTab !== 'string') return;
    const cleaned = rawTab.trim().toLowerCase();
    if (cleaned === 'diamond_wallet') {
      setShowNotificationModal(false);
      setSelectedCategory(null);
      setSelectedDetailsMatch(null);
      setWalletPaymentContext('topup');
      setShowWallet(true);
      return;
    }
    if (cleaned === 'wallet') {
      setShowNotificationModal(false);
      setSelectedCategory(null);
      setSelectedDetailsMatch(null);
      setWalletPaymentContext('tournament');
      setShowWallet(true);
      return;
    }
    const shouldOpenOrders = Boolean(openOrdersFlag || cleaned === 'shop_orders');
    const validTab = normalizeUserTab(cleaned);
    if (validTab) {
      setCurrentTab(validTab);
      setSelectedCategory(null);
      setSelectedDetailsMatch(null);
      setShowNotificationModal(false);
      if (validTab === 'shop' && shouldOpenOrders) {
        setOpenShopOrdersSignal((prev) => prev + 1);
      }
    }
  }, [normalizeUserTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncTabFromUrl = () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const tabParam = params.get('tab');
        const openOrdersParam = params.get('open_orders') === '1' || tabParam?.trim().toLowerCase() === 'shop_orders';
        if (tabParam) {
          applyTabNavigation(tabParam, openOrdersParam);
        }
        if (params.get('from_notif') === '1') {
          (window as any).__bdOpenedFromNotificationAt = Date.now();
          const clickedNotifId = params.get('notif_id');
          if (clickedNotifId) {
            try {
              localStorage.setItem('bd_esports_last_pushed_notif_id', clickedNotifId.replace(/^notif-/, ''));
            } catch {}
          }
          const targetTab = tabParam || 'play';
          applyTabNavigation(targetTab, openOrdersParam);
          const cleanPath = openOrdersParam
            ? '/?tab=shop'
            : `/?tab=${encodeURIComponent(targetTab === 'shop_orders' ? 'shop' : targetTab)}`;
          try {
            window.history.replaceState({}, '', cleanPath);
          } catch {}
        }
      } catch {}
    };

    const handleCustomNavigateTab = (e: Event) => {
      const customEvt = e as CustomEvent;
      const targetTab = customEvt?.detail?.tab || customEvt?.detail;
      const openOrdersFlag = Boolean(customEvt?.detail?.openOrders);
      if (typeof targetTab === 'string') {
        applyTabNavigation(targetTab, openOrdersFlag);
      }
    };

    const handleServiceWorkerMessage = (event: MessageEvent) => {
      if (event?.data && event.data.type === 'NAVIGATE_TAB') {
        (window as any).__bdOpenedFromNotificationAt = Date.now();
        if (event.data.notifId) {
          try {
            localStorage.setItem('bd_esports_last_pushed_notif_id', String(event.data.notifId).replace(/^notif-/, ''));
          } catch {}
        }
        applyTabNavigation(event.data.tab || 'play', Boolean(event.data.openOrders));
      }
    };

    syncTabFromUrl();
    window.addEventListener('popstate', syncTabFromUrl);
    window.addEventListener('app_navigate_tab', handleCustomNavigateTab as EventListener);
    if ('serviceWorker' in navigator && navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', handleServiceWorkerMessage);
    }

    return () => {
      window.removeEventListener('popstate', syncTabFromUrl);
      window.removeEventListener('app_navigate_tab', handleCustomNavigateTab as EventListener);
      if ('serviceWorker' in navigator && navigator.serviceWorker) {
        navigator.serviceWorker.removeEventListener('message', handleServiceWorkerMessage);
      }
    };
  }, [applyTabNavigation]);


  const onNotificationClick = useCallback((notif: AppNotification) => {
    globalHandleNotificationClick(notif);
    setShowNotificationModal(false);

    const cat = (notif.category || '').toLowerCase();
    const text = `${notif.title || ''} ${notif.message || ''}`.toLowerCase();

    if (
      notif.linkTab === 'diamond_wallet' ||
      text.includes('ডায়মন্ড ওয়ালেট')
    ) {
      setSelectedCategory(null);
      setSelectedDetailsMatch(null);
      setWalletPaymentContext('topup');
      setShowWallet(true);
      return;
    }

    if (
      notif.linkTab === 'wallet' ||
      cat === 'deposit' ||
      text.includes('ডিপোজিট') ||
      text.includes('অ্যাড মানি') ||
      text.includes('উইথড্র') ||
      text.includes('ওয়ালেট') ||
      text.includes('ক্যাশআউট') ||
      text.includes('ব্যালেন্স')
    ) {
      setSelectedCategory(null);
      setSelectedDetailsMatch(null);
      setWalletPaymentContext('tournament');
      setShowWallet(true);
      return;
    }

    if (
      cat === 'room' ||
      notif.linkTab === 'my_matches' ||
      text.includes('রুম আইডি') ||
      text.includes('room id') ||
      text.includes('স্লট') ||
      text.includes('জয়েন করেছেন')
    ) {
      setSelectedCategory(null);
      setSelectedDetailsMatch(null);
      setCurrentTab('my_matches');
      return;
    }

    if (
      cat === 'shop' ||
      notif.linkTab === 'shop' ||
      (notif.linkTab as string) === 'shop_orders' ||
      text.includes('ডায়মন্ড') ||
      text.includes('টপ-আপ') ||
      text.includes('অর্ডার') ||
      text.includes('ভল্ট')
    ) {
      setSelectedCategory(null);
      setSelectedDetailsMatch(null);
      setCurrentTab('shop');
      setOpenShopOrdersSignal((prev) => prev + 1);
      return;
    }

    if (notif.linkTab) {
      applyTabNavigation(notif.linkTab);
    } else {
      applyTabNavigation('play');
    }
  }, [globalHandleNotificationClick, applyTabNavigation]);

  const prevAuthStateRef = React.useRef(authState);
  useEffect(() => {
    prevAuthStateRef.current = authState;
  }, [authState]);

  const entryAnimationOverlay = null;

  if (authState === 'landing') {
    return (
      <>
        {entryAnimationOverlay}
        <LandingPage 
          onEnterApp={() => setAuthState('authenticated')} 
          onOpenInstall={() => setShowInstallModal(true)}
          apkDownloadUrl={appSettings.apkDownloadUrl}
        />
      </>
    );
  }

  if (authState === 'login') {
    return (
      <>
        {entryAnimationOverlay}
        <LoginScreen
          onLogin={onLogin}
          onNavigateToSignUp={() => setAuthState('signup')}
          onForgotPassword={() => setShowForgotPassword(true)}
        />
        {showForgotPassword && (
          <ForgotPasswordModal
            onClose={() => setShowForgotPassword(false)}
            onToast={showToast}
          />
        )}
      </>
    );
  }

  if (authState === 'signup') {
    return (
      <>
        {entryAnimationOverlay}
        <SignUpScreen
          onSignUp={onSignUp}
          onNavigateToLogin={() => setAuthState('login')}
        />
      </>
    );
  }

  return (
    <div className={`user-app-root h-[100dvh] max-h-[100dvh] w-full font-sans overflow-hidden select-none transition-colors duration-200 ${isDark ? 'dark bg-slate-950 text-slate-100' : 'bg-slate-100 text-slate-900'}`}>
      {entryAnimationOverlay}

      <main className={`w-full max-w-md mx-auto h-full shadow-2xl relative flex flex-col overflow-hidden transition-colors duration-200 ${isDark ? 'bg-[#0b0f19] text-slate-100' : 'bg-[#f1f5f9] text-slate-900'}`}>
        <PullToRefreshContainer onRefresh={handleManualRefresh}>
          <div
            key={`${currentTab}-${selectedCategory || 'root'}-${selectedDetailsMatch?.id || 'list'}`}
            className="w-full pb-20 animate-in fade-in duration-200"
          >
            {selectedDetailsMatch ? (
              <MatchDetailsScreen
                match={selectedDetailsMatch}
                allMatches={matches}
                user={user}
                settings={appSettings}
                onBack={() => setSelectedDetailsMatch(null)}
                onJoinMatch={(match) => setJoiningMatch(match)}
                onOpenRules={(m) => {
                  setSelectedRulesMatch(m || selectedDetailsMatch);
                  setShowRules(true);
                }}
                onRefresh={handleManualRefresh}
              />
            ) : selectedCategory ? (
              <MatchListScreen
                categoryId={selectedCategory as MatchCategoryKey}
                matches={matches}
                user={user}
                settings={appSettings}
                onBack={() => setSelectedCategory(null)}
                onJoinMatch={(match) => setJoiningMatch(match)}
                onViewRoomDetails={(match) => setSelectedDetailsMatch(match)}
                onSelectMatchDetails={(match) => setSelectedDetailsMatch(match)}
                onSelectCategory={(categoryId) => setSelectedCategory(categoryId)}
                onRefresh={handleManualRefresh}
              />
            ) : currentTab === 'play' ? (
              <PlayScreen
                matches={matches}
                banners={banners}
                telegramLink={appSettings.telegramLink}
                onSelectCategory={(categoryId) => setSelectedCategory(categoryId)}
                onOpenShop={() => setCurrentTab('shop')}
                unreadNotificationsCount={(notifications || []).filter((n) => !n.read).length}
                onOpenNotifications={() => setShowNotificationModal(true)}
                userBalance={user.balance}
                onOpenWallet={() => {
                  setWalletPaymentContext('tournament');
                  setShowWallet(true);
                }}
                tournamentImages={appSettings.tournamentImages}
                onRefresh={handleManualRefresh}
                noticeText={appSettings?.noticeText}
              />
            ) : currentTab === 'results' ? (
              <ResultsScreen
                matches={matches}
                transactions={transactions}
                onOpenLiveStream={(url) => openExternalUrl(url)}
              />
            ) : currentTab === 'profile' ? (
              <ProfileScreen
                user={user}
                telegramLink={appSettings.telegramLink}
                onOpenWallet={() => {
                  setWalletPaymentContext('tournament');
                  setShowWallet(true);
                }}
                onOpenWithdraw={() => setShowWithdraw(true)}
                onOpenEditProfile={() => setShowEditProfile(true)}
                onOpenRules={() => setShowRules(true)}
                onOpenTopPlayers={() => setShowTopPlayers(true)}
                onOpenDeveloper={() => setShowDeveloper(true)}
                onOpenReferEarn={() => setShowReferEarn(true)}
                onOpenInstall={() => setShowInstallModal(true)}
                onOpenLanding={() => setAuthState('landing')}
                isAdminMode={isAdminMode}
                onOpenAdmin={() => {
                  if (onOpenAdmin) {
                    onOpenAdmin();
                  } else {
                    window.location.href = '/admin';
                  }
                }}
                onLogout={onLogout}
                isDarkTheme={isDark}
                onToggleTheme={toggleTheme}
              />
            ) : currentTab === 'my_matches' ? (
              <MyMatchesScreen
                matches={matches}
                user={user}
                settings={appSettings}
                onBrowseMatches={() => setCurrentTab('play')}
                onLeaveMatch={handleUserLeaveMatch}
                onRefresh={handleManualRefresh}
              />
            ) : (
              <ShopScreen
                user={user}
                transactions={transactions}
                onSuccessOrder={handleSuccessShopOrder}
                onOpenWallet={() => {
                  setWalletPaymentContext('topup');
                  setShowWallet(true);
                }}
                topupImages={appSettings.topupImages}
                settings={appSettings}
                onRequireLogin={() => setAuthState('login')}
                onToast={showToast}
                onRefresh={handleManualRefresh}
                openOrdersSignal={openShopOrdersSignal}
              />
            )}

          </div>
        </PullToRefreshContainer>

        {/* Support Button (Only shown on Tournament pages; hidden on Diamond Topup shop tab) */}
        {currentTab !== 'shop' && (
          <FloatingSupport
            telegramLink={appSettings.tournamentTelegramLink || appSettings.telegramLink}
            messengerLink={appSettings.tournamentMessengerLink}
            whatsappLink={appSettings.tournamentWhatsappLink}
            adminPhone={appSettings.tournamentWhatsappNumber || appSettings.bkashNumber || appSettings.nagadNumber}
            isAdminMode={isAdminMode}
          />
        )}

        {/* Install Banner */}
        <FloatingInstallBanner
          apkDownloadUrl={appSettings.apkDownloadUrl}
          adminApkDownloadUrl={appSettings.adminApkDownloadUrl}
          deferredPrompt={deferredPrompt}
          onInstallClick={() => setShowInstallModal(true)}
          onToast={showToast}
          isAdminMode={isAdminMode}
        />

        {/* Bottom Navigation Bar */}
        <BottomNav
          currentTab={selectedCategory ? 'play' : currentTab}
          onSelectTab={(tab) => {
            setSelectedCategory(null);
            setCurrentTab(tab);
          }}
          myMatchesCount={
            (matches || []).filter(
              (m) =>
                (m.joinedPlayers || []).some(
                  (p) =>
                    (p.userId && user.id && p.userId === user.id) ||
                    (p.username && user.username && p.username === user.username) ||
                    (p.uid && user.freeFireUid && p.uid === user.freeFireUid)
                ) &&
                m.status !== 'completed' &&
                m.status !== 'cancelled'
            ).length
          }
        />
      </main>

      {/* Modals */}
      {joiningMatch && (
        <JoinMatchModal
          match={joiningMatch}
          user={user}
          onClose={() => setJoiningMatch(null)}
          onConfirmJoin={handleConfirmJoinMatch}
          onOpenDeposit={() => {
            setJoiningMatch(null);
            setWalletPaymentContext('tournament');
            setShowWallet(true);
          }}
        />
      )}

      {showWallet && (
        <WalletModal
          user={user}
          transactions={transactions}
          settings={appSettings}
          paymentContext={walletPaymentContext}
          onClose={() => setShowWallet(false)}
          onDeposit={(amount, method, sender, trxId) =>
            handleDeposit(amount, method, sender, trxId, walletPaymentContext === 'topup' ? 'diamond' : 'tournament')
          }
          onOpenWithdraw={() => setShowWithdraw(true)}
          onOpenReferEarn={() => setShowReferEarn(true)}
        />
      )}

      {showWithdraw && (
        <WithdrawModal
          user={user}
          onClose={() => setShowWithdraw(false)}
          onWithdraw={handleWithdraw}
        />
      )}

      {showRules && (
        <RulesModal
          onClose={() => {
            setShowRules(false);
            setSelectedRulesMatch(null);
          }}
          settings={appSettings}
          selectedMatch={selectedRulesMatch}
          allMatches={matches}
        />
      )}
      {showTopPlayers && <TopPlayersModal user={user} matches={matches} onClose={() => setShowTopPlayers(false)} />}
      {showDeveloper && <DeveloperModal onClose={() => setShowDeveloper(false)} />}

      {showEditProfile && (
        <MyProfileModal
          user={user}
          onClose={() => setShowEditProfile(false)}
          onUpdate={async (updated) => {
            setUser((prev) => {
              const next = { ...prev, ...updated };
              try {
                localStorage.setItem('ff_tournament_user', JSON.stringify(next));
              } catch {}
              return next;
            });
            try {
              await updateUserProfileRemote(updated);
            } catch {}
            showToast('Profile saved successfully!');
          }}
        />
      )}

      {showReferEarn && (
        <ReferEarnModal
          user={user}
          onClose={() => setShowReferEarn(false)}
          onToast={showToast}
        />
      )}

      {showInstallModal && (
        <InstallModal
          deferredPrompt={deferredPrompt}
          apkDownloadUrl={appSettings.apkDownloadUrl}
          adminApkDownloadUrl={appSettings.adminApkDownloadUrl}
          isAdminMode={isAdminMode}
          onClose={() => setShowInstallModal(false)}
        />
      )}

      {showNotificationModal && (
        <NotificationModal
          notifications={notifications}
          onClose={() => setShowNotificationModal(false)}
          onMarkAllRead={handleMarkAllNotificationsRead}
          onClearAll={handleClearAllNotifications}
          onDeleteNotification={handleDeleteNotification}
          onNotificationClick={onNotificationClick}
        />
      )}
    </div>
  );
};

export const UserApp: React.FC<UserAppProps> = (props) => {
  return (
    <UserThemeProvider>
      <UserAppContent {...props} />
    </UserThemeProvider>
  );
};

