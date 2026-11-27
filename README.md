# TomCord

A Discord-inspired real-time chat starter with accounts, servers, text channels, direct messages, image uploads, and persistent SQLite storage.

## Run locally
1. Install Node.js 18 or newer.
2. Extract this project.
3. Open a terminal in the extracted `tomcord` folder.
4. Run `npm install`.
5. Run `npm start`.
6. Visit `http://localhost:3000`.

## Deploy to Render
1. Upload this folder to a GitHub repository.
2. In Render, choose **New + → Blueprint** and connect the repository.
3. Render reads `render.yaml` and creates the web service and persistent disk.
4. Wait for the deploy, then open the generated `.onrender.com` address.

The persistent disk stores the SQLite database. Uploaded images are stored in the app's `uploads` folder; for long-term production use, move uploads to object storage because the Render disk in this starter is mounted for the database only.

## Notes
- Usernames: 3–20 letters, numbers, or underscores.
- Passwords: at least 8 characters.
- Image uploads: PNG, JPG, GIF, or WEBP, up to 8 MB.
- This is an original Discord-style project, not affiliated with Discord.
- Before public launch, add moderation/reporting tools, rate limits, email verification, stronger account recovery, and a dedicated persistent upload store.
