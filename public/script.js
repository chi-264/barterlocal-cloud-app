const appMain = document.getElementById('appMain');
const toast = document.getElementById('toast');
let supabaseClient = null;
let authSession = null;
let currentView = 'home';
let listings = [];
let pendingSignupEmail = '';

const demoListings = [
  { id: 'demo-1', title: 'Mountain Bicycle', description: 'Well-maintained bicycle ready for local trips.', desired_exchange: 'Laptop or bicycle accessories', barangay: 'Kauswagan', status: 'Available', condition: 'Good', owner_id: 'demo', latitude: 8.4869, longitude: 124.6468, listing_images: [{ image_url: 'https://images.unsplash.com/photo-1571068316344-75bc76f77890?auto=format&fit=crop&w=700&q=88' }] },
  { id: 'demo-2', title: 'Mirrorless Camera Lens', description: '50mm prime lens in excellent condition.', desired_exchange: 'Action camera or tripod', barangay: 'Cogon', status: 'Available', condition: 'Like New', owner_id: 'demo', latitude: 8.4802, longitude: 124.6511, listing_images: [{ image_url: 'https://images.unsplash.com/photo-1616423640778-28d1b53229bd?auto=format&fit=crop&w=700&q=88' }] },
  { id: 'demo-3', title: 'Acoustic Guitar', description: 'Beginner acoustic guitar with a soft carry case.', desired_exchange: 'Keyboard or music lessons', barangay: 'Nazareth', status: 'Available', condition: 'Good', owner_id: 'demo', latitude: 8.4777, longitude: 124.6428, listing_images: [{ image_url: 'https://images.unsplash.com/photo-1510915361894-db8b60106cb1?auto=format&fit=crop&w=700&q=88' }] },
  { id: 'demo-4', title: 'Indoor Plant Bundle', description: 'Three healthy indoor plants and ceramic pots.', desired_exchange: 'Books or ceramic pots', barangay: 'Bulua', status: 'Available', condition: 'New', owner_id: 'demo', latitude: 8.5021, longitude: 124.6279, listing_images: [{ image_url: 'https://images.unsplash.com/photo-1485955900006-10f4d324d411?auto=format&fit=crop&w=700&q=88' }] }
];

let toastTimer;
function showToast(message, type = 'info') {
  const titles = { success: 'Success', error: 'Something went wrong', info: 'Notice' };
  const icons = { success: '✓', error: '!', info: 'i' };
  const normalizedType = Object.hasOwn(titles, type) ? type : 'info';
  document.getElementById('toastTitle').textContent = titles[normalizedType];
  document.getElementById('toastMessage').textContent = message;
  document.getElementById('toastIcon').textContent = icons[normalizedType];
  toast.classList.remove('success', 'error', 'info');
  toast.classList.add(normalizedType);
  toast.setAttribute('role', normalizedType === 'error' ? 'alert' : 'status');
  toast.setAttribute('aria-live', normalizedType === 'error' ? 'assertive' : 'polite');
  toast.classList.add('show');
  clearTimeout(toastTimer);
  if (normalizedType !== 'error') {
    toastTimer = setTimeout(() => toast.classList.remove('show'), 5000);
  }
}

document.getElementById('toastClose').addEventListener('click', () => toast.classList.remove('show'));

async function api(path, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  if (authSession?.access_token) headers.Authorization = `Bearer ${authSession.access_token}`;
  const response = await fetch(path, { ...options, headers });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

async function initialize() {
  try {
    const config = await api('/api/config');
    if (window.supabase && config.supabaseUrl) {
      supabaseClient = window.supabase.createClient(config.supabaseUrl, config.supabaseKey);
      const { data } = await supabaseClient.auth.getSession();
      authSession = data.session;
    }
  } catch (_) {}
  await loadListings();
  const hashView = window.location.hash.replace('#', '');
  if (hashView === 'login' || hashView === 'signup') renderView(hashView);
  else renderView(authSession ? 'home' : 'login');
  updateTopAuth();
}

function updateTopAuth() {
  const authLinks = document.getElementById('authLinks');
  const notificationButton = document.querySelector('[data-view="notifications"]');
  const avatarButton = document.querySelector('.avatar-btn');
  if (authLinks) authLinks.hidden = Boolean(authSession);
  if (notificationButton) notificationButton.hidden = !authSession;
  if (avatarButton) avatarButton.hidden = !authSession;
}

async function loadListings() {
  try { listings = await api('/api/listings'); }
  catch (_) { listings = []; }
  if (!listings.length) listings = demoListings;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]);
}

function listingCard(listing) {
  const image = listing.listing_images?.[0]?.image_url || 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=700&q=88';
  return `<article class="listing-card" data-listing-id="${escapeHtml(listing.id)}" tabindex="0">
    <div class="listing-image"><img src="${escapeHtml(image)}" alt="${escapeHtml(listing.title)}"><span class="badge">${escapeHtml(listing.status || 'Available')}</span></div>
    <div class="card-body"><h3>${escapeHtml(listing.title)}</h3><p class="looking"><b>LOOKING FOR</b>${escapeHtml(listing.desired_exchange)}</p>
    <div class="card-meta"><span class="owner"><span class="mini-avatar">${escapeHtml((listing.owner_name || 'Community')[0])}</span>${escapeHtml(listing.barangay || 'Nearby')}</span><span class="distance">1.8 km</span></div></div>
  </article>`;
}

function homeView() {
  return `<div class="content">
    <div class="greeting-row"><div class="greeting"><small>Good morning!</small><h1>Welcome to BarterLocal</h1></div></div>
    <div class="location-line"><svg class="icon" viewBox="0 0 24 24"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/></svg><span>Cagayan de Oro · your community</span></div>
    <div class="search-wrap"><svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="homeSearch" type="search" placeholder="Search items or services..." aria-label="Search listings"><button class="filter-btn" id="openFilters" aria-label="Open filters"><svg class="icon" viewBox="0 0 24 24"><path d="M4 7h16M7 12h10M10 17h4"/></svg></button></div>
    <section><div class="section-head"><h2>Quick actions</h2></div><div class="quick-grid">
      <button class="quick-action" data-action="create"><span class="quick-icon">+</span><span>Create Listing</span></button>
      <button class="quick-action" data-action="mine"><span class="quick-icon">▤</span><span>My Listings</span></button>
      <button class="quick-action" data-action="proposals"><span class="quick-icon">⇄</span><span>Proposals</span></button>
      <button class="quick-action" data-action="transactions"><span class="quick-icon">✓</span><span>Transactions</span></button>
    </div></section>
    <section><div class="section-head"><h2>Your activity</h2></div><div class="stats"><article class="stat-card"><strong>5</strong><span>Active Listings</span></article><article class="stat-card"><strong>3</strong><span>Pending Proposals</span></article><article class="stat-card"><strong>2</strong><span>Ongoing Exchanges</span></article><article class="stat-card"><strong>12</strong><span>Completed</span></article></div></section>
    <section><div class="section-head"><h2>Recommended for you</h2><button data-view="explore">View all</button></div><div class="listing-grid">${listings.map(listingCard).join('')}</div></section>
  </div>`;
}

function exploreView() {
  return `<div class="content explore-page"><div class="page-heading"><h1>Explore</h1><p>Find something useful in your community.</p></div>
  <div class="search-wrap"><svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="exploreSearch" type="search" placeholder="Search listings..." aria-label="Search listings"><button class="filter-btn" id="openFilters" aria-label="Open filters">≡</button></div>
  <div class="category-chips"><button class="chip active">All</button><button class="chip">Electronics</button><button class="chip">Home</button><button class="chip">Clothing</button><button class="chip">Books</button><button class="chip">Sports</button><button class="chip">Services</button></div>
  <div class="listing-grid" id="exploreGrid">${listings.map(listingCard).join('')}</div></div>`;
}

function nearbyView() {
  return `<div class="map-layout"><div class="map-heading"><button class="icon-btn" data-view="explore" aria-label="Back">←</button><h1>Nearby listings</h1><button class="icon-btn" id="useLocation" aria-label="Use my location">⌖</button></div><div id="map"></div></div>`;
}

function createView() {
  return `<div class="content form-page"><div class="page-heading"><button class="back-button" data-view="home">←</button><h1>Create a listing</h1></div>
  <form id="createListingForm" class="listing-form">
    <div class="form-step"><span>1</span><strong>Basic information</strong></div>
    <label>Listing title<input name="title" required maxlength="120" placeholder="e.g. Mountain bicycle"></label>
    <label>Description<textarea name="description" required maxlength="3000" placeholder="Describe the item or service"></textarea></label>
    <div class="form-grid"><label>Listing type<select name="listing_type"><option>Goods</option><option>Service</option></select></label><label>Condition<select name="condition"><option>New</option><option>Like New</option><option>Good</option><option>Fair</option></select></label></div>
    <label>Category<select name="category_id"><option value="">Other</option><option value="">Electronics</option><option value="">Home</option><option value="">Books</option><option value="">Sports</option><option value="">Services</option></select></label>
    <div class="form-step"><span>2</span><strong>What would you like in return?</strong></div>
    <label>Desired item or service<input name="desired_exchange" required maxlength="500" placeholder="Example: Laptop, books, or similar items"></label>
    <label>Exchange conditions<textarea name="exchange_conditions" maxlength="500" placeholder="Optional pickup or meetup preferences"></textarea></label>
    <div class="form-grid"><label>Barangay<input name="barangay" maxlength="100" placeholder="Barangay"></label><label>Quantity<input name="quantity" type="number" min="1" value="1"></label></div>
    <div class="form-step"><span>3</span><strong>Approximate location</strong></div>
    <p class="privacy-note">Exact residential coordinates are not publicly displayed.</p>
    <div class="form-grid"><label>Latitude<input name="latitude" id="latitude" type="number" step="any" value="8.4800" required></label><label>Longitude<input name="longitude" id="longitude" type="number" step="any" value="124.6480" required></label></div>
    <button class="btn btn-primary" type="button" id="currentLocation">Use my current location</button>
    <button class="btn btn-primary publish-btn" type="submit">Publish listing</button>
  </form></div>`;
}

function messagesView() {
  return `<div class="content"><div class="page-heading"><h1>Messages</h1></div><div class="conversation-list">
    <article class="conversation-row"><span class="profile-photo">CM</span><div><strong>Carlo Mendez</strong><p>Saturday afternoon works for me.</p></div><time>12m</time></article>
    <article class="conversation-row"><span class="profile-photo peach">MR</span><div><strong>Mia Reyes</strong><p>I can include the camera case.</p></div><time>1h</time></article>
  </div><div class="empty-state"><h3>No unread conversations</h3><p>Start connecting by messaging a listing owner.</p></div></div>`;
}

function profileView() {
  return `<div class="content"><div class="profile-header"><img class="profile-photo-large" src="https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=180&q=85" alt=""><h1>Andrea Santos</h1><p>Cagayan de Oro · Nazareth</p><span class="verified">✓ Verified member</span></div>
  <div class="reputation-grid"><article><strong>4.9</strong><span>Average rating</span></article><article><strong>12</strong><span>Completed exchanges</span></article><article><strong>18</strong><span>Total reviews</span></article></div>
  <div class="profile-tabs"><button class="chip active">Listings</button><button class="chip">Reviews</button><button class="chip">History</button></div>
  <div class="settings-list"><button data-action="edit-profile">Personal information <span>›</span></button><button data-action="settings-location">Location and search radius <span>›</span></button><button data-action="settings-security">Security and password <span>›</span></button><button data-action="admin" id="adminMenu">Administrator dashboard <span>›</span></button><button data-action="logout" class="danger">Sign out <span>›</span></button></div></div>`;
}

function notificationsView() {
  return `<div class="content"><div class="page-heading"><h1>Notifications</h1><button class="text-button" id="markRead">Mark all as read</button></div>
  <div class="activity-list"><article class="activity-item"><span class="activity-icon">⇄</span><div class="activity-copy"><strong>New barter proposal received</strong><span>Mia offered a camera lens · 12 min ago</span></div></article><article class="activity-item"><span class="activity-icon">✓</span><div class="activity-copy"><strong>Your proposal was accepted</strong><span>Meetup details are ready · 1 hr ago</span></div></article><article class="activity-item"><span class="activity-icon">💬</span><div class="activity-copy"><strong>New message from Carlo</strong><span>“Saturday afternoon works for me.” · 3 hrs ago</span></div></article></div></div>`;
}

function proposalsView() {
  return `<div class="content"><div class="page-heading"><button class="back-button" data-view="home">←</button><h1>Barter proposals</h1></div><div class="profile-tabs"><button class="chip active">Received</button><button class="chip">Sent</button></div>
  <div class="proposal-card"><div class="proposal-users"><span class="profile-photo peach">MR</span><div><strong>Mia Reyes</strong><small>2 hours ago</small></div><span class="status pending">Pending</span></div><div class="proposal-items"><div><strong>Offered</strong><span>Camera Lens</span></div><b>⇄</b><div><strong>Requested</strong><span>Mountain Bicycle</span></div></div><div class="proposal-actions"><button class="btn btn-secondary">Reject</button><button class="btn btn-primary">Accept</button></div></div></div>`;
}

function transactionsView() {
  return `<div class="content"><div class="page-heading"><button class="back-button" data-view="home">←</button><h1>Transactions</h1></div><div class="profile-tabs"><button class="chip active">All</button><button class="chip">Ongoing</button><button class="chip">Completed</button><button class="chip">Disputed</button></div>
  <article class="transaction-card"><div class="transaction-top"><strong>BLT-2026-0142</strong><span class="status scheduled">Meetup Scheduled</span></div><p>Mountain Bicycle ⇄ Camera Lens</p><small>With Mia Reyes · Updated 1 hour ago</small><div class="progress-track"><span class="done"></span><span class="done"></span><span class="done"></span><span></span></div><button class="btn btn-primary full-width">Confirm completed</button></article></div>`;
}

function authPageView(mode) {
  const isSignup = mode === 'signup';
  return `<div class="auth-page">
    <section class="auth-hero">
      <div class="auth-hero-mark"><span class="brand-mark"><svg class="icon" viewBox="0 0 24 24"><path d="M7.5 7.5h9v9h-9z"/><path d="m4 10 3.5-3.5M20 14l-3.5 3.5"/><path d="M4 10V6h4M20 14v4h-4"/></svg></span></div>
      <div><h2>Trade locally.<br>Build community.</h2><p>Exchange what you have for what you need.</p></div>
      <div class="auth-hero-art" aria-hidden="true">⇄</div>
    </section>
    <section class="auth-page-panel">
      <div class="auth-page-card">
        <div class="auth-mobile-brand"><span class="brand-mark"><svg class="icon" viewBox="0 0 24 24"><path d="M7.5 7.5h9v9h-9z"/></svg></span><strong>BarterLocal</strong></div>
        <h1>${isSignup ? 'Create your account' : 'Welcome back'}</h1>
        <p>${isSignup ? 'Join your local community and start trading.' : 'Sign in to continue bartering.'}</p>
        <form id="dedicatedAuthForm" class="dedicated-auth-form">
          ${isSignup ? '<label>Full name<input name="displayName" autocomplete="name" placeholder="Your name" required></label>' : ''}
          <label>Email address<input name="email" type="email" autocomplete="email" placeholder="you@example.com" required></label>
          <label>Password<div class="password-field"><input name="password" type="password" minlength="6" autocomplete="${isSignup ? 'new-password' : 'current-password'}" placeholder="At least 6 characters" required><button type="button" id="togglePassword" aria-label="Show password">Show</button></div></label>
          ${isSignup ? '<label class="terms-check"><input type="checkbox" name="terms" required><span>I agree to the Community Guidelines and Privacy Policy.</span></label>' : '<div class="auth-options"><label class="remember-check"><input type="checkbox"> Remember me</label><button type="button" id="forgotPassword">Forgot password?</button></div>'}
          <button class="btn btn-primary auth-submit" type="submit">${isSignup ? 'Create account' : 'Log in'}</button>
          <p class="auth-feedback" id="authFeedback" role="status" aria-live="polite" hidden></p>
        </form>
        <p class="auth-switch-text">${isSignup ? 'Already have an account?' : 'New to BarterLocal?'} <button type="button" data-view="${isSignup ? 'login' : 'signup'}">${isSignup ? 'Log in' : 'Create account'}</button></p>
      </div>
    </section>
  </div>`;
}

function checkEmailView() {
  return `<div class="auth-page check-email-page">
    <section class="auth-page-panel">
      <div class="auth-page-card check-email-card">
        <div class="check-email-icon" aria-hidden="true">✉</div>
        <h1>Check your email</h1>
        <p>We sent a confirmation link to <strong>${escapeHtml(pendingSignupEmail)}</strong>.</p>
        <p>Open the email and follow the link to confirm your address. We’ll sign you in and take you to BarterLocal.</p>
        <button class="btn btn-primary auth-submit" id="resendConfirmation">Resend confirmation email</button>
        <p class="auth-switch-text">Entered the wrong email? <button type="button" data-view="signup">Back to sign up</button></p>
      </div>
    </section>
  </div>`;
}

function adminView() {
  return `<div class="content"><div class="page-heading"><h1>Administrator</h1></div><div class="stats admin-stats"><article class="stat-card"><strong id="adminUsers">—</strong><span>Total Users</span></article><article class="stat-card"><strong id="adminListings">—</strong><span>Total Listings</span></article><article class="stat-card"><strong id="adminProposals">—</strong><span>Pending Proposals</span></article><article class="stat-card"><strong id="adminReports">—</strong><span>Pending Reports</span></article></div><div class="admin-menu"><button>User management <span>›</span></button><button>Listing moderation <span>›</span></button><button>Category management <span>›</span></button><button>Activity and audit logs <span>›</span></button></div></div>`;
}

function listingDetailView(listing) {
  const image = listing.listing_images?.[0]?.image_url || '';
  return `<div class="detail-page"><button class="back-floating" id="detailBack" aria-label="Back">←</button><div class="detail-image"><img src="${escapeHtml(image)}" alt="${escapeHtml(listing.title)}"></div><div class="detail-content"><div class="detail-title"><div><span class="status available">${escapeHtml(listing.status || 'Available')}</span><h1>${escapeHtml(listing.title)}</h1></div></div><p>${escapeHtml(listing.description)}</p><section class="wanted-card"><small>LOOKING FOR</small><strong>${escapeHtml(listing.desired_exchange)}</strong></section><div class="owner-card"><span class="profile-photo">CM</span><div><strong>Community Member</strong><small>4.9 ★ · 12 exchanges</small></div><button class="text-button">View profile</button></div><p class="privacy-note">Approximate location: ${escapeHtml(listing.barangay || 'Nearby community')}</p></div><div class="detail-actions"><button class="btn btn-secondary" id="messageOwner">Message Owner</button><button class="btn btn-primary" id="proposeBarter">Propose Barter</button></div></div>`;
}

function renderView(view) {
  currentView = view;
  window.history.replaceState({}, '', view === 'login' || view === 'signup' ? `#${view}` : '#');
  document.body.classList.toggle('auth-page-active', ['login', 'signup', 'check-email'].includes(view));
  document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === view));
  const renderers = { home: homeView, explore: exploreView, nearby: nearbyView, create: createView, messages: messagesView, profile: profileView, notifications: notificationsView, proposals: proposalsView, transactions: transactionsView, admin: adminView, login: () => authPageView('login'), signup: () => authPageView('signup'), 'check-email': checkEmailView };
  appMain.innerHTML = renderers[view] ? renderers[view]() : homeView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  bindViewEvents(view);
}

function bindViewEvents(view) {
  appMain.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => renderView(button.dataset.view)));
  appMain.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => {
    const action = button.dataset.action;
    if (action === 'create') requireAuth(() => renderView('create'));
    else if (action === 'mine') renderView('explore');
    else if (action === 'proposals') requireAuth(() => renderView('proposals'));
    else if (action === 'transactions') requireAuth(() => renderView('transactions'));
    else if (action === 'admin') requireAuth(() => renderView('admin'));
    else if (action === 'logout') signOut();
  }));
  appMain.querySelectorAll('.listing-card').forEach(card => card.addEventListener('click', () => {
    const listing = listings.find(item => String(item.id) === card.dataset.listingId);
    if (listing) { appMain.innerHTML = listingDetailView(listing); bindDetailEvents(listing); }
  }));
  if (view === 'explore') {
    document.getElementById('exploreSearch')?.addEventListener('input', event => {
      const term = event.target.value.toLowerCase();
      document.getElementById('exploreGrid').innerHTML = listings.filter(item => `${item.title} ${item.description}`.toLowerCase().includes(term)).map(listingCard).join('');
      document.getElementById('exploreGrid').querySelectorAll('.listing-card').forEach(card => card.addEventListener('click', () => {
        const listing = listings.find(item => String(item.id) === card.dataset.listingId);
        appMain.innerHTML = listingDetailView(listing); bindDetailEvents(listing);
      }));
    });
  }
  if (view === 'nearby') initializeMap();
  if (view === 'create') bindCreateListing();
  if (view === 'admin') loadAdminStats();
  if (view === 'login' || view === 'signup') bindDedicatedAuth(view);
  if (view === 'check-email') bindCheckEmail();
}

function bindCheckEmail() {
  document.getElementById('resendConfirmation')?.addEventListener('click', async event => {
    if (!supabaseClient || !pendingSignupEmail) {
      showToast('Signup email is unavailable. Please return to sign up.', 'error');
      return;
    }
    const button = event.currentTarget;
    button.disabled = true;
    button.textContent = 'Sending…';
    try {
      const { error } = await supabaseClient.auth.resend({
        type: 'signup',
        email: pendingSignupEmail,
        options: { emailRedirectTo: `${window.location.origin}/confirm-email.html` }
      });
      if (error) throw error;
      showToast('A new confirmation email has been sent.', 'success');
    } catch (error) {
      showToast(error.message || 'Could not resend the confirmation email.', 'error');
    } finally {
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = 'Resend confirmation email';
      }
    }
  });
}

function bindDedicatedAuth(mode) {
  document.getElementById('togglePassword')?.addEventListener('click', event => {
    const password = event.currentTarget.previousElementSibling;
    const showing = password.type === 'text';
    password.type = showing ? 'password' : 'text';
    event.currentTarget.textContent = showing ? 'Show' : 'Hide';
  });
  document.getElementById('forgotPassword')?.addEventListener('click', async () => {
    const email = document.querySelector('#dedicatedAuthForm input[name="email"]')?.value;
    if (!email) { showToast('Enter your email address first', 'error'); return; }
    if (!supabaseClient) { showToast('Password reset is unavailable in demo mode', 'error'); return; }
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email);
    showToast(error ? error.message : 'Password reset email sent', error ? 'error' : 'success');
  });
  document.getElementById('dedicatedAuthForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const email = formData.get('email');
    const password = formData.get('password');
    const form = event.currentTarget;
    const submitButton = form.querySelector('[type="submit"]');
    const feedback = document.getElementById('authFeedback');
    const originalLabel = submitButton.textContent;
    submitButton.disabled = true;
    submitButton.textContent = mode === 'signup' ? 'Creating account…' : 'Signing in…';
    feedback.hidden = true;
    feedback.textContent = '';
    if (!supabaseClient) {
      authSession = { access_token: 'demo-session' };
      updateTopAuth();
      closeAuth();
      showToast(mode === 'signup' ? 'Demo account created' : 'Signed in', 'success');
      renderView('home');
      return;
    }
    try {
      let result;
      if (mode === 'signup') {
        result = await supabaseClient.auth.signUp({
          email,
          password,
          options: {
            data: { display_name: formData.get('displayName') },
            emailRedirectTo: `${window.location.origin}/confirm-email.html`
          }
        });
        if (result.error) throw result.error;
        if (!result.data.session) {
          pendingSignupEmail = email;
          renderView('check-email');
          return;
        } else {
          feedback.textContent = 'Your account is ready.';
          feedback.hidden = false;
          showToast(feedback.textContent, 'success');
        }
      } else {
        result = await supabaseClient.auth.signInWithPassword({ email, password });
        if (result.error) throw result.error;
        showToast('Signed in', 'success');
      }
      authSession = result.data.session;
      updateTopAuth();
      if (authSession) {
        closeAuth();
        renderView('home');
      }
    } catch (error) {
      const message = error.message || 'Authentication failed. Please try again.';
      feedback.textContent = mode === 'signup' && /rate.?limit|too many|email.*limit/i.test(message)
        ? 'Signup email limit reached. Supabase’s built-in email service has a low sending quota. Wait for the limit to reset, or configure a custom SMTP provider in Supabase Auth settings. Repeated retries will not bypass the limit.'
        : message;
      feedback.hidden = false;
      feedback.classList.add('error');
      showToast(feedback.textContent, 'error');
    } finally {
      if (submitButton.isConnected) {
        submitButton.disabled = false;
        submitButton.textContent = originalLabel;
      }
    }
  });
}

function bindDetailEvents(listing) {
  document.getElementById('detailBack')?.addEventListener('click', () => renderView('explore'));
  document.getElementById('messageOwner')?.addEventListener('click', () => requireAuth(() => renderView('messages')));
  document.getElementById('proposeBarter')?.addEventListener('click', () => requireAuth(() => showToast('Choose one of your listings to start a proposal')));
}

function initializeMap() {
  if (!window.L) { showToast('Map library unavailable', 'error'); return; }
  const map = L.map('map').setView([8.4802, 124.6491], 13);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '&copy; OpenStreetMap contributors', maxZoom: 19 }).addTo(map);
  listings.forEach(listing => {
    if (listing.latitude && listing.longitude) L.marker([listing.latitude, listing.longitude]).addTo(map).bindPopup(`<strong>${escapeHtml(listing.title)}</strong><br>${escapeHtml(listing.barangay || 'Nearby')}`);
  });
  document.getElementById('useLocation')?.addEventListener('click', () => {
    navigator.geolocation?.getCurrentPosition(position => {
      map.setView([position.coords.latitude, position.coords.longitude], 14);
      L.circleMarker([position.coords.latitude, position.coords.longitude], { radius: 7, color: '#228B5A', fillColor: '#228B5A', fillOpacity: 1 }).addTo(map);
      showToast('Current location updated');
    }, () => showToast('Location permission was not granted', 'error'));
  });
}

function bindCreateListing() {
  document.getElementById('currentLocation')?.addEventListener('click', () => {
    navigator.geolocation?.getCurrentPosition(position => {
      document.getElementById('latitude').value = position.coords.latitude.toFixed(6);
      document.getElementById('longitude').value = position.coords.longitude.toFixed(6);
      showToast('Approximate location added');
    }, () => showToast('Location permission was not granted', 'error'));
  });
  document.getElementById('createListingForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    requireAuth(async () => {
      const formData = new FormData(event.currentTarget);
      const payload = Object.fromEntries(formData.entries());
      payload.quantity = Number(payload.quantity);
      payload.latitude = Number(payload.latitude);
      payload.longitude = Number(payload.longitude);
      try {
        await api('/api/listings', { method: 'POST', body: JSON.stringify(payload) });
        await loadListings();
        showToast('Listing published', 'success');
        renderView('explore');
      } catch (error) {
        showToast(error.message, 'error');
      }
    });
  });
}

async function loadAdminStats() {
  try {
    const stats = await api('/api/admin/stats');
    document.getElementById('adminUsers').textContent = stats.users;
    document.getElementById('adminListings').textContent = stats.listings;
    document.getElementById('adminProposals').textContent = stats.pendingProposals;
    document.getElementById('adminReports').textContent = stats.pendingReports;
  } catch (error) {
    showToast(error.message, 'error');
  }
}

let authMode = 'signin';
function openAuth(force = true) {
  document.getElementById('authModal').classList.add('open');
  document.getElementById('authBackdrop').classList.add('show');
  document.getElementById('closeAuth').style.display = force ? 'grid' : 'none';
  document.getElementById('displayName').parentElement.style.display = authMode === 'signup' ? 'block' : 'none';
}
function closeAuth() {
  document.getElementById('authModal').classList.remove('open');
  document.getElementById('authBackdrop').classList.remove('show');
}
function requireAuth(action) {
  if (!authSession) {
    renderView('login');
    return;
  }
  action();
}

async function signOut() {
  if (supabaseClient) await supabaseClient.auth.signOut();
  authSession = null;
  updateTopAuth();
  showToast('Signed out');
  renderView('login');
}

document.querySelectorAll('[data-view]').forEach(element => element.addEventListener('click', () => renderView(element.dataset.view)));
document.getElementById('closeAuth').addEventListener('click', closeAuth);
document.getElementById('authBackdrop').addEventListener('click', () => closeAuth());
document.getElementById('authSwitch').addEventListener('click', () => {
  authMode = authMode === 'signin' ? 'signup' : 'signin';
  document.getElementById('authTitle').textContent = authMode === 'signin' ? 'Welcome back' : 'Join your community';
  document.getElementById('authSubtitle').textContent = authMode === 'signin' ? 'Sign in to trade with your community.' : 'Create an account to start bartering.';
  document.getElementById('authForm').querySelector('[type="submit"]').textContent = authMode === 'signin' ? 'Sign in' : 'Create account';
  document.getElementById('authSwitch').textContent = authMode === 'signin' ? 'New to BarterLocal? Create an account' : 'Already have an account? Sign in';
  document.getElementById('displayName').parentElement.style.display = authMode === 'signup' ? 'block' : 'none';
});
document.getElementById('authForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (!supabaseClient) {
    authSession = { access_token: 'demo-session' };
    closeAuth();
    showToast(authMode === 'signup' ? 'Demo account created' : 'Signed in');
    renderView(currentView);
    return;
  }
  const formData = new FormData(event.currentTarget);
  const email = formData.get('email');
  const password = formData.get('password');
  try {
    let result;
    if (authMode === 'signup') {
      result = await supabaseClient.auth.signUp({
        email,
        password,
        options: {
          data: { display_name: formData.get('displayName') },
          emailRedirectTo: `${window.location.origin}/confirm-email.html`
        }
      });
      if (result.error) throw result.error;
      showToast(result.data.session ? 'Account created' : 'Check your email to verify your account');
    } else {
      result = await supabaseClient.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      showToast('Signed in');
    }
    authSession = result.data.session;
    closeAuth();
    renderView('home');
  } catch (error) {
    showToast(error.message, 'error');
  }
});

const filterSheet = document.getElementById('filterSheet');
const backdrop = document.getElementById('backdrop');
function closeSheet() { filterSheet.classList.remove('open'); backdrop.classList.remove('show'); }
document.addEventListener('click', event => {
  if (event.target.closest('#openFilters')) { filterSheet.classList.add('open'); backdrop.classList.add('show'); }
});
document.getElementById('closeFilters').addEventListener('click', closeSheet);
backdrop.addEventListener('click', closeSheet);
document.getElementById('applyFilters').addEventListener('click', () => { closeSheet(); showToast('Filters applied'); });
document.getElementById('resetFilters').addEventListener('click', () => document.querySelectorAll('.chip-row').forEach(row => row.querySelectorAll('.chip').forEach((chip, index) => chip.classList.toggle('active', index === 0))));
document.querySelectorAll('.chip-row').forEach(row => row.querySelectorAll('.chip').forEach(chip => chip.addEventListener('click', () => {
  row.querySelectorAll('.chip').forEach(candidate => candidate.classList.remove('active'));
  chip.classList.add('active');
})));

initialize();
