const http = require('node:http')
const fs = require('node:fs')
const crypto = require('node:crypto')
const scrypt = require('node:util').promisify(crypto.scrypt)
const db = require('./database')

const files = {
    '/': 'index.html',
    '/index.html': 'index.html',
    '/script.js': 'script.js',
    '/style.css': 'style.css',
    '/logo.svg': 'logo.svg'
}
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' }
const ticketQuery = `SELECT r.*, u.name AS assigned_team FROM requests r
                                          LEFT JOIN users u ON r.team_id=u.id`
const lifetime = 8 * 3600
const roles = ['student', 'faculty', 'admin', 'catalogue', 'maintenance']
const emailPattern = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

function check(condition, message, status = 400) {
    if (!condition) throw Object.assign(new Error(message), { status })
}

async function readForm(req) {
    if (req.method === 'GET') return {}
    check(req.headers['content-type']?.split(';')[0] === 'application/json', 'Expected JSON')
    let raw = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
        raw += chunk
        check(raw.length <= 16000, 'Form too large')
    }
    let data
    try {
        data = JSON.parse(raw)
    } catch {
        check(false, 'Invalid JSON')
    }
    check(data && typeof data === 'object' && !Array.isArray(data), 'Invalid form')
    for (const [key, value] of Object.entries(data)) {
        check(typeof value === 'string' && value.length <= 3000, 'Invalid or oversized field')
        if (key !== 'password') data[key] = value.trim()
    }
    return data
}

async function api(req, res, url) {
    const token = req.headers.cookie?.match(/(?:^|; *)campus=([a-f0-9]{64})/)?.[1] || ''
    const body = await readForm(req)
    const user = db.prepare(`SELECT id,name,email,role FROM users JOIN sessions ON id=user_id
                                                      WHERE token=? AND expires>?`).get(token, Date.now())
    const email = body.email?.toLowerCase()
    const password = body.password
    const route = req.method + ' ' + url.pathname

    function allow(...roles) {
        check(user, 'Please sign in first.', 401)
        check(roles.includes(user.role), 'Access denied.', 403)
    }

    switch (route) {
        case 'GET /api/me':
            return user || null
        case 'POST /api/register': {
            check(body.name && emailPattern.test(email) && password?.trim().length >= 6,
                'Enter a name, a valid email and at least six password characters excluding outer spaces.')
            const salt = crypto.randomBytes(16).toString('hex')
            const hash = await scrypt(password, salt, 64)
            const result = db.prepare("INSERT OR IGNORE INTO users(name,email,password,role) VALUES (?,?,?,'student')")
                .run(body.name, email, salt + ':' + hash.toString('hex'))
            check(result.changes, 'Email already registered.', 409)
            return { message: 'Account created. Sign in to continue.' }
        }
        case 'POST /api/login': {
            const account = db.prepare('SELECT * FROM users WHERE email=?').get(email || '')
            const [salt, hash] = (account?.password || 'missing:').split(':')
            const key = await scrypt(password || '', salt, 64)
            check(account && crypto.timingSafeEqual(key, Buffer.from(hash, 'hex')), 'Invalid email or password.', 401)
            check(roles.includes(account.role), 'Account role unavailable. Contact the administrator.', 403)
            const session = crypto.randomBytes(32).toString('hex')
            db.prepare('DELETE FROM sessions WHERE token=? OR expires<=?').run(token, Date.now())
            db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(session, account.id, Date.now() + lifetime * 1000)
            res.setHeader('Set-Cookie', 'campus=' + session + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + lifetime)
            return { message: 'Signed in.' }
        }
        case 'POST /api/logout':
            db.prepare('DELETE FROM sessions WHERE token=?').run(token)
            res.setHeader('Set-Cookie', 'campus=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0')
            return { message: 'Signed out.' }
        case 'GET /api/catalogue':
            return db.prepare('SELECT * FROM catalogue ORDER BY service_name').all()
        case 'POST /api/catalogue':
            allow('admin', 'catalogue')
            check(body.service_name, 'Enter a service name.')
            check(db.prepare('INSERT OR IGNORE INTO catalogue VALUES (?,?)')
                .run(body.service_name, body.description || '').changes, 'Service already exists.', 409)
            return { message: 'Service added.' }
        case 'GET /api/teams':
            allow('admin')
            return db.prepare("SELECT id,name,email FROM users WHERE role='maintenance' ORDER BY name").all()
        case 'POST /api/requests': {
            allow(...roles)
            const { department, location, category, description } = body
            check(location && description, 'Enter a location and description.')
            const service = db.prepare('SELECT service_name FROM catalogue WHERE service_name=?').get(category || '')
            check(service, 'Choose a listed service.')
            const requestID = 'UNI-' + crypto.randomBytes(8).toString('hex').toUpperCase()
            db.prepare(`INSERT INTO requests(request_id,user_id,name,email,department,location,category,description)
                                    VALUES (?,?,?,?,?,?,?,?)`)
                .run(requestID, user.id, user.name, user.email, department || '', location, service.service_name, description)
            return { requestID }
        }
        case 'POST /api/requests/claim': {
            allow(...roles)
            const result = db.prepare(`UPDATE requests SET user_id=?
                WHERE request_id=? AND email=? AND user_id IS NULL`)
                .run(user.id, body.requestID?.toUpperCase() || '', user.email)
            return { linked: result.changes === 1 }
        }
        case 'GET /api/requests': {
            allow(...roles)
            const order = ' ORDER BY r.rowid DESC'
            if (user.role === 'student' || user.role === 'faculty') {
                return db.prepare(ticketQuery + ' WHERE user_id=?' + order).all(user.id)
            }
            if (user.role === 'maintenance') {
                return db.prepare(ticketQuery + ' WHERE team_id=? OR user_id=?' + order).all(user.id, user.id)
            }
            return db.prepare(ticketQuery + order).all()
        }
    }

    const track = route.match(/^GET \/api\/track\/([\w-]+)$/)
    if (track) {
        allow(...roles)
        const ticket = db.prepare(ticketQuery + ' WHERE request_id=? AND r.email=?')
            .get(track[1].toUpperCase(), (url.searchParams.get('email') || '').trim().toLowerCase())
        const canView = ticket && (
            ticket.user_id === user.id || (ticket.user_id === null && ticket.email === user.email) ||
            ['admin', 'catalogue'].includes(user.role) ||
            (user.role === 'maintenance' && ticket.team_id === user.id)
        )
        check(canView, 'Check your request ID and email.', 404)
        return ticket
    }

    const update = route.match(/^PUT \/api\/requests\/([\w-]+)\/(assign|status)$/)
    check(update, 'Page not found.', 404)
    allow('admin', 'maintenance', 'catalogue')
    const [, id, action] = update
    const ticket = db.prepare('SELECT * FROM requests WHERE request_id=?').get(id)
    check(ticket, 'Request not found.', 404)
    if (action === 'assign') {
        allow('admin')
        check(db.prepare("SELECT 1 FROM users WHERE id=? AND role='maintenance'").get(body.team_id || ''), 'Choose a maintenance account.')
        db.prepare(`UPDATE requests SET team_id=?, admin_remarks=?, status='Assigned',
                                completion_remarks=NULL WHERE request_id=?`).run(body.team_id, body.admin_remarks || '', id)
        return { message: 'Request assigned.' }
    }

    const { status } = body
    if (user.role === 'maintenance') {
        check(ticket.team_id === user.id, 'This request belongs to another team.', 403)
        check(['Assigned', 'In Progress'].includes(ticket.status) && ['In Progress', 'Completed'].includes(status), 'Invalid work update.')
    }
    if (user.role === 'catalogue') {
        check(status === 'Completed' && !['Rejected', 'Completed'].includes(ticket.status), 'Invalid completion.')
    }
    check(['Submitted', 'Approved', 'Assigned', 'In Progress', 'Completed', 'Rejected'].includes(status), 'Invalid status.')
    if (['Assigned', 'In Progress'].includes(status)) check(ticket.team_id, 'Assign a team first.')
    const team = ['Submitted', 'Approved', 'Rejected'].includes(status) ? null : ticket.team_id
    db.prepare('UPDATE requests SET status=?, team_id=?, completion_remarks=? WHERE request_id=?')
        .run(status, team, body.completion_remarks ?? ticket.completion_remarks, id)
    return { message: 'Request updated.' }
}

const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json')
    try {
        const url = new URL(req.url, 'http://localhost')
        if (req.method === 'GET' && Object.hasOwn(files, url.pathname)) {
            const file = files[url.pathname]
            const content = fs.readFileSync(__dirname + '/' + file)
            res.setHeader('Content-Type', types[file.split('.')[1]] + '; charset=utf-8')
            return res.end(content)
        }
        res.end(JSON.stringify(await api(req, res, url)))
    } catch (error) {
        if (!error.status) console.error(error)
        res.statusCode = error.status || 500
        res.end(JSON.stringify({ message: error.status ? error.message : 'Server error.' }))
    }
})

if (require.main === module) {
    const open = process.argv.includes('--open')
    const port = open ? 3000 : Number(process.env.PORT || 3000)

    function ready(port, existing = false) {
        const url = 'http://127.0.0.1:' + port
        console.log(existing ? 'Campus portal is already running at ' + url : 'Campus portal running at ' + url)
        if (open) require('node:child_process').execFile('explorer.exe', [url], () => {})
    }

    server.once('error', async error => {
        if (error.code !== 'EADDRINUSE') throw error
        try {
            const response = await fetch('http://127.0.0.1:' + port + '/api/catalogue', {
                redirect: 'error',
                signal: AbortSignal.timeout(3000)
            })
            const services = await response.json()
            if (response.ok && Array.isArray(services) && services[0]?.service_name) return ready(port, true)
        } catch (error) {
            console.error('Could not confirm the running portal:', error.message)
        }
        console.error('Port ' + port + ' is busy or the portal is not responding.')
        process.exitCode = 1
    })
    server.listen(port, '127.0.0.1', () => ready(server.address().port))
}
module.exports = server


////node database.js admin@example.com admin