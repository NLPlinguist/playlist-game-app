# Playlist Game — Free Cloud Deployment Guide ($0/month)

This starter repository pairs **Vite + React + Tailwind CSS** with **Firebase (Google Sign-In + Firestore + Hosting)** and **YouTube Data API v3** so your 10–12 player group can run full seasons for **$0/month** on Google's Spark free tier.

## 1. Create a Free Firebase & Google Cloud Project
1. Go to [Firebase Console](https://console.firebase.google.com/) and create a new project (Spark free plan).
2. Enable **Authentication → Sign-in method → Google**.
3. Enable **Firestore Database** (start in production mode) and deploy the included `firestore.rules`.
4. Enable **Firebase Hosting**.
5. Register a Web App in Project Settings and copy the config values into `.env` (see `.env.example`).

## 2. Enable YouTube Data API v3 (For Auto-Playlists)
1. Open the same project in [Google Cloud Console](https://console.cloud.google.com/).
2. Navigate to **APIs & Services → Library**, search for **YouTube Data API v3**, and click **Enable**.
3. Under **OAuth consent screen**, add your group's Gamemaster Google account(s) as Test Users (so you don't need public Google app verification for a private friend group).
4. When the Gamemaster clicks **Start Round & Create Playlists**, `src/youtube.js` creates a **Public** playlist on their YouTube channel in randomized Fisher-Yates order and saves both:
   - `https://www.youtube.com/playlist?list=<PLAYLIST_ID>`
   - `https://music.youtube.com/playlist?list=<PLAYLIST_ID>`

## 3. Run Locally & Deploy
```bash
npm install
cp .env.example .env   # fill in your Firebase keys
npm run dev            # test locally
npm run build
npx firebase-tools login
npx firebase-tools init hosting
npx firebase-tools deploy
```

## 4. Phase 2: Discord Integration
Firestore triggers (`onDocumentUpdated` on `seasons/{seasonId}/rounds/{roundId}`) or your home server's Discord bot can poll/watch Firestore for `status == 'VOTING'` (to post the new YouTube & YT Music playlist links) and `status == 'REVEALED'` (to post the winner and voting matrix).
