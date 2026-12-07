import { rsvpApi, rsvpApiReady } from "./rsvp-api.js";

const login = document.querySelector('#hostLogin');
const panel = document.querySelector('#hostPanel');
const loginStatus = document.querySelector('#hostLoginStatus');
const listStatus = document.querySelector('#hostListStatus');
const signIn = document.querySelector('#hostSignIn');
const loginForm = document.querySelector('#hostLoginForm');
const hostPassword = document.querySelector('#hostPassword');
const hostName = document.querySelector('#hostName');
const signOutButton = document.querySelector('#hostSignOut');
const rows = document.querySelector('#hostGuestRows');
const summary = document.querySelector('#hostStats');
const empty = document.querySelector('#hostEmpty');
let hostToken = null;

function setStatus(element, message, state = '') {
  element.textContent = message;
  element.dataset.state = state;
}

function addCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value || '—';
  row.append(cell);
}

function formatTime(timestamp) {
  if (!timestamp) return '—';
  return new Intl.DateTimeFormat('en-ZA', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Johannesburg' }).format(new Date(timestamp));
}

function renderSummary(guests) {
  const accepted = guests.filter((guest) => guest.invitationActive !== false && guest.status === 'accepted');
  const declined = guests.filter((guest) => guest.invitationActive !== false && guest.status === 'declined');
  const totalPeople = accepted.reduce((sum, guest) => sum + (Number(guest.partyCount) || 0), 0);
  const reviewCount = guests.filter((guest) => guest.invitationActive === false).length;
  const items = [['Accepted households', accepted.length], ['Declined households', declined.length], ['People attending', totalPeople]];
  if (reviewCount) items.push(['Old invitations to review', reviewCount]);
  summary.replaceChildren(...items.map(([label, amount]) => {
    const card = document.createElement('div'); card.className = 'stat-card';
    const value = document.createElement('strong'); value.textContent = String(amount);
    const caption = document.createElement('span'); caption.textContent = label;
    card.append(value, caption); return card;
  }));
}

function renderGuests(guests) {
  rows.replaceChildren(...guests.map((guest) => {
    const row = document.createElement('tr');
    addCell(row, guest.name);
    const response = document.createElement('td');
    const badge = document.createElement('span'); badge.className = `status-pill ${guest.invitationActive === false ? 'review' : guest.status}`; badge.textContent = guest.invitationActive === false ? 'review needed' : guest.status;
    response.append(badge); row.append(response);
    const attendees = (guest.attendeeNames || '').split('\n').filter(Boolean).join(', ');
    addCell(row, guest.invitationActive === false ? (attendees || 'Previous RSVP retained; check with this guest') : guest.status === 'accepted' ? (attendees || `${guest.partyCount} attending`) : 'Declined');
    addCell(row, formatTime(guest.updatedAt));
    return row;
  }));
  empty.hidden = guests.length > 0;
}

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!rsvpApiReady) { setStatus(loginStatus, 'The private RSVP service has not been connected yet.', 'error'); return; }
  const name = hostName.value;
  const password = hostPassword.value;
  if (!name || !password) { setStatus(loginStatus, 'Choose your name and enter the host password.', 'error'); return; }
  signIn.disabled = true;
  setStatus(loginStatus, 'Checking host access…');
  try {
    const access = await rsvpApi.hostLogin({ name, password });
    hostToken = access.token;
    const result = await rsvpApi.getHostResponses(hostToken);
    const responded = result.guests || [];
    renderSummary(responded);
    renderGuests(responded);
    document.querySelector('#hostAccount').textContent = `Welcome, ${name}`;
    login.hidden = true;
    panel.hidden = false;
    setStatus(listStatus, `${responded.length} household${responded.length === 1 ? '' : 's'} have replied.`, 'success');
    hostPassword.value = '';
  } catch (error) {
    hostToken = null;
    setStatus(loginStatus, error.message || 'Host access could not be verified.', 'error');
  } finally { signIn.disabled = false; }
});

signOutButton.addEventListener('click', () => {
  hostToken = null;
  panel.hidden = true;
  login.hidden = false;
  hostPassword.value = '';
  rows.replaceChildren();
  summary.replaceChildren();
  empty.hidden = true;
  hostName.value = '';
  setStatus(loginStatus, 'The host page is locked.');
});

if (!rsvpApiReady) setStatus(loginStatus, 'Host access will be available after the RSVP service is connected.', 'error');
