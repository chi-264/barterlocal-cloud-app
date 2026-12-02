const appMain = document.getElementById('appMain');
const toast = document.getElementById('toast');
let supabaseClient = null;
let authSession = null;
let currentView = 'home';
let listings = [];
let categories = [];
let currentProfile = null;
let myListings = [];
let pendingSignupEmail = '';
let editingListing = null;
let activeExploreCategory = '';
let activeMyListingTab = 'active';
let exploreFilterState = {};
let userCoordinates = null;
let proposalTab = 'received';
let messagePollingTimer = null;
let searchTimer;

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
  await loadCategories();
  if (authSession) await loadCurrentProfile();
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

async function loadListings(filters = {}) {
  try {
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== '' && value !== null && value !== undefined));
    listings = await api(`/api/listings${query.size ? `?${query}` : ''}`);
    return listings;
  } catch (error) {
    listings = [];
    showToast(`Could not load listings: ${error.message}`, 'error');
    return listings;
  }
}

async function loadCategories() {
  try {
    categories = await api('/api/categories');
  } catch (error) {
    categories = [];
    showToast(`Could not load categories: ${error.message}`, 'error');
  }
}

async function loadCurrentProfile() {
  try {
    currentProfile = await api('/api/profiles/me');
  } catch (error) {
    currentProfile = null;
    showToast(error.message, 'error');
  }
}

async function refreshExplore(overrides = {}) {
  exploreFilterState = { ...exploreFilterState, ...overrides };
  const target = document.getElementById('exploreGrid');
  if (target) target.innerHTML = '<p class="empty-state">Finding local listings…</p>';
  const filters = Object.fromEntries(Object.entries(exploreFilterState).filter(([, value]) => value));
  try {
    listings = await loadListings(filters);
    if (target) {
      target.innerHTML = listings.length
        ? listings.map(listingCard).join('')
        : '<p class="empty-state">No listings match these filters. Try changing your search.</p>';
      bindListingCards(target);
    }
  } catch (error) {
    if (target) target.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
  }
}

function bindListingCards(container) {
  container.querySelectorAll('.listing-card').forEach(card => card.addEventListener('click', () => {
    const listing = listings.find(item => String(item.id) === card.dataset.listingId);
    if (listing) {
      appMain.innerHTML = listingDetailView(listing);
      bindDetailEvents(listing);
    }
  }));
}

async function loadHomeSummary() {
  try {
    const summary = await api('/api/summary');
    document.getElementById('activeListingCount').textContent = summary.activeListings;
    document.getElementById('pendingProposalCount').textContent = summary.pendingProposals;
    document.getElementById('ongoingTransactionCount').textContent = summary.ongoingTransactions;
    document.getElementById('completedTransactionCount').textContent = summary.completedTransactions;
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function loadMyListings() {
  const target = document.getElementById('myListingsList');
  if (!target) return;
  target.innerHTML = '<p class="empty-state">Loading your listings…</p>';
  try {
    myListings = await api('/api/listings?mine=true&limit=100');
    renderMyListings();
  } catch (error) {
    target.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
    showToast(error.message, 'error');
  }
}

function renderMyListings() {
  const target = document.getElementById('myListingsList');
  if (!target) return;
  const filtered = myListings.filter(listing => {
    if (activeMyListingTab === 'Archived') return listing.status === 'Archived';
    if (activeMyListingTab === 'unavailable') return ['Exchanged', 'Archived'].includes(listing.status);
    return !['Exchanged', 'Archived'].includes(listing.status);
  });
  if (!filtered.length) {
    target.innerHTML = '<p class="empty-state">No listings in this section yet.</p>';
    return;
  }
  target.innerHTML = filtered.map(listing => `<article class="my-listing-card">
    ${listingCard(listing)}
    <div class="my-listing-actions">
      <button class="btn btn-secondary" data-listing-action="edit" data-id="${escapeHtml(listing.id)}">Edit</button>
      <button class="btn btn-secondary" data-listing-action="toggle" data-id="${escapeHtml(listing.id)}">${listing.status === 'Reserved' ? 'Make available' : 'Reserve'}</button>
      <button class="btn btn-secondary" data-listing-action="archive" data-id="${escapeHtml(listing.id)}">Archive</button>
      <button class="text-button danger" data-listing-action="delete" data-id="${escapeHtml(listing.id)}">Delete</button>
    </div>
  </article>`).join('');
  target.querySelectorAll('[data-listing-action]').forEach(button => button.addEventListener('click', () => handleMyListingAction(button)));
  target.querySelectorAll('.listing-card').forEach(card => card.addEventListener('click', () => {
    const listing = myListings.find(item => String(item.id) === card.dataset.listingId);
    if (listing) { appMain.innerHTML = listingDetailView(listing); bindDetailEvents(listing); }
  }));
}

async function handleMyListingAction(button) {
  const listing = myListings.find(item => String(item.id) === button.dataset.id);
  if (!listing) return;
  const action = button.dataset.listingAction;
  if (action === 'edit') {
    editingListing = listing;
    renderView('create');
    return;
  }
  try {
    if (action === 'delete') {
      if (!window.confirm('Delete this listing? This cannot be undone.')) return;
      await api(`/api/listings/${encodeURIComponent(listing.id)}`, { method: 'DELETE' });
    } else {
      const status = action === 'archive' ? 'Archived' : listing.status === 'Reserved' ? 'Available' : 'Reserved';
      await api(`/api/listings/${encodeURIComponent(listing.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status })
      });
    }
    await loadMyListings();
    showToast(action === 'delete' ? 'Listing deleted' : 'Listing updated', 'success');
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[character]);
}

function listingCard(listing) {
  const image = listing.listing_images?.[0]?.image_url || 'https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=700&q=88';
  const ownerName = listing.profiles?.display_name || 'Community member';
  const distance = Number.isFinite(listing.distance_km) ? `${listing.distance_km} km` : 'Nearby';
  return `<article class="listing-card" data-listing-id="${escapeHtml(listing.id)}" tabindex="0">
    <div class="listing-image"><img src="${escapeHtml(image)}" alt="${escapeHtml(listing.title)}"><span class="badge">${escapeHtml(listing.status || 'Available')}</span></div>
    <div class="card-body"><h3>${escapeHtml(listing.title)}</h3><p class="looking"><b>LOOKING FOR</b>${escapeHtml(listing.desired_exchange)}</p>
    <div class="card-meta"><span class="owner"><span class="mini-avatar">${escapeHtml(ownerName[0])}</span>${escapeHtml(listing.barangay || 'Nearby')}</span><span class="distance">${escapeHtml(distance)}</span></div></div>
  </article>`;
}

function homeView() {
  return `<div class="content">
    <div class="greeting-row"><div class="greeting"><small>Welcome to your community</small><h1>Hi, ${escapeHtml(currentProfile?.display_name || 'there')}</h1></div></div>
    <div class="location-line"><svg class="icon" viewBox="0 0 24 24"><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/></svg><span>${escapeHtml(currentProfile?.barangay ? `${currentProfile.barangay}, ` : '')}${escapeHtml(currentProfile?.city || 'Cagayan de Oro')}</span></div>
    <div class="search-wrap"><svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="homeSearch" type="search" placeholder="Search items or services..." aria-label="Search listings"><button class="filter-btn" id="openFilters" aria-label="Open filters"><svg class="icon" viewBox="0 0 24 24"><path d="M4 7h16M7 12h10M10 17h4"/></svg></button></div>
    <section><div class="section-head"><h2>Quick actions</h2></div><div class="quick-grid">
      <button class="quick-action" data-action="create"><span class="quick-icon">+</span><span>Create Listing</span></button>
      <button class="quick-action" data-action="mine"><span class="quick-icon">▤</span><span>My Listings</span></button>
      <button class="quick-action" data-action="proposals"><span class="quick-icon">⇄</span><span>Proposals</span></button>
      <button class="quick-action" data-action="transactions"><span class="quick-icon">✓</span><span>Transactions</span></button>
    </div></section>
    <section><div class="section-head"><h2>Your activity</h2></div><div class="stats"><article class="stat-card"><strong id="activeListingCount">—</strong><span>Active Listings</span></article><article class="stat-card"><strong id="pendingProposalCount">—</strong><span>Pending Proposals</span></article><article class="stat-card"><strong id="ongoingTransactionCount">—</strong><span>Ongoing Exchanges</span></article><article class="stat-card"><strong id="completedTransactionCount">—</strong><span>Completed</span></article></div></section>
    <section><div class="section-head"><h2>Recommended for you</h2><button data-view="explore">View all</button></div><div class="listing-grid">${listings.length ? listings.slice(0, 4).map(listingCard).join('') : '<p class="empty-state">No listings yet. Check back soon or create the first listing.</p>'}</div></section>
  </div>`;
}

function exploreView() {
  return `<div class="content explore-page"><div class="page-heading"><h1>Explore</h1><p>Find something useful in your community.</p></div>
  <div class="search-wrap"><svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input id="exploreSearch" type="search" placeholder="Search listings..." aria-label="Search listings"><button class="filter-btn" id="openFilters" aria-label="Open filters">≡</button></div>
  <div class="filter-panel" id="listingFilterPanel" hidden><label>Condition<select id="filterCondition"><option value="">Any condition</option>${['New', 'Like New', 'Good', 'Fair'].map(condition => `<option value="${condition}" ${exploreFilterState.condition === condition ? 'selected' : ''}>${condition}</option>`).join('')}</select></label><label>Barangay<input id="filterBarangay" value="${escapeHtml(exploreFilterState.barangay || '')}" maxlength="100" placeholder="Any barangay"></label><label>Distance<select id="filterRadius">${[1, 3, 5, 10].map(radius => `<option value="${radius}" ${Number(exploreFilterState.radius || 5) === radius ? 'selected' : ''}>Within ${radius} km</option>`).join('')}</select></label><label>Sort<select id="filterSort"><option value="newest" ${exploreFilterState.sort !== 'nearest' ? 'selected' : ''}>Newest</option><option value="nearest" ${exploreFilterState.sort === 'nearest' ? 'selected' : ''}>Nearest</option></select></label><button class="text-button" type="button" id="useExploreLocation">${userCoordinates ? 'Location enabled' : 'Use my location for distance filters'}</button></div>
  <div class="category-chips"><button class="chip ${activeExploreCategory ? '' : 'active'}" data-category="">All</button>${categories.map(category => `<button class="chip ${activeExploreCategory === category.id ? 'active' : ''}" data-category="${escapeHtml(category.id)}">${escapeHtml(category.name)}</button>`).join('')}</div>
  <div class="listing-grid" id="exploreGrid">${listings.length ? listings.map(listingCard).join('') : '<p class="empty-state">No listings match these filters. Try another search.</p>'}</div></div>`;
}

function nearbyView() {
  return `<div class="map-layout"><div class="map-heading"><button class="icon-btn" data-view="explore" aria-label="Back">←</button><h1>Nearby listings</h1><button class="icon-btn" id="useLocation" aria-label="Use my location">⌖</button></div><div id="map"></div></div>`;
}

function createView(listing = null) {
  const field = (name, fallback = '') => escapeHtml(listing?.[name] ?? fallback);
  return `<div class="content form-page"><div class="page-heading"><button class="back-button" data-view="my-listings">←</button><h1>${listing ? 'Edit listing' : 'Create a listing'}</h1></div>
  <form id="createListingForm" class="listing-form">
    <div class="form-step"><span>1</span><strong>Basic information</strong></div>
    <label>Listing title<input name="title" required maxlength="120" placeholder="e.g. Mountain bicycle" value="${field('title')}"></label>
    <label>Description<textarea name="description" required maxlength="3000" placeholder="Describe the item or service">${field('description')}</textarea></label>
    <div class="form-grid"><label>Listing type<select name="listing_type"><option ${listing?.listing_type === 'Goods' ? 'selected' : ''}>Goods</option><option ${listing?.listing_type === 'Service' ? 'selected' : ''}>Service</option></select></label><label>Condition<select name="condition">${['New', 'Like New', 'Good', 'Fair'].map(condition => `<option ${listing?.condition === condition ? 'selected' : ''}>${condition}</option>`).join('')}</select></label></div>
    <label>Category<select name="category_id"><option value="">Choose category</option>${categories.map(category => `<option value="${escapeHtml(category.id)}" ${listing?.category_id === category.id ? 'selected' : ''}>${escapeHtml(category.name)}</option>`).join('')}</select></label>
    <label>Photos<input name="images" id="listingImages" type="file" accept="image/jpeg,image/png,image/webp" multiple ${listing ? '' : ''}><small>Up to 5 photos, 5 MB each. JPEG, PNG, or WebP.</small></label>
    <div id="imagePreviews" class="image-previews"></div>
    <div class="form-step"><span>2</span><strong>What would you like in return?</strong></div>
    <label>Desired item or service<input name="desired_exchange" required maxlength="500" placeholder="Example: Laptop, books, or similar items" value="${field('desired_exchange')}"></label>
    <label>Exchange conditions<textarea name="exchange_conditions" maxlength="500" placeholder="Optional pickup or meetup preferences">${field('exchange_conditions')}</textarea></label>
    <div class="form-grid"><label>Barangay<input name="barangay" maxlength="100" placeholder="Barangay" value="${field('barangay')}"></label><label>Quantity<input name="quantity" type="number" min="1" value="${field('quantity', '1')}"></label></div>
    <div class="form-step"><span>3</span><strong>Approximate location</strong></div>
    <p class="privacy-note">Exact residential coordinates are not publicly displayed.</p>
    <div class="form-grid"><label>Latitude<input name="latitude" id="latitude" type="number" step="any" value="${field('latitude', '')}" required></label><label>Longitude<input name="longitude" id="longitude" type="number" step="any" value="${field('longitude', '')}" required></label></div>
    <button class="btn btn-primary" type="button" id="currentLocation">Use my current location</button>
    <button class="btn btn-primary publish-btn" type="submit">${listing ? 'Save changes' : 'Publish listing'}</button>
  </form></div>`;
}

function myListingsView() {
  return `<div class="content"><div class="page-heading"><h1>My Listings</h1><button class="btn btn-primary" data-action="create">Create listing</button></div>
    <div class="profile-tabs"><button class="chip active" data-status-tab="active">Active</button><button class="chip" data-status-tab="unavailable">Unavailable</button><button class="chip" data-status-tab="Archived">Archived</button></div>
    <div class="listing-stack" id="myListingsList"><p class="empty-state">Loading your listings…</p></div>
  </div>`;
}

function messagesView() {
  return `<div class="content"><div class="page-heading"><h1>Messages</h1></div><div class="conversation-list" id="conversationList"><p class="empty-state">Loading conversations…</p></div></div>`;
}

function profileView() {
  const profile = currentProfile || {};
  return `<div class="content"><div class="profile-header"><img class="profile-photo-large" src="${escapeHtml(profile.avatar_url || '')}" alt=""><h1>${escapeHtml(profile.display_name || 'Your profile')}</h1><p>${escapeHtml([profile.barangay, profile.city].filter(Boolean).join(', '))}</p><span class="verified">${profile.verified ? '✓ Verified member' : 'Email verified'}</span><p>${escapeHtml(profile.bio || 'Add a short bio to tell your community about yourself.')}</p><button class="btn btn-secondary" data-action="edit-profile">Edit profile</button></div>
  <div class="reputation-grid"><article><strong>${profile.average_rating ?? '—'}</strong><span>Average rating</span></article><article><strong>${profile.completed_transactions ?? 0}</strong><span>Completed exchanges</span></article><article><strong>${profile.total_reviews ?? 0}</strong><span>Total reviews</span></article></div>
  <div class="profile-tabs"><button class="chip active" data-profile-tab="listings">Listings</button><button class="chip" data-profile-tab="reviews">Reviews</button></div>
  <div class="settings-list"><button data-action="my-listings">My listings <span>›</span></button><button data-action="proposals">My proposals <span>›</span></button><button data-action="transactions">My transactions <span>›</span></button><button data-action="admin" id="adminMenu">Administrator dashboard <span>›</span></button><button data-action="logout" class="danger">Sign out <span>›</span></button></div></div>`;
}

function editProfileView() {
  const profile = currentProfile || {};
  const value = (key) => escapeHtml(profile[key] || '');
  return `<div class="content"><div class="page-heading"><button class="back-button" data-view="profile">←</button><h1>Edit profile</h1></div>
    <form id="editProfileForm" class="listing-form">
      <label>Display name<input name="display_name" maxlength="200" value="${value('display_name')}" required></label>
      <label>Full name<input name="full_name" maxlength="200" value="${value('full_name')}"></label>
      <label>About me<textarea name="bio" maxlength="1000" rows="4">${value('bio')}</textarea></label>
      <label>Profile image URL<input name="avatar_url" type="url" maxlength="200" value="${value('avatar_url')}" placeholder="https://"></label>
      <div class="form-grid"><label>City<input name="city" maxlength="200" value="${value('city')}"></label><label>Barangay<input name="barangay" maxlength="200" value="${value('barangay')}"></label></div>
      <label>Preferred search radius<select name="preferred_radius">${[1, 3, 5, 10].map(radius => `<option value="${radius}" ${Number(profile.preferred_radius || 5) === radius ? 'selected' : ''}>${radius} km</option>`).join('')}</select></label>
      <div class="form-actions"><button type="button" class="btn btn-secondary" data-view="profile">Cancel</button><button type="submit" class="btn btn-primary">Save profile</button></div>
    </form></div>`;
}

function notificationsView() {
  return `<div class="content"><div class="page-heading"><h1>Notifications</h1><button class="text-button" id="markRead">Mark all as read</button></div><div class="activity-list" id="notificationsList"><p class="empty-state">Loading notifications…</p></div></div>`;
}

function proposalsView() {
  return `<div class="content"><div class="page-heading"><button class="back-button" data-view="home">←</button><h1>Barter proposals</h1></div><div class="profile-tabs"><button class="chip active" data-proposal-tab="received">Received</button><button class="chip" data-proposal-tab="sent">Sent</button></div><div id="proposalsList"><p class="empty-state">Loading proposals…</p></div></div>`;
}

function transactionsView() {
  return `<div class="content"><div class="page-heading"><button class="back-button" data-view="home">←</button><h1>Transactions</h1></div><div class="profile-tabs"><button class="chip active" data-transaction-tab="All">All</button><button class="chip" data-transaction-tab="Ongoing">Ongoing</button><button class="chip" data-transaction-tab="Completed">Completed</button><button class="chip" data-transaction-tab="Cancelled">Cancelled</button><button class="chip" data-transaction-tab="Disputed">Disputed</button></div><div id="transactionsList"><p class="empty-state">Loading transactions…</p></div></div>`;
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
  return `<div class="content"><div class="page-heading"><h1>Administrator</h1></div><div class="stats admin-stats"><article class="stat-card"><strong id="adminUsers">—</strong><span>Total Users</span></article><article class="stat-card"><strong id="adminListings">—</strong><span>Total Listings</span></article><article class="stat-card"><strong id="adminProposals">—</strong><span>Pending Proposals</span></article><article class="stat-card"><strong id="adminReports">—</strong><span>Pending Reports</span></article></div><div class="admin-menu"><p>User management, listing moderation, category management, and audit-log screens are not available yet.</p></div></div>`;
}

function listingDetailView(listing) {
  const image = listing.listing_images?.[0]?.image_url || '';
  const owner = listing.profiles || {};
  const ownListing = listing.owner_id === currentProfile?.id;
  return `<div class="detail-page"><button class="back-floating" id="detailBack" aria-label="Back">←</button><div class="detail-image"><img src="${escapeHtml(image)}" alt="${escapeHtml(listing.title)}"></div><div class="detail-content"><div class="detail-title"><div><span class="status available">${escapeHtml(listing.status || 'Available')}</span><h1>${escapeHtml(listing.title)}</h1></div><button class="text-button" id="reportListing">Report</button></div><p>${escapeHtml(listing.description)}</p><p class="detail-condition">${escapeHtml(listing.condition || listing.listing_type || 'Goods')} · Quantity ${escapeHtml(listing.quantity || 1)}</p><section class="wanted-card"><small>LOOKING FOR</small><strong>${escapeHtml(listing.desired_exchange)}</strong><span>${escapeHtml(listing.exchange_conditions || '')}</span></section><div class="owner-card"><span class="profile-photo">${escapeHtml((owner.display_name || 'U').slice(0, 2))}</span><div><strong>${escapeHtml(owner.display_name || 'Community member')} ${owner.verified ? '✓' : ''}</strong><small>Local member · ${escapeHtml(listing.barangay || 'Nearby')}</small></div><button class="text-button" id="viewOwnerProfile" data-id="${escapeHtml(listing.owner_id)}">View profile</button></div><p class="privacy-note">Approximate location: ${escapeHtml(listing.barangay || 'Nearby community')}. Exact residential coordinates are not public.</p></div><div class="detail-actions"><button class="btn btn-secondary" id="messageOwner" ${ownListing ? 'disabled' : ''}>Message Owner</button><button class="btn btn-primary" id="proposeBarter" ${ownListing || listing.status !== 'Available' ? 'disabled' : ''}>Propose Barter</button></div></div>`;
}

function renderView(view) {
  currentView = view;
  window.history.replaceState({}, '', view === 'login' || view === 'signup' ? `#${view}` : '#');
  document.body.classList.toggle('auth-page-active', ['login', 'signup', 'check-email'].includes(view));
  if (messagePollingTimer) {
    clearInterval(messagePollingTimer);
    messagePollingTimer = null;
  }
  document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === view));
  const renderers = { home: homeView, explore: exploreView, nearby: nearbyView, create: () => createView(editingListing), 'my-listings': myListingsView, messages: messagesView, profile: profileView, 'edit-profile': editProfileView, notifications: notificationsView, proposals: proposalsView, transactions: transactionsView, admin: adminView, login: () => authPageView('login'), signup: () => authPageView('signup'), 'check-email': checkEmailView };
  appMain.innerHTML = renderers[view] ? renderers[view]() : homeView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
  bindViewEvents(view);
}

function bindViewEvents(view) {
  appMain.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => renderView(button.dataset.view)));
  appMain.querySelectorAll('[data-action]').forEach(button => button.addEventListener('click', () => {
    const action = button.dataset.action;
    if (action === 'create') requireAuth(() => { editingListing = null; renderView('create'); });
    else if (action === 'mine' || action === 'my-listings') requireAuth(() => renderView('my-listings'));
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
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => refreshExplore({ search: event.target.value }), 250);
    });
    document.getElementById('openFilters')?.addEventListener('click', () => {
      const panel = document.getElementById('listingFilterPanel');
      panel.hidden = !panel.hidden;
    });
    document.getElementById('filterCondition')?.addEventListener('change', event => refreshExplore({ condition: event.target.value }));
    document.getElementById('filterBarangay')?.addEventListener('input', event => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => refreshExplore({ barangay: event.target.value.trim() }), 300);
    });
    document.getElementById('filterRadius')?.addEventListener('change', event => {
      if (userCoordinates) refreshExplore({ ...userCoordinates, radius: Number(event.target.value) });
    });
    document.getElementById('filterSort')?.addEventListener('change', event => {
      if (event.target.value === 'nearest' && !userCoordinates) {
        showToast('Enable your location to sort by distance.', 'info');
        event.target.value = 'newest';
        return;
      }
      refreshExplore({ sort: event.target.value });
    });
    document.getElementById('useExploreLocation')?.addEventListener('click', () => {
      if (!navigator.geolocation) {
        showToast('Location services are unavailable in this browser.', 'error');
        return;
      }
      navigator.geolocation.getCurrentPosition(position => {
        userCoordinates = { lat: position.coords.latitude, lng: position.coords.longitude };
        const radius = Number(document.getElementById('filterRadius')?.value || 5);
        refreshExplore({ ...userCoordinates, radius, sort: document.getElementById('filterSort')?.value || 'newest' });
        document.getElementById('useExploreLocation').textContent = 'Location enabled';
      }, () => showToast('Could not access your location. Check browser permissions and try again.', 'error'), { enableHighAccuracy: false, timeout: 10000 });
    });
    appMain.querySelectorAll('[data-category]').forEach(button => button.addEventListener('click', () => {
      activeExploreCategory = button.dataset.category;
      appMain.querySelectorAll('[data-category]').forEach(chip => chip.classList.toggle('active', chip === button));
      refreshExplore({ category: activeExploreCategory });
    }));
  }
  if (view === 'nearby') initializeMap();
  if (view === 'create') bindCreateListing();
  if (view === 'home') {
    if (authSession) loadHomeSummary();
    document.getElementById('homeSearch')?.addEventListener('input', event => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        const search = event.target.value.trim();
        if (search) { activeExploreCategory = ''; refreshExplore({ search }).then(() => renderView('explore')); }
      }, 350);
    });
  }
  if (view === 'my-listings') {
    loadMyListings();
    appMain.querySelectorAll('[data-status-tab]').forEach(button => button.addEventListener('click', () => {
      activeMyListingTab = button.dataset.statusTab;
      appMain.querySelectorAll('[data-status-tab]').forEach(tab => tab.classList.toggle('active', tab === button));
      renderMyListings();
    }));
  }
  if (view === 'messages') loadConversations();
  if (view === 'notifications') loadNotifications();
  if (view === 'proposals') {
    loadProposals();
    appMain.querySelectorAll('[data-proposal-tab]').forEach(button => button.addEventListener('click', () => {
      proposalTab = button.dataset.proposalTab;
      appMain.querySelectorAll('[data-proposal-tab]').forEach(tab => tab.classList.toggle('active', tab === button));
      loadProposals();
    }));
  }
  if (view === 'transactions') loadTransactions();
  if (view === 'profile') bindProfileView();
  if (view === 'edit-profile') bindEditProfileView();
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
  document.getElementById('messageOwner')?.addEventListener('click', () => requireAuth(async () => {
    try {
      const conversation = await api('/api/conversations', {
        method: 'POST',
        body: JSON.stringify({ participant_id: listing.owner_id })
      });
      await openConversation(conversation.id);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }));
  document.getElementById('proposeBarter')?.addEventListener('click', () => requireAuth(async () => {
    try {
      const own = await api('/api/listings?mine=true&status=Available&limit=100');
      if (!own.length) {
        showToast('Create an available listing before proposing a barter.', 'info');
        return;
      }
      const choices = own.map((item, index) => `${index + 1}. ${item.title}`).join('\n');
      const choice = Number(window.prompt(`Choose the listing you want to offer:\n${choices}`));
      if (!Number.isInteger(choice) || choice < 1 || choice > own.length) return;
      const message = window.prompt('Add a message to the owner (optional)') || '';
      await api('/api/proposals', {
        method: 'POST',
        body: JSON.stringify({ offered_listing_id: own[choice - 1].id, requested_listing_id: listing.id, message })
      });
      showToast('Barter proposal sent.', 'success');
      renderView('proposals');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }));
  document.getElementById('reportListing')?.addEventListener('click', () => requireAuth(async () => {
    const reason = window.prompt('Why are you reporting this listing?');
    if (!reason?.trim()) return;
    try {
      await api('/api/reports', { method: 'POST', body: JSON.stringify({ listing_id: listing.id, reported_user_id: listing.owner_id, reason }) });
      showToast('Report submitted for review.', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }));
  document.getElementById('viewOwnerProfile')?.addEventListener('click', () => openPublicProfile(listing.owner_id));
}

async function openPublicProfile(profileId) {
  try {
    const profile = await api(`/api/profiles/${encodeURIComponent(profileId)}`);
    appMain.innerHTML = `<div class="content"><div class="page-heading"><button class="back-button" id="backPublicProfile">←</button><h1>Community profile</h1></div><div class="profile-header"><img class="profile-photo-large" src="${escapeHtml(profile.avatar_url || '')}" alt=""><h1>${escapeHtml(profile.display_name || profile.full_name || 'Member')}</h1><p>${escapeHtml([profile.barangay, profile.city].filter(Boolean).join(', '))}</p><span class="verified">${profile.verified ? '✓ Verified member' : 'Community member'}</span><p>${escapeHtml(profile.bio || '')}</p><small>Member since ${escapeHtml(new Date(profile.created_at).toLocaleDateString())}</small></div><div class="reputation-grid"><article><strong>${profile.average_rating ?? '—'}</strong><span>Average rating</span></article><article><strong>${profile.completed_transactions ?? 0}</strong><span>Completed exchanges</span></article><article><strong>${profile.total_reviews ?? 0}</strong><span>Total reviews</span></article></div></div>`;
    document.getElementById('backPublicProfile').addEventListener('click', () => renderView('explore'));
  } catch (error) {
    showToast(error.message, 'error');
  }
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
  const imageInput = document.getElementById('listingImages');
  const previewArea = document.getElementById('imagePreviews');
  imageInput?.addEventListener('change', () => {
    const files = Array.from(imageInput.files || []);
    if (files.length > 5 || files.some(file => file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
      imageInput.value = '';
      previewArea.innerHTML = '';
      showToast('Choose up to 5 JPEG, PNG, or WebP images under 5 MB each.', 'error');
      return;
    }
    previewArea.innerHTML = files.map(file => `<img src="${URL.createObjectURL(file)}" alt="${escapeHtml(file.name)}">`).join('');
  });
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
      const form = event.currentTarget;
      const formData = new FormData(form);
      const payload = Object.fromEntries(formData.entries());
      delete payload.images;
      payload.quantity = Number(payload.quantity);
      payload.latitude = Number(payload.latitude);
      payload.longitude = Number(payload.longitude);
      const images = Array.from(imageInput?.files || []);
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = true;
      submit.textContent = editingListing ? 'Saving…' : 'Publishing…';
      try {
        const listing = editingListing
          ? await api(`/api/listings/${encodeURIComponent(editingListing.id)}`, { method: 'PATCH', body: JSON.stringify(payload) })
          : await api('/api/listings', { method: 'POST', body: JSON.stringify(payload) });
        if (images.length) {
          if (!supabaseClient || !currentProfile?.id) throw new Error('Image uploads require an authenticated Supabase session.');
          for (const [index, file] of images.entries()) {
            const path = `${currentProfile.id}/${listing.id}/${Date.now()}-${index}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
            const { error: uploadError } = await supabaseClient.storage.from('listing-images').upload(path, file, { contentType: file.type, upsert: false });
            if (uploadError) throw uploadError;
            const { data: publicUrl } = supabaseClient.storage.from('listing-images').getPublicUrl(path);
            const { error: imageError } = await supabaseClient.from('listing_images').insert({ listing_id: listing.id, image_url: publicUrl.publicUrl });
            if (imageError) throw imageError;
          }
        }
        await loadListings();
        showToast(editingListing ? 'Listing updated' : 'Listing published', 'success');
        editingListing = null;
        if (currentView === 'create') renderView('my-listings');
      } catch (error) {
        showToast(error.message, 'error');
      } finally {
        if (submit.isConnected) {
          submit.disabled = false;
          submit.textContent = editingListing ? 'Save changes' : 'Publish listing';
        }
      }
    });
  });
}

async function loadProposals() {
  const target = document.getElementById('proposalsList');
  if (!target) return;
  target.innerHTML = '<p class="empty-state">Loading proposals…</p>';
  try {
    const proposals = await api('/api/proposals');
    const userId = currentProfile?.id;
    const visible = proposals.filter(proposal => proposalTab === 'received'
      ? proposal.receiver_id === userId
      : proposal.sender_id === userId);
    if (!visible.length) {
      target.innerHTML = `<p class="empty-state">No ${proposalTab} proposals yet.</p>`;
      return;
    }
    target.innerHTML = visible.map(proposal => {
      const offeredTitle = proposal.offered_listing?.title || 'Offered listing';
      const requestedTitle = proposal.requested_listing?.title || 'Requested listing';
      const other = proposal.sender_id === userId ? proposal.receiver : proposal.sender;
      const canRespond = proposal.status === 'Pending' && proposal.receiver_id === userId;
      const canAcceptCounter = proposal.status === 'Counteroffered' && proposal.counteroffer_by !== userId;
      const sentPending = proposal.sender_id === userId && ['Pending', 'Counteroffered'].includes(proposal.status);
      return `<article class="proposal-card">
        <div class="proposal-users"><span class="profile-photo">${escapeHtml((other?.display_name || 'U').slice(0, 2))}</span><div><strong>${escapeHtml(other?.display_name || 'Community member')}</strong><small>${escapeHtml(new Date(proposal.created_at).toLocaleString())}</small></div><span class="status pending">${escapeHtml(proposal.status)}</span></div>
        <div class="proposal-items"><div><strong>OFFERED</strong><span>${escapeHtml(offeredTitle)}</span></div><b>⇄</b><div><strong>REQUESTED</strong><span>${escapeHtml(requestedTitle)}</span></div></div>
        ${proposal.message ? `<p>${escapeHtml(proposal.message)}</p>` : ''}
        ${proposal.counteroffer_message ? `<p class="privacy-note"><strong>Counteroffer:</strong> ${escapeHtml(proposal.counteroffer_message)}</p>` : ''}
        <div class="proposal-actions">
          ${canRespond ? `<button class="btn btn-secondary" data-proposal-action="Rejected" data-id="${escapeHtml(proposal.id)}">Reject</button><button class="btn btn-secondary" data-proposal-action="Counteroffered" data-id="${escapeHtml(proposal.id)}">Counteroffer</button><button class="btn btn-primary" data-proposal-action="Accepted" data-id="${escapeHtml(proposal.id)}">Accept</button>` : ''}
          ${canAcceptCounter ? `<button class="btn btn-secondary" data-proposal-action="Rejected" data-id="${escapeHtml(proposal.id)}">Reject</button><button class="btn btn-primary" data-proposal-action="Accepted" data-id="${escapeHtml(proposal.id)}">Accept counteroffer</button>` : ''}
          ${sentPending ? `<button class="btn btn-secondary" data-proposal-action="Cancelled" data-id="${escapeHtml(proposal.id)}">Cancel proposal</button>` : ''}
        </div>
      </article>`;
    }).join('');
    target.querySelectorAll('[data-proposal-action]').forEach(button => button.addEventListener('click', () => handleProposalAction(button)));
  } catch (error) {
    target.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
    showToast(error.message, 'error');
  }
}

async function handleProposalAction(button) {
  const status = button.dataset.proposalAction;
  let payload = { status };
  if (status === 'Counteroffered') {
    const counteroffer_message = window.prompt('What would you like to counteroffer?');
    if (!counteroffer_message?.trim()) return;
    payload.counteroffer_message = counteroffer_message.trim();
  }
  try {
    await api(`/api/proposals/${encodeURIComponent(button.dataset.id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
    showToast(`Proposal ${status.toLowerCase()}.`, 'success');
    await loadProposals();
    if (status === 'Accepted') {
      await loadTransactions();
      if (currentView !== 'transactions') renderView('transactions');
    }
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function loadConversations() {
  const target = document.getElementById('conversationList');
  if (!target) return;
  try {
    const conversations = await api('/api/conversations');
    if (!conversations.length) {
      target.innerHTML = '<p class="empty-state">No messages yet. Start a conversation from a listing.</p>';
      return;
    }
    target.innerHTML = conversations.map(conversation => {
      const isA = conversation.participant_a === currentProfile?.id;
      const other = isA ? conversation.participant_b_profile : conversation.participant_a_profile;
      return `<button class="conversation-row" data-conversation-id="${escapeHtml(conversation.id)}"><span class="profile-photo">${escapeHtml((other?.display_name || '?').slice(0, 2))}</span><span class="conversation-copy"><strong>${escapeHtml(other?.display_name || 'Community member')}</strong><span>${escapeHtml(conversation.last_message || 'Start the conversation')}</span></span><time>${escapeHtml(new Date(conversation.updated_at).toLocaleDateString())}</time></button>`;
    }).join('');
    target.querySelectorAll('[data-conversation-id]').forEach(button => button.addEventListener('click', () => openConversation(button.dataset.conversationId)));
  } catch (error) {
    target.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
    showToast(error.message, 'error');
  }
}

async function openConversation(conversationId) {
  try {
    const conversations = await api('/api/conversations');
    const conversation = conversations.find(item => String(item.id) === String(conversationId));
    if (!conversation) throw new Error('Conversation not found.');
    const isA = conversation.participant_a === currentProfile?.id;
    const other = isA ? conversation.participant_b_profile : conversation.participant_a_profile;
    appMain.innerHTML = `<div class="chat-page"><header class="chat-header"><button class="back-button" id="backConversations">←</button><span class="profile-photo">${escapeHtml((other?.display_name || '?').slice(0, 2))}</span><strong>${escapeHtml(other?.display_name || 'Community member')}</strong></header><div class="chat-messages" id="chatMessages"></div><form class="chat-compose" id="chatForm"><input name="body" maxlength="2000" placeholder="Write a message…" required aria-label="Message"><button class="btn btn-primary" type="submit">Send</button></form></div>`;
    document.getElementById('backConversations').addEventListener('click', () => renderView('messages'));
    const messagesTarget = document.getElementById('chatMessages');
    const refreshMessages = async () => {
      try {
        const messages = await api(`/api/conversations/${encodeURIComponent(conversationId)}/messages`);
        messagesTarget.innerHTML = messages.map(message => `<article class="chat-bubble ${message.sender_id === currentProfile?.id ? 'outgoing' : 'incoming'}"><p>${escapeHtml(message.body)}</p><time>${escapeHtml(new Date(message.created_at).toLocaleString())}${message.sender_id === currentProfile?.id && message.read ? ' · Read' : ''}</time></article>`).join('');
        messagesTarget.scrollTop = messagesTarget.scrollHeight;
      } catch (error) {
        showToast(error.message, 'error');
      }
    };
    document.getElementById('chatForm').addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const body = new FormData(form).get('body').toString().trim();
      if (!body) return;
      const send = form.querySelector('button');
      send.disabled = true;
      try {
        await api(`/api/conversations/${encodeURIComponent(conversationId)}/messages`, { method: 'POST', body: JSON.stringify({ body }) });
        form.reset();
        await refreshMessages();
      } catch (error) {
        showToast(error.message, 'error');
      } finally {
        send.disabled = false;
      }
    });
    await refreshMessages();
    messagePollingTimer = setInterval(refreshMessages, 7000);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function loadNotifications() {
  const target = document.getElementById('notificationsList');
  if (!target) return;
  try {
    const notifications = await api('/api/notifications');
    const unread = notifications.filter(notification => !notification.read).length;
    const count = document.getElementById('notificationCount');
    count.textContent = unread > 9 ? '9+' : unread;
    count.hidden = unread === 0;
    target.innerHTML = notifications.length ? notifications.map(notification => `<article class="activity-item ${notification.read ? '' : 'unread'}"><span class="activity-icon">${notification.type === 'message' ? '✉' : '⇄'}</span><div class="activity-copy"><strong>${escapeHtml(notification.title)}</strong><span>${escapeHtml(notification.description || '')} · ${escapeHtml(new Date(notification.created_at).toLocaleString())}</span></div></article>`).join('') : '<p class="empty-state">You have no notifications yet.</p>';
    document.getElementById('markRead')?.addEventListener('click', async () => {
      try {
        await api('/api/notifications/read-all', { method: 'PATCH', body: '{}' });
        await loadNotifications();
      } catch (error) {
        showToast(error.message, 'error');
      }
    });
  } catch (error) {
    target.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
    showToast(error.message, 'error');
  }
}

async function loadTransactions() {
  const target = document.getElementById('transactionsList');
  if (!target) return;
  try {
    const transactions = await api('/api/transactions');
    target.innerHTML = transactions.length ? transactions.map(transaction => {
      const proposal = transaction.proposal || {};
      const firstTitle = proposal.offered_listing?.title || 'Offered listing';
      const secondTitle = proposal.requested_listing?.title || 'Requested listing';
      const canConfirm = transaction.status === 'Meetup Scheduled' || transaction.status === 'Awaiting Confirmation';
      const hasConfirmed = transaction.participant_a === currentProfile?.id ? transaction.confirmed_by_a : transaction.confirmed_by_b;
      return `<article class="transaction-card"><div class="transaction-top"><strong>${escapeHtml(String(transaction.id).slice(0, 8).toUpperCase())}</strong><span class="status scheduled">${escapeHtml(transaction.status)}</span></div>
        <p>${escapeHtml(firstTitle)} ⇄ ${escapeHtml(secondTitle)}</p><small>${transaction.meetup_date ? `Meetup: ${escapeHtml(new Date(transaction.meetup_date).toLocaleString())} · ${escapeHtml(transaction.meetup_location || '')}` : 'Meetup not scheduled'}</small>
        <div class="progress-track"><span class="done"></span><span class="${transaction.meetup_date ? 'done' : ''}"></span><span class="${canConfirm || transaction.status === 'Completed' ? 'done' : ''}"></span><span class="${transaction.status === 'Completed' ? 'done' : ''}"></span></div>
        <div class="transaction-actions">
          ${!['Completed', 'Cancelled', 'Disputed'].includes(transaction.status) ? `<button class="btn btn-secondary" data-transaction-action="schedule" data-id="${escapeHtml(transaction.id)}">Schedule meetup</button><button class="btn btn-secondary" data-transaction-action="Disputed" data-id="${escapeHtml(transaction.id)}">Report issue</button>` : ''}
          ${canConfirm && !hasConfirmed ? `<button class="btn btn-primary" data-transaction-action="confirm" data-id="${escapeHtml(transaction.id)}">Confirm exchange</button>` : ''}
          ${transaction.status === 'Completed' ? `<button class="btn btn-primary" data-transaction-action="review" data-id="${escapeHtml(transaction.id)}">Leave review</button>` : ''}
        </div></article>`;
    }).join('') : '<p class="empty-state">Your accepted exchanges will appear here.</p>';
    target.querySelectorAll('[data-transaction-action]').forEach(button => button.addEventListener('click', () => handleTransactionAction(button)));
    appMain.querySelectorAll('[data-transaction-tab]').forEach(button => button.addEventListener('click', () => {
      appMain.querySelectorAll('[data-transaction-tab]').forEach(tab => tab.classList.toggle('active', tab === button));
      const selected = button.dataset.transactionTab;
      target.querySelectorAll('.transaction-card').forEach(card => {
        const status = card.querySelector('.status')?.textContent;
        const active = !['Completed', 'Cancelled', 'Disputed'].includes(status);
        card.hidden = selected === 'All' ? false : selected === 'Ongoing' ? !active : selected === 'Completed' ? status !== 'Completed' : status !== selected;
      });
    }));
  } catch (error) {
    target.innerHTML = `<p class="empty-state">${escapeHtml(error.message)}</p>`;
    showToast(error.message, 'error');
  }
}

async function handleTransactionAction(button) {
  const id = button.dataset.id;
  const action = button.dataset.transactionAction;
  try {
    if (action === 'schedule') {
      const date = window.prompt('Meetup date and time (example: 2026-12-10 15:00)');
      if (!date) return;
      const location = window.prompt('Agreed meetup location (shared privately with participants)');
      if (!location) return;
      const notes = window.prompt('Additional meetup instructions (optional)') || '';
      await api(`/api/transactions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ meetup_date: new Date(date).toISOString(), meetup_location: location, meetup_notes: notes, status: 'Meetup Scheduled' })
      });
    } else if (action === 'confirm') {
      if (!window.confirm('Confirm that this barter exchange is complete? The other participant must confirm too.')) return;
      await api(`/api/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ confirm_completion: true }) });
    } else if (action === 'review') {
      const rating = Number(window.prompt('Rate your trading partner from 1 to 5 stars'));
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) return;
      const comment = window.prompt('Write a short review') || '';
      await api('/api/reviews', { method: 'POST', body: JSON.stringify({ transaction_id: id, rating, comment }) });
    } else if (action === 'Disputed') {
      const reason = window.prompt('Describe the issue with this exchange');
      if (!reason) return;
      await api(`/api/transactions/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ status: 'Disputed' }) });
      await api('/api/reports', { method: 'POST', body: JSON.stringify({ reason: `Transaction ${id}: ${reason}` }) });
    }
    showToast('Transaction updated.', 'success');
    await loadTransactions();
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function bindProfileView() {
  appMain.querySelector('[data-action="edit-profile"]')?.addEventListener('click', () => renderView('edit-profile'));
  appMain.querySelector('[data-profile-tab="listings"]')?.addEventListener('click', () => renderView('my-listings'));
  appMain.querySelector('[data-profile-tab="reviews"]')?.addEventListener('click', loadMyReviews);
}

function bindEditProfileView() {
  appMain.querySelector('#editProfileForm')?.addEventListener('submit', async event => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const update = Object.fromEntries(formData.entries());
    update.preferred_radius = Number(update.preferred_radius);
    const submit = event.currentTarget.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      currentProfile = await api('/api/profiles/me', { method: 'PATCH', body: JSON.stringify(update) });
      showToast('Profile saved.', 'success');
      renderView('profile');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      if (submit.isConnected) submit.disabled = false;
    }
  });
}

async function loadMyReviews() {
  const { data: reviews, error } = await supabaseClient.from('reviews')
    .select('rating,comment,created_at')
    .eq('reviewee_id', currentProfile.id)
    .order('created_at', { ascending: false });
  if (error) { showToast(error.message, 'error'); return; }
  const target = document.querySelector('.profile-header');
  if (target) target.insertAdjacentHTML('afterend', `<div class="activity-list review-list">${reviews.length ? reviews.map(review => `<article class="activity-item"><span class="activity-icon">${review.rating}★</span><div class="activity-copy"><strong>${'★'.repeat(review.rating)}</strong><span>${escapeHtml(review.comment || 'No written comment')} · ${escapeHtml(new Date(review.created_at).toLocaleDateString())}</span></div></article>`).join('') : '<p class="empty-state">No reviews yet.</p>'}</div>`);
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
