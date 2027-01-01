const byId = id => document.getElementById(id)
const menuButton = byId('menuButton')
const navigation = byId('navigation')
let user
let afterLogin = 'dashboard'
let selectedService = ''

function setMenu(open) {
    menuButton.setAttribute('aria-expanded', String(open))
    menuButton.textContent = open ? 'Close menu' : 'Menu'
}

menuButton.onclick = () => setMenu(menuButton.getAttribute('aria-expanded') !== 'true')
navigation.addEventListener('click', event => {
    if (event.target.closest('button')) setMenu(false)
})
document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menuButton.offsetWidth && menuButton.getAttribute('aria-expanded') === 'true') {
        setMenu(false)
        menuButton.focus()
    }
})

async function api(path, data, method = 'POST') {
    const options = data ? {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
    } : {}
    const response = await fetch('/api/' + path, options)
    if (!response.headers.get('content-type')?.includes('application/json')) {
        throw Error('Open the portal at http://127.0.0.1:3000 using node server.js.')
    }
    const result = await response.json()
    if (response.status === 401 && user && path !== 'login') {
        location.reload()
        throw Error('Please sign in again.')
    }
    if (!response.ok) throw Error(result.message)
    return result
}

function notice(message = '') {
    byId('notice').textContent = message
    if (message) window.scrollTo(0, 0)
}

function element(tag, text = '') {
    const node = document.createElement(tag)
    node.textContent = text
    return node
}

function submit(form, handler) {
    form.onsubmit = async event => {
        event.preventDefault()
        const button = form.querySelector('button')
        button.disabled = true
        notice()
        try {
            await handler(Object.fromEntries(new FormData(form)))
        } catch (error) {
            notice(error.message)
        } finally {
            button.disabled = false
        }
    }
}

async function loadServices() {
    const services = await api('catalogue')
    const select = byId('category')
    const previous = select.value
    const list = byId('services')
    list.replaceChildren()
    select.replaceChildren(new Option('Choose a service', ''))
    byId('catalogueList').replaceChildren()
    for (const { service_name, description } of services) {
        list.append(element('li', service_name))
        select.add(new Option(service_name))
        const item = element('div')
        item.className = 'card'
        const button = element('button', 'Submit Request')
        button.onclick = () => {
            selectedService = service_name
            select.value = service_name
            showPage('request')
        }
        item.append(element('h3', service_name), element('p', description), button)
        byId('catalogueList').append(item)
    }
    select.value = selectedService || previous
    selectedService = ''
}

function showPage(page) {
    if (location.hash === '#' + page) return renderPage()
    location.hash = page
}

async function renderPage() {
    setMenu(false)
    let page = location.hash.slice(1)
    if (!byId(page)?.matches('main > section')) page = 'home'
    if (!user && ['request', 'track', 'dashboard'].includes(page)) {
        afterLogin = page
        byId('loginMessage').textContent = 'Please sign in to continue.'
        page = 'login'
    }
    if (user && ['login', 'register'].includes(page)) page = 'dashboard'
    for (const section of document.querySelectorAll('.page')) {
        section.style.display = section.id === page ? 'block' : 'none'
    }
    notice()
    window.scrollTo(0, 0)
    try {
        if (['dashboard', 'catalogue', 'request', 'track'].includes(page)) {
            const current = await api('me')
            if (current?.id !== user?.id) return location.reload()
            user = current
        }
        byId('addCatalogue').hidden = !['catalogue', 'admin'].includes(user?.role)
        if (page === 'dashboard') await dashboard()
        if (['home', 'request', 'catalogue'].includes(page)) await loadServices()
    } catch (error) {
        if (page === 'dashboard') byId('dashboardContent').replaceChildren()
        notice(error.message)
    }
}

submit(byId('registerForm'), async data => {
    await api('register', data)
    byId('registerForm').reset()
    byId('loginForm').elements.email.value = data.email
    byId('loginMessage').textContent = 'Account created. Sign in to continue.'
    showPage('login')
})

submit(byId('loginForm'), async data => {
    await api('login', data)
    byId('loginForm').reset()
    await loadAccount()
    await showPage(afterLogin)
})

async function logout() {
    try {
        await api('logout', {})
        sessionStorage.removeItem('guestTickets')
        location.replace('#home')
        location.reload()
    } catch (error) {
        notice(error.message)
    }
}

function guestTickets() {
    try {
        const tickets = JSON.parse(sessionStorage.getItem('guestTickets') || '[]')
        return Array.isArray(tickets) ? tickets.filter(t => t?.requestID && t.email) : []
    } catch {
        return []
    }
}

function trackTicket(requestID, email) {
    const id = encodeURIComponent(requestID.trim())
    return api('track/' + id + '?' + new URLSearchParams({ email }))
}

submit(byId('requestForm'), async data => {
    byId('requestMessage').replaceChildren()
    const { requestID } = await api('requests', data)
    byId('requestForm').reset()
    fillContact()
    const track = byId('trackForm').elements
    track.requestID.value = requestID
    track.email.value = data.email
    byId('trackResult').replaceChildren()
    const link = element('a', 'View on dashboard')
    link.href = '#dashboard'
    byId('requestMessage').replaceChildren(element('h3', 'Submitted. Save your ID: ' + requestID), link)
    link.focus()
})

submit(byId('trackForm'), async data => {
    const result = byId('trackResult')
    result.replaceChildren()
    const ticket = await trackTicket(data.requestID, data.email)
    result.append(ticketCard(ticket))
    if (user && !ticket.user_id && ticket.email === user.email) {
        const add = element('button', 'Add to my dashboard')
        add.onclick = async () => {
            try {
                const result = await api('requests/claim', { requestID: ticket.request_id })
                if (!result.linked) throw Error('Could not link this ticket. Track it again to refresh.')
                showPage('dashboard')
            } catch (error) {
                notice(error.message)
            }
        }
        result.append(add)
    }
})

submit(byId('catalogueForm'), async data => {
    await api('catalogue', data)
    byId('catalogueForm').reset()
    await loadServices()
    notice('Service added.')
})

function ticketCard(ticket) {
    const card = element('article')
    card.className = 'card'
    const status = element('strong', ticket.status)
    status.className = 'status'
    card.append(status, element('h3', ticket.category + ' - ' + ticket.location),
        element('small', ticket.request_id + ' - ' + new Date(ticket.created_at.replace(' ', 'T') + 'Z').toLocaleString()),
        element('p', ticket.description),
        element('p', [ticket.name, ticket.email, ticket.department].filter(Boolean).join(' - ')),
        element('p', 'Team: ' + (ticket.assigned_team || 'Unassigned')))
    if (ticket.admin_remarks) card.append(element('p', 'Admin: ' + ticket.admin_remarks))
    if (ticket.completion_remarks) card.append(element('p', 'Work notes: ' + ticket.completion_remarks))
    return card
}

function controls(ticket, action, choices, note, buttonText) {
    const assigning = action === 'assign'
    const form = element('form')
    const select = element('select')
    select.name = assigning ? 'team_id' : 'status'
    select.required = true
    if (assigning) select.add(new Option('Select team', ''))
    select.setAttribute('aria-label', assigning ? 'Maintenance team' : 'Request status')
    for (const [label, value] of choices) select.add(new Option(label, value))
    const current = assigning ? ticket.team_id : ticket.status
    if (choices.some(([, value]) => value === current)) select.value = current
    const input = element('input')
    input.name = note
    input.value = ticket[note] || ''
    input.placeholder = assigning ? 'Assignment instructions' : 'Work notes visible to requester'
    input.setAttribute('aria-label', input.placeholder)
    form.append(select, input, element('button', buttonText))
    submit(form, async data => {
        const result = await api('requests/' + ticket.request_id + '/' + action, data, 'PUT')
        await dashboard()
        notice(result.message)
    })
    return form
}

async function dashboard() {
    const content = byId('dashboardContent')
    content.textContent = 'Loading requests...'
    const saved = guestTickets()
    const role = user.role
    byId('userInfo').textContent = user.name + ' - ' + role
    for (const ticket of saved) {
        if (ticket.email === user.email) await api('requests/claim', ticket)
    }
    sessionStorage.removeItem('guestTickets')
    const tickets = await api('requests')
    const teams = role === 'admin' ? await api('teams') : []
    content.replaceChildren()
    if (role === 'admin' && !teams.length) content.append(element('p', 'No maintenance accounts available for assignment.'))
    if (!tickets.length) content.append(element('p', 'No requests yet.'))
    for (const ticket of tickets) {
        const card = ticketCard(ticket)
        if (teams.length) {
            const options = teams.map(team => [team.name + ' - ' + team.email, team.id])
            card.append(controls(ticket, 'assign', options, 'admin_remarks', 'Assign team'))
        }
        let statuses = []
        if (role === 'admin') {
            statuses = ['Submitted', 'Approved']
            if (ticket.team_id) statuses.push('Assigned', 'In Progress')
            statuses.push('Completed', 'Rejected')
        }
        const active = ['Assigned', 'In Progress'].includes(ticket.status)
        if (role === 'maintenance' && ticket.team_id === user.id && active) {
            statuses = ['In Progress', 'Completed']
        }
        if (role === 'catalogue' && !['Rejected', 'Completed'].includes(ticket.status)) {
            statuses = ['Completed']
        }
        if (statuses.length) card.append(controls(ticket, 'status', statuses.map(s => [s, s]), 'completion_remarks', 'Update status'))
        content.append(card)
    }
}

function fillContact() {
    if (!user) return
    for (const field of ['name', 'email']) {
        const input = byId('requestForm').elements[field]
        input.value = user[field]
        input.readOnly = true
    }
}

async function loadAccount() {
    user = await api('me')
    byId('logoutButton').hidden = !user
    byId('loginButton').hidden = Boolean(user)
    byId('registerButton').hidden = Boolean(user)
    byId('home').querySelector('p:last-child').hidden = Boolean(user)
    if (user) {
        byId('dashboard').querySelector('h2').textContent =
            user.role === 'admin' ? 'Admin Dashboard' : user.role === 'student' ? 'Student Dashboard' : 'Staff Dashboard'
        fillContact()
    }
}

async function start() {
    const localPreview = ['localhost', '127.0.0.1'].includes(location.hostname)
        && /^55\d\d$/.test(location.port)
    if (location.protocol === 'file:' || localPreview) {
        location.replace('http://127.0.0.1:3000/' + location.hash)
        return
    }
    await loadAccount()
    window.onhashchange = renderPage
    await renderPage()
}

start().catch(error => notice('Start the portal with node server.js and open http://127.0.0.1:3000. ' + error.message))
