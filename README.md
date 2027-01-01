# University Campus Management System

A local web portal for reporting and tracking campus maintenance requests. Students and faculty can report issues such as a leaking tap or a broken lab computer. Administrators assign tickets to maintenance staff, who record progress and completion.

## Run locally

Use Node.js 24, which includes the SQLite module this project uses. No npm packages are required.

```sh
git clone https://github.com/Kabin1234/university-campus-management-system.git
cd university-campus-management-system
node server.js
```

Open [the campus portal](http://127.0.0.1:3000) and register an account. On Windows, `node server.js --open` also opens the portal in your browser. Press Ctrl+C in the terminal to stop the server.

On first launch, the app creates `campus.db` and adds six service categories covering buildings, cleaning, computers, electrical work, furniture and plumbing.

## Try a maintenance request

1. Register three accounts for a student, an administrator and a maintenance worker. Every new account starts as a student.
2. In a second terminal, run these commands from the project folder. Replace the example addresses with the ones you registered.

   ```sh
   node database.js admin@example.com admin
   node database.js repairs@example.com maintenance
   ```

3. Sign in as the student, submit a request and save its ticket ID.
4. Sign in as the administrator and assign the ticket to the maintenance account.
5. Sign in as the maintenance worker, mark the ticket **In Progress**, then **Completed**. Sign back in as the student to check the result.

Changing a role signs that account out of all sessions. The role command accepts `student`, `faculty`, `admin`, `maintenance` and `catalogue`. Catalogue staff can add services and mark eligible requests complete.

## Local configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port for the local server. The Windows `--open` option always uses 3000. |
| `CAMPUS_DB` | `campus.db` in the project folder | SQLite file used by the server and role command. Set the same path in both terminals. |

The server listens on `127.0.0.1`. Keep the database private because it contains account details, password hashes, sessions and maintenance records. Git ignores local database files and PDFs.
