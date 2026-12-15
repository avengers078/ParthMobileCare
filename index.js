/**
 * @format
 */

// Filter out insecure random generator warnings from DevTools and terminal logs
const _origWarn = console.warn;
console.warn = (...args) => {
  if (
    typeof args[0] === 'string' &&
    args[0].includes('Using an insecure random number generator')
  ) {
    return;
  }
  _origWarn(...args);
};

// Required by the face-auth encrypted template store before any app modules load.
import 'react-native-get-random-values';

import { AppRegistry, LogBox } from 'react-native';
import App from './App';
import { name as appName } from './app.json';
import { NotificationService } from './src/services/notificationService';

// Register headless background/terminated FCM message handler before AppRegistry
try {
  const messagingInstance = NotificationService.getMessagingInstance();
  if (messagingInstance && typeof messagingInstance.setBackgroundMessageHandler === 'function') {
    messagingInstance.setBackgroundMessageHandler(async (remoteMessage) => {
      await NotificationService.handleRemoteMessage(remoteMessage, undefined, {
        fromBackgroundHandler: true,
      }).catch(() => {});
    });
  }
} catch {
  // Ignore if native messaging module is not linked in test environment
}

LogBox.ignoreLogs([
  'Using an insecure random number generator',
]);

AppRegistry.registerComponent(appName, () => App);
