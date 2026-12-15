# Firebase Cloud Messaging status

## Current project status

The Firebase project is on the Spark plan. FCM itself is free, and the Android app already registers device tokens, receives foreground/background messages, and handles notification taps. The Firebase Console showed no deployed Cloud Functions (“Waiting for your first deploy”), so the app's callable push sender in `functions/src/index.ts` is not live. The app can receive a message, but automatic pushes from the app's backend are not currently being sent.

Firebase Console can send a manual test or campaign notification for free. It does not automatically inspect Firestore lead due dates and choose the assigned staff member. Do not put FCM server credentials in the mobile app or call the FCM HTTP v1 send API from the client.

## What works on Spark

- FCM device registration and notification receipt in the Android app.
- Manually composed campaigns/messages from Firebase Console.
- In-app follow-up records when the app checks due leads.

## What is not live on Spark

The admin dashboard's automatic FCM dispatch uses the trusted callable function `sendAdminNotification` in `functions/src/index.ts`. It is source code only until deployed. Custom server-sent notifications require deploying Firebase Cloud Functions, which is unavailable on the project's current Spark plan. The Console check also showed no deployed functions. Therefore automatic Firestore-driven pushes to staff are not live.

An automated solution that stays on Spark needs device-local notifications scheduled on each assigned staff member's device from synchronized Firestore lead data. That local scheduling flow is not implemented yet. Once scheduled, the operating system can show an alert while the app is closed; scheduling must be refreshed on lead edits/reassignment and depends on notification permission and device platform behavior.

## Android setup

- Confirm the Firebase Android app is registered with package name `com.parthmobilecare` and app ID `1:369865629891:android:2e8cbf1f7472691c3e8276`.
- Confirm `android/app/google-services.json` matches that registered app before building or releasing. The file is intentionally excluded from Git.
- Android 13 and later require runtime notification permission.

## iOS setup

- Register an iOS app in the Firebase project using the final iOS bundle ID and add its `GoogleService-Info.plist` to `ios/ParthMobileCare`.
- Upload an APNs authentication key in Firebase Console under Project Settings → Cloud Messaging.
- Enable Push Notifications for the iOS app ID and use a provisioning profile with the APNs entitlement.
- Run CocoaPods installation from the `ios` directory before building.

The repository has no iOS Firebase app configuration or APNs key, so iOS push delivery is not ready until those settings are supplied.
