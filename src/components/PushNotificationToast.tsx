import React from 'react';
import { AppNotification } from '../types';

interface PushNotificationToastProps {
  notification: AppNotification | null;
  onClose: () => void;
  onClick?: (notification: AppNotification) => void;
}

export const PushNotificationToast: React.FC<PushNotificationToastProps> = () => {
  // STRICT USER DIRECTIVE: All notifications must strictly appear in the phone device notification bar / status bar tray.
  // No in-app notification banners or popups are rendered inside the application screen.
  return null;
};



