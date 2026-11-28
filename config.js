/* ============================================================
   HISAB — PERMANENT SETTINGS (Google OAuth + the Google Sheets API)
   ============================================================
   1) HISAB_SPREADSHEET_ID — the main Google Sheet the app syncs with
      (already filled in below).

   2) HISAB_BACKUP_SPREADSHEET_ID — second Sheet for a manual or automatic,
      upload-only backup copy. It is never imported into the app automatically.

   3) HISAB_GOOGLE_CLIENT_ID — OAuth 2.0 Client ID from
      Google Cloud Console (one time, ~5 min — see README):

      a. https://console.cloud.google.com → create / pick a project
      b. APIs & Services → Library → enable "Google Sheets API"
      c. APIs & Services → OAuth consent screen
           User type: Internal  (Workspace-only — nobody outside
           your organisation can sign in)  or External + test users
      d. APIs & Services → Credentials → Create credentials
           → OAuth client ID → Web application
           → Authorised JavaScript origins: add the EXACT origin
             where this app is served, e.g.
             https://ardashomehealthcare.github.io
      e. Copy the Client ID (ends in .apps.googleusercontent.com)
         and paste it between the quotes below. That's ALL.

   NOTE: Google sign-in only works when the app is opened from an
   origin listed above (GitHub Pages, any https site, or
   http://localhost). Opening the file directly (file://) can't
   sign in — data still saves on the device either way.

   IF A PHONE KEEPS SHOWING "Error 401: invalid_client" AFTER
   THIS FILE IS FIXED, that phone is running an old cached copy
   of it. The app re-reads this file from the server by itself
   whenever the settings look wrong (and "Re-read config.js" on
   the Google Sheet tab does it on demand), then adopts the
   server values. After editing this file, bump the ?v= number
   on the config.js <script> tag in index.html and the matching
   sw.js shell entry; bump the shell cache version too, so every
   device fetches the new copy.
   ============================================================ */

window.HISAB_SPREADSHEET_ID = '1VV5TZyNEpBHS6gnaBU7XujuBdtzBEQwqofMmHzmKFAY';

/* Upload-only second Sheet for manual or automatic backup. Hisab never imports
   rows from this Sheet into the app automatically. */
window.HISAB_BACKUP_SPREADSHEET_ID = '1odWkXCMRuCn1H6ibUdJ7MaZL5B7WEIn7e7I6ibQKtLE';

window.HISAB_GOOGLE_CLIENT_ID = '663319983266-4i2dv5t5m2jli2h2lrklch4ji0319il3.apps.googleusercontent.com';
