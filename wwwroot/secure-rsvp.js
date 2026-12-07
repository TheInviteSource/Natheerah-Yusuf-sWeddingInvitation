import { rsvpApi, rsvpApiReady } from "./rsvp-api.js?v=5";

(() => {
  const guestNameForm = document.querySelector('#guestNameForm');
  const guestNameInput = document.querySelector('#guestName');
  const inviteStatus = document.querySelector('#inviteStatus');
  const rsvpForm = document.querySelector('#rsvpForm');
  const rsvpStatus = document.querySelector('#rsvpStatus');
  const guestIdentity = document.querySelector('#guestIdentity');
  const attendanceInput = document.querySelector('#attendance');
  const attendeeNameSlots = document.querySelector('#attendeeNameSlots');
  const addAttendeeNameButton = document.querySelector('#addAttendeeName');
  const deadlineMessage = document.querySelector('#deadlineMessage');
  const deadlineCountdown = document.querySelector('#deadlineCountdown');
  const venueLocked = document.querySelector('#venueLocked');
  const venueRevealed = document.querySelector('#venueRevealed');
  const venueStatus = document.querySelector('#venueStatus');
  const venueDetails = document.querySelector('#venueDetails');
  const changeInvitationButton = document.querySelector('#changeInvitation');
  const cancelRsvpButton = document.querySelector('#cancelRsvp');
  let activeGuest = null;
  let guestToken = null;
  let partyLimit = 1;

  function getAttendeeNames() {
    return [...attendeeNameSlots.querySelectorAll('input')].map((input) => input.value.trim()).filter(Boolean);
  }

  function getAttendeeValues() {
    return [...attendeeNameSlots.querySelectorAll('input')].map((input) => input.value.trim());
  }

  function renderAttendeeNameSlots(names = ['']) {
    attendeeNameSlots.replaceChildren();
    names.slice(0, partyLimit).forEach((name, index) => {
      const row = document.createElement('div');
      row.className = 'attendee-name-row';
      const input = document.createElement('input');
      input.type = 'text';
      input.name = 'attendeeNames[]';
      input.maxLength = 80;
      input.autocomplete = 'name';
      input.required = true;
      input.value = name;
      input.placeholder = `Guest ${index + 1} full name`;
      input.setAttribute('aria-label', `Guest ${index + 1} full name`);
      row.append(input);
      if (names.length > 1) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove-attendee-button';
        remove.textContent = 'REMOVE';
        remove.setAttribute('aria-label', `Remove guest ${index + 1}`);
        remove.addEventListener('click', () => renderAttendeeNameSlots(getAttendeeValues().filter((_, itemIndex) => itemIndex !== index)));
        row.append(remove);
      }
      attendeeNameSlots.append(row);
    });
    attendeeNameSlots.hidden = attendanceInput.value === 'no';
    addAttendeeNameButton.hidden = attendanceInput.value === 'no' || names.length >= partyLimit;
    attendeeNameSlots.querySelectorAll('input').forEach((input) => {
      input.disabled = attendanceInput.value === 'no';
      input.required = attendanceInput.value !== 'no';
    });
    addAttendeeNameButton.disabled = attendanceInput.value === 'no';
  }

  function setStatus(element, message, type = '') {
    element.textContent = message;
    element.dataset.state = type;
  }

  function renderWeddingCountdown() {
    const target = new Date('2027-01-30T00:00:00+02:00').getTime();
    const fields = [document.querySelector('#weddingDays'), document.querySelector('#weddingHours'), document.querySelector('#weddingMinutes'), document.querySelector('#weddingSeconds')];
    const message = document.querySelector('#weddingCountdownMessage');
    const update = () => {
      const remaining = target - Date.now();
      if (remaining <= 0) {
        fields.forEach((field) => { field.textContent = '0'; });
        message.textContent = remaining > -86400000 ? 'Today is the day! We can’t wait to celebrate with you.' : 'With love and thanks for celebrating with us.';
        return;
      }
      const values = [Math.floor(remaining / 86400000), Math.floor((remaining % 86400000) / 3600000), Math.floor((remaining % 3600000) / 60000), Math.floor((remaining % 60000) / 1000)];
      fields.forEach((field, index) => { field.textContent = String(values[index]).padStart(index ? 2 : 1, '0'); });
    };
    update();
    window.setInterval(update, 1000);
  }
  renderWeddingCountdown();

  function renderDeadline(settings) {
    const deadline = Number(settings.deadlineAt);
    if (!Number.isFinite(deadline) || deadline <= 0) {
      deadlineMessage.textContent = 'RSVP closing date to be announced.';
      deadlineCountdown.hidden = true;
      return;
    }
    const zone = settings.timeZone || 'Africa/Johannesburg';
    const formatted = new Intl.DateTimeFormat('en-ZA', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone }).format(new Date(deadline));
    deadlineMessage.textContent = `Kindly reply by ${formatted} (${zone === 'Africa/Johannesburg' ? 'Cape Town time (SAST)' : zone}).`;
    deadlineCountdown.hidden = false;
    const update = () => {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        deadlineCountdown.textContent = 'RSVPs are now closed.';
        if (!activeGuest?.rsvp) setStatus(rsvpStatus, 'The RSVP deadline has passed. Please contact Nuraan or Shifaa if you need help.', 'closed');
        return;
      }
      const days = Math.floor(remaining / 86400000);
      const hours = Math.floor((remaining % 86400000) / 3600000);
      const minutes = Math.floor((remaining % 3600000) / 60000);
      const seconds = Math.floor((remaining % 60000) / 1000);
      deadlineCountdown.textContent = `${days} days · ${hours} hours · ${minutes} minutes · ${seconds} seconds remaining`;
    };
    update();
    window.clearInterval(renderDeadline.timer);
    renderDeadline.timer = window.setInterval(update, 1000);
  }

  function renderGuestState(result) {
    activeGuest = result;
    guestNameForm.hidden = true;
    rsvpForm.hidden = false;
    guestIdentity.textContent = `Invitation confirmed for ${result.guest.name}. You may bring up to ${result.guest.partyLimit} ${result.guest.partyLimit === 1 ? 'person' : 'people'}, including yourself.`;
    attendanceInput.value = result.rsvp?.attendance || '';
    partyLimit = result.guest.partyLimit;
    const savedNames = (result.rsvp?.attendeeNames || '').split('\n').map((name) => name.trim()).filter(Boolean);
    renderAttendeeNameSlots(savedNames.length ? savedNames : [result.guest.name]);
    const attendeeHint = document.querySelector('#attendeeHint');
    attendeeHint.textContent = `Your invitation allows up to ${result.guest.partyLimit} ${result.guest.partyLimit === 1 ? 'person' : 'people'} total, including yourself. Add one name in each box.`;
    const isClosed = result.closed === true;
    rsvpForm.querySelectorAll('input,select,textarea,button[type="submit"]').forEach((control) => { control.disabled = isClosed; });
    attendeeNameSlots.querySelectorAll('.remove-attendee-button').forEach((button) => { button.disabled = isClosed; });
    cancelRsvpButton.hidden = result.rsvp?.attendance !== 'yes';
    cancelRsvpButton.disabled = isClosed;
    const declining = attendanceInput.value === 'no';
    attendeeNameSlots.querySelectorAll('input').forEach((input) => { input.disabled = isClosed || declining; input.required = !declining; });
    addAttendeeNameButton.disabled = isClosed || declining;
    setStatus(rsvpStatus, isClosed ? 'The deadline has passed. Your saved reply is still available below.' : result.rsvp ? 'Your response is saved. You can update it before the deadline.' : 'Your reply has not been saved yet.', isClosed ? 'closed' : '');
    if (isClosed && !result.rsvp) setStatus(rsvpStatus, 'The RSVP deadline has passed. Please contact Nuraan or Shifaa if you need help.', 'closed');
    revealVenueForGuest();
  }

  function renderVenueEvent(title, event) {
    const section = document.createElement('section');
    section.className = 'revealed-event';
    const heading = document.createElement('h3');
    heading.textContent = title;
    section.append(heading);
    if (event.name) { const name = document.createElement('p'); name.textContent = event.name; section.append(name); }
    if (event.address) { const address = document.createElement('p'); address.textContent = event.address; section.append(address); }
    if (event.mapUrl && /^https:\/\//i.test(event.mapUrl)) {
      const map = document.createElement('a'); map.className = 'outline-button'; map.href = event.mapUrl; map.target = '_blank'; map.rel = 'noreferrer'; map.textContent = 'OPEN MAP ↗'; section.append(map);
    }
    if (event.directions) { const directions = document.createElement('p'); directions.className = 'private-directions'; directions.textContent = event.directions; section.append(directions); }
    return section;
  }

  function clearVenueSummaries() {
    document.querySelectorAll('[data-venue-slot]').forEach((slot) => {
      slot.replaceChildren(document.createTextNode(slot.dataset.lockedText || 'Venue details revealed after RSVP'));
    });
  }

  function revealVenueSummaries(venue) {
    document.querySelectorAll('[data-venue-slot]').forEach((slot) => {
      const event = venue[slot.dataset.venueSlot] || {};
      slot.replaceChildren(document.createTextNode(event.name || 'Venue details are unavailable.'));
      if (event.mapUrl && /^https:\/\//i.test(event.mapUrl)) {
        slot.append(document.createTextNode(' · '));
        const map = document.createElement('a');
        map.className = 'venue-summary-map';
        map.href = event.mapUrl;
        map.target = '_blank';
        map.rel = 'noreferrer';
        map.textContent = 'OPEN MAP ↗';
        slot.append(map);
      }
    });
  }

  async function revealVenueForGuest() {
    clearVenueSummaries();
    venueLocked.hidden = false;
    venueRevealed.hidden = true;
    venueDetails.replaceChildren();
    if (!activeGuest?.rsvp) return;
    try {
      const venue = await rsvpApi.getPrivateVenue(guestToken);
      venueDetails.append(renderVenueEvent('Nikkah · 10:00 AM', venue.nikkah || {}));
      venueDetails.append(renderVenueEvent('Reception · 12:30 PM', venue.reception || {}));
      if (venue.arrivalInstructions) { const arrival = document.createElement('p'); arrival.className = 'arrival-instructions'; arrival.textContent = venue.arrivalInstructions; venueDetails.append(arrival); }
      revealVenueSummaries(venue);
      venueLocked.hidden = true;
      venueRevealed.hidden = false;
      setStatus(venueStatus, 'Your private venue details are unlocked.', 'success');
    } catch (error) {
      venueLocked.querySelector('p').textContent = error.code === 'permission-denied'
        ? 'Venue details are available to guests whose attendance is confirmed.'
        : error.code === 'failed-precondition'
          ? 'Save your RSVP to reveal the venue.'
          : error.message || 'Venue details are not available yet.';
    }
  }

  async function initialize() {
    if (!rsvpApiReady) {
      setStatus(inviteStatus, 'The RSVP service is not connected. You can still try your name; the page will show an error if it cannot reach the service.', 'error');
      return;
    }
    guestNameForm.querySelector('button[type="submit"]').disabled = false;
    setStatus(inviteStatus, 'Enter the name shown on your invitation.');
    try { renderDeadline(await rsvpApi.getPublicSettings()); }
    catch (error) { setStatus(inviteStatus, `${error.message || 'The RSVP service is unavailable.'} You can retry by entering your name and pressing Continue.`, 'error'); }
  }

  guestNameForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = guestNameForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    setStatus(inviteStatus, 'Checking the name against the invitation list…');
    try {
      const result = await rsvpApi.verifyGuestName({ name: guestNameInput.value });
      guestToken = result.token;
      renderGuestState(result);
      setStatus(inviteStatus, 'Invitation verified.', 'success');
    } catch (error) {
      setStatus(inviteStatus, error.message || 'We could not match that name to an invitation.', 'error');
      submit.disabled = false;
    }
  });

  attendanceInput.addEventListener('change', () => {
    const declining = attendanceInput.value === 'no';
    if (declining) renderAttendeeNameSlots(['']);
    else renderAttendeeNameSlots([activeGuest?.guest?.name || '']);
  });

  addAttendeeNameButton.addEventListener('click', () => {
    const values = getAttendeeValues();
    if (values.length < partyLimit) renderAttendeeNameSlots([...values, '']);
    attendeeNameSlots.querySelector('input:last-of-type')?.focus();
  });

  rsvpForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = rsvpForm.querySelector('button[type="submit"]');
    submit.disabled = true;
    setStatus(rsvpStatus, 'Saving your RSVP securely…');
    try {
      const names = getAttendeeNames();
      if (attendanceInput.value === 'yes' && (names.length < 1 || names.length > partyLimit)) {
        throw new Error(`Enter between 1 and ${partyLimit} attendee names, including yourself.`);
      }
      const result = await rsvpApi.submitRsvp({ attendance: attendanceInput.value, attendeeNames: names.join('\n') }, guestToken);
      renderGuestState(await rsvpApi.getGuestState(guestToken));
      setStatus(rsvpStatus, result.saved ? 'Your RSVP has been saved successfully. Thank you!' : (result.message || 'Your RSVP could not be confirmed as saved.'), result.saved ? 'success' : 'error');
    } catch (error) {
      const message = error.message || 'We could not save your RSVP. Please try again.';
      setStatus(rsvpStatus, message.includes('attendee(s)')
        ? 'Your reply was not saved: the server is still running the old RSVP version. In Visual Studio, stop the app, choose Build → Rebuild Solution, start it again, then refresh this page.'
        : message, 'error');
      submit.disabled = false;
    }
  });

  cancelRsvpButton.addEventListener('click', async () => {
    if (!guestToken || !activeGuest?.rsvp || activeGuest.rsvp.attendance !== 'yes') return;
    if (!window.confirm('Cancel your reception RSVP? Your household will be marked as not attending.')) return;
    cancelRsvpButton.disabled = true;
    setStatus(rsvpStatus, 'Cancelling your RSVP…');
    try {
      await rsvpApi.submitRsvp({ attendance: 'no', attendeeNames: '' }, guestToken);
      renderGuestState(await rsvpApi.getGuestState(guestToken));
      setStatus(rsvpStatus, 'Your RSVP has been cancelled. You can submit a new reply before the deadline.', 'success');
    } catch (error) {
      setStatus(rsvpStatus, error.message || 'We could not cancel your RSVP. Please try again.', 'error');
      cancelRsvpButton.disabled = false;
    }
  });

  changeInvitationButton.addEventListener('click', () => {
    guestToken = null;
    activeGuest = null;
    guestNameInput.value = '';
    guestNameForm.hidden = false;
    guestNameForm.querySelector('button[type="submit"]').disabled = false;
    rsvpForm.hidden = true;
    venueLocked.hidden = false;
    venueRevealed.hidden = true;
    clearVenueSummaries();
    venueLocked.querySelector('p').textContent = 'A little secret garden awaits... Confirm your attendance to reveal the venue.';
    setStatus(inviteStatus, 'Enter the name shown on your invitation.');
  });

  window.rsvpModuleReady = true;
  initialize();
})();
