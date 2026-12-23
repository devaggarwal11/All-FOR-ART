# All For Art

## Structure

- `frontend/` - React + Vite client
- `backend/` - Express, MongoDB, and Socket.IO API

## Run frontend

```powershell
cd frontend
npm install
npm run dev
```

## Run backend

```powershell
cd backend
npm install
npm run dev
```

## Configure the AI Assistant

1. Copy `backend/.env.example` to `backend/.env` if you do not already have a
   backend `.env` file.
2. Add your Google AI Studio API key as `GEMINI_API_KEY` in `backend/.env`.
3. Keep the key private; it is used only by the backend.
4. Restart the backend, then sign in and open **AI Assistant** in the app.

## Configure sign-in

1. Copy `backend/.env.example` to `backend/.env` and set `JWT_SECRET`.
2. In Google Cloud, create a web OAuth client for the app. Add its client ID as
   `GOOGLE_CLIENT_ID` in `backend/.env` and `VITE_GOOGLE_CLIENT_ID` in
   `frontend/.env`.
3. Configure an Apple Sign in with Apple Services ID and its web domain/return
   URL. Set the Services ID as `APPLE_CLIENT_ID` in `backend/.env` and
   `VITE_APPLE_CLIENT_ID` in `frontend/.env`. Set
   `VITE_APPLE_REDIRECT_URI` to the registered return URL (the local default
   is `http://localhost:5173`).
4. Copy `frontend/.env.example` to `frontend/.env`, then restart both
   development servers after setting the values.

Create an account with a name, creative category, email, and password, or
continue with Google or Apple. Social sign-in requires a verified email from
the provider. No phone number or SMS verification is required.

If you previously used phone-only signup and your MongoDB database contains
users without email addresses, update the email index once in `mongosh`:

```javascript
db.users.dropIndex("email_1");
db.users.createIndex({ email: 1 }, { unique: true, sparse: true });
```

Keep all backend secrets in `backend/.env` and never put them in the frontend
environment file.

## Artist profiles and posts

Artist profiles show the creator's bio and skills, follower/following counts,
and their posts in a responsive grid. Follow requests and artist discovery
remain available from **Artist Recommendations**.

## Artist posts

Artists can publish text updates and photos from the community feed or their
profile. Posts are stored in MongoDB, and uploaded post media is kept in
GridFS; supported media files are limited to 8 MB each. Profile post counts
reflect saved posts, and authors can remove their own posts.

## Collaboration projects

Sign in and open **Projects** to publish an idea, browse open collaborations,
apply to join another artist's project, review applications, and coordinate
shared tasks with your team. The project owner and accepted team members also
get a private, real-time project chat. Project actions require the backend to
be running and a valid signed-in account.

## AFA Reels and AFA Videos

The authenticated video API stores video metadata and interactions in
MongoDB; video files are uploaded directly from the browser to Mux and are
never stored in MongoDB. **AFA Reels** provides a vertical, visibility-aware
feed that randomizes each page of published artist reels and shows view and
like counts; **AFA Videos** provides search, categories, watch pages, comments,
playlists, saves, and resume progress. **Creator Studio** creates reels and
long videos, reports upload progress, and lets creators retry failed uploads.

Configure these values in `backend/.env` before uploading or playing videos:

- `MUX_TOKEN_ID` and `MUX_TOKEN_SECRET`: Mux API token credentials.
- `MUX_WEBHOOK_SECRET`: signing secret for the Mux webhook configured to call
  `https://<your-backend-host>/api/webhooks/mux`.
- `MUX_SIGNING_KEY_ID` and `MUX_SIGNING_KEY_PRIVATE_KEY`: Mux signed-playback
  key pair. The private key may be PEM text (with `\n` line breaks) or
  base64-encoded PEM.
- `MUX_UPLOAD_CORS_ORIGIN`: exact browser origin allowed to upload to Mux. Use
  `http://localhost:5173` or `http://127.0.0.1:5173` to match the browser URL;
  configure only one origin.
- `FRONTEND_ORIGIN`: deployed frontend origin for backend CORS.

Set `VITE_API_URL` in `frontend/.env` when the backend is not at the default
`http://localhost:5000/api`. Configure the Mux webhook with the
`video.upload.asset_created`, `video.upload.errored`, `video.asset.errored`,
and `video.asset.ready` events. A reachable backend and valid Mux credentials
are required for end-to-end upload and playback.

## Community safety and moderation

Artists can report an account, post, or video, and can block another account
from its profile. A social block hides profiles and posts in both directions,
removes mutual follows and pending follow requests, and prevents direct
messaging. Existing collaboration projects and their team chats are not
changed. Blocked accounts can be managed from **My Profile**.

Set `MODERATION_ADMIN_EMAILS` in `backend/.env` to a comma-separated list of
All For Art account email addresses that may review reports. Do not commit real
email addresses or credentials. Moderators see a **Moderation** section in the
app and can mark reports actioned or dismissed. Reporting remains unavailable
until at least one moderator email is configured.
