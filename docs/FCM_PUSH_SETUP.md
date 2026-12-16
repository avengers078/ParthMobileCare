# Notifications on Firebase Spark

## Admin panel notices

The admin panel's **Send In-App Notice** action saves the title and message in the Firestore `notifications` collection. It can target all active staff or selected staff. The mobile app listens to that collection while an approved staff member is signed in, so a notice appears in the app while it is open. Notices saved while the app is closed are loaded from Firestore the next time the app opens.

This Spark-compatible flow does not send a system push to a closed app. Firebase Cloud Messaging is free, but sending a custom message programmatically requires a trusted sender. The existing `sendAdminNotification` Cloud Function is not deployed and Functions are not available on the current Spark plan. The admin panel does not invoke that function.

## Requirements for staff

- The staff account must be active and approved.
- The phone must have internet access and the app must be opened to sync new notices.
- To send an alert while the app is closed, use the Firebase Console Notifications composer manually. That is separate from the admin panel.

## Android FCM setup

FCM remains available for Firebase Console campaigns and test messages.

- Confirm the Firebase Android app uses package name `com.parthmobilecare` and app ID `1:369865629891:android:2e8cbf1f7472691c3e8276`.
- Confirm `android/app/google-services.json` matches that app before building. The file is intentionally excluded from Git.
- Android 13 and later require runtime notification permission.

## iOS setup

- Register an iOS app in the Firebase project using the final iOS bundle ID and add its `GoogleService-Info.plist` to `ios/ParthMobileCare`.
- Upload an APNs authentication key in Firebase Console under Project Settings → Cloud Messaging.
- Enable Push Notifications for the iOS app ID and use a provisioning profile with the APNs entitlement.
- Run CocoaPods installation from the `ios` directory before building.

The repository has no iOS Firebase app configuration or APNs key, so iOS push delivery is not ready until those settings are supplied.
