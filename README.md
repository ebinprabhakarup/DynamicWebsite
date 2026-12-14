# Little Notes

A small, self-hosted notes app with account registration, sign-in, and private notes. It uses plain HTML, CSS, and JavaScript in the browser, with Node.js and SQLite on the server.

## Run it

1. Install Node.js 22.13 or newer.
2. From this folder, run `npm start`.
3. Open [http://localhost:3000](http://localhost:3000).

SQLite creates `data/notes.db` automatically. Set `PORT` to change the server port or `NOTES_DB_PATH` to choose another database file. Set `NODE_ENV=production` when hosting over HTTPS so the session cookie is marked secure.

Passwords are stored as salted scrypt hashes. Session tokens are random, stored hashed in SQLite, and sent in HttpOnly, SameSite cookies. This is a minimal starter app; use HTTPS and add operational protections before exposing a deployment to the public internet.

## Deploy on Render

The included `render.yaml` configures a Node web service and a 1 GB persistent disk for the SQLite database. Push this project to GitHub, then in Render choose **New → Blueprint** and connect the repository. The Blueprint uses Render's Starter plan and a persistent disk, which may incur charges. Review Render's displayed pricing before applying it. Keep the disk mounted at `/var/data`; changing this path without updating `NOTES_DB_PATH` can make the database non-persistent.
