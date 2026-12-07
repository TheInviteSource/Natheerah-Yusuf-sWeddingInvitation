(() => {
  const opening = document.querySelector('#opening');
  const invitation = document.querySelector('#invitation');
  const openButton = document.querySelector('#openInvitation');
  const promptButton = document.querySelector('#tapPrompt');
  const reopenButton = document.querySelector('#reopen');
  const detailCards = [...document.querySelectorAll('.detail-card')];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  window.scrollTo(0, 0);
  let state = 'sealed';
  let revealObserver;
  let spriteTimers = [];
  let openTimers = [];

  function clearOpenTimers() {
    openTimers.forEach(window.clearTimeout);
    openTimers = [];
  }

  function playEnvelopeFrames(frames, interval) {
    spriteTimers.forEach(window.clearTimeout);
    spriteTimers = [];
    const sprite = opening.querySelector('.envelope-sequence');
    if (interval === 0) {
      sprite.style.backgroundPosition = `${frames[frames.length - 1] * 20}% 0`;
      return;
    }
    frames.forEach((frame, index) => {
      spriteTimers.push(window.setTimeout(() => {
        sprite.style.backgroundPosition = `${frame * 20}% 0`;
      }, index * interval));
    });
  }

  function revealDetailsOnScroll() {
    revealObserver?.disconnect();
    if (!('IntersectionObserver' in window)) {
      detailCards.forEach((card) => card.classList.add('is-revealed'));
      return;
    }
    revealObserver = new IntersectionObserver((entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-revealed');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -7% 0px' });
    detailCards.forEach((card) => revealObserver.observe(card));
  }

  function openInvitation() {
    if (state !== 'sealed') return;
    clearOpenTimers();
    spriteTimers.forEach(window.clearTimeout);
    opening.classList.remove('is-closing', 'is-opening', 'is-open', 'card-rising');
    const sprite = opening.querySelector('.envelope-sequence');
    sprite.style.backgroundPosition = '0 0';
    void sprite.offsetWidth;
    state = 'opening';
    openButton.disabled = true;
    openButton.setAttribute('aria-expanded', 'true');
    opening.classList.add('is-opening');
    playEnvelopeFrames([0, 1, 2, 3], reducedMotion.matches ? 0 : 220);
    openTimers.push(window.setTimeout(() => opening.classList.add('card-rising'), reducedMotion.matches ? 0 : 650));
    openTimers.push(window.setTimeout(() => {
      opening.classList.add('is-open');
      invitation.inert = false;
      invitation.classList.add('is-visible');
      revealDetailsOnScroll();
      state = 'open';
      openTimers.push(window.setTimeout(() => {
        invitation.scrollIntoView({ behavior: reducedMotion.matches ? 'instant' : 'smooth', block: 'start' });
        const heading = invitation.querySelector('h1');
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }, reducedMotion.matches ? 0 : 350));
    }, reducedMotion.matches ? 0 : 950));
  }

  openButton.addEventListener('click', openInvitation);
  promptButton.addEventListener('click', openInvitation);

  reopenButton.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    // Reinitialize the envelope and page together so no stale animation,
    // focus, scroll position, or open-state class can carry into a replay.
    const pageUrl = window.location.href.split(/[?#]/, 1)[0];
    window.location.replace(`${pageUrl}?restart=${Date.now()}`);
  });
})();
