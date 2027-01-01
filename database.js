const { DatabaseSync } = require('node:sqlite')
const path = require('node:path')

const db = new DatabaseSync(process.env.CAMPUS_DB || path.join(__dirname, 'campus.db'))

db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        role TEXT DEFAULT 'student'
    );
    CREATE TABLE IF NOT EXISTS catalogue (
        service_name TEXT PRIMARY KEY COLLATE NOCASE,
        description TEXT
    );
    CREATE TABLE IF NOT EXISTS requests (
        request_id TEXT PRIMARY KEY,
        user_id INTEGER REFERENCES users,
        name TEXT,
        email TEXT,
        department TEXT,
        location TEXT,
        category TEXT REFERENCES catalogue(service_name),
        description TEXT,
        status TEXT DEFAULT 'Submitted',
        team_id INTEGER REFERENCES users,
        admin_remarks TEXT,
        completion_remarks TEXT,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER REFERENCES users,
        expires INTEGER
    );
`)

const services = [
    ['Electrical', 'Lights, switches and power outlets'],
    ['Plumbing', 'Leaking taps, pipes and blocked drains'],
    ['Furniture', 'Desks, chairs and cabinets'],
    ['Cleaning', 'Spills, waste collection and washrooms'],
    ['Computers', 'Lab computers, printers and network issues'],
    ['Buildings', 'Doors, windows and classroom repairs']
]
const add = db.prepare('INSERT OR IGNORE INTO catalogue VALUES (?, ?)')
for (const service of services) add.run(...service)

if (require.main === module) {
    const [, , email, role] = process.argv
    if (!email || !['student', 'faculty', 'admin', 'maintenance', 'catalogue'].includes(role)) {
        throw Error('Usage: node database.js email role')
    }
    const account = db.prepare('SELECT id FROM users WHERE email=?').get(email.toLowerCase())
    if (!account) throw Error('Register the account on the portal first.')
    db.exec('BEGIN IMMEDIATE')
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(account.id)
    db.prepare('UPDATE users SET role=? WHERE id=?').run(role, account.id)
    db.exec('COMMIT')
    console.log(email, role)
}

module.exports = db
