require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

const getBearerClient = (req) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return supabase;
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } }
  });
};

const cleanText = (value, max = 2000) => {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/[<>]/g, '').slice(0, max);
};

app.get('/api/config', (req, res) => {
  res.json({ supabaseUrl: process.env.SUPABASE_URL, supabaseKey: process.env.SUPABASE_KEY });
});

const requireAuth = (req, res, next) => {
  if (!req.headers.authorization?.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required.' });
  }
  next();
};

const authUser = async (req) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  if (error) return null;
  if (!data.user?.email_confirmed_at) return null;
  const db = getBearerClient(req);
  const { data: profile } = await db.from('profiles').select('suspended').eq('id', data.user.id).maybeSingle();
  if (profile?.suspended) return null;
  return data.user;
};



// GET /api/items -> 200 OK
app.get('/api/items', async (req, res) => {
  const { data, error } = await supabase
    .from('items')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.status(200).json(data);
});

// POST /api/items -> 201 Created or 400 Bad Request
app.post('/api/items', async (req, res) => {
  const { name, description } = req.body;

  if (!name || name.trim() === '') {
    return res.status(400).json({ error: 'Item name is required.' });
  }

  const { data, error } = await supabase
    .from('items')
    .insert([{ name: name.trim(), description: description?.trim() || '' }])
    .select();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data[0]);
});

app.get('/api/categories', async (req, res) => {
  const { data, error } = await supabase.from('categories').select('*').eq('active', true).order('name');
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.get('/api/listings', async (req, res) => {
  const { category, status, search, barangay, condition, limit = 30, offset = 0, mine, lat, lng, radius } = req.query;
  let user = null;
  if (mine === 'true') {
    user = await authUser(req);
    if (!user) return res.status(401).json({ error: 'A confirmed account is required.' });
  }
  const db = user ? getBearerClient(req) : supabase;
  const normalizedSearch = cleanText(search, 100).replace(/[^\p{L}\p{N}\s-]/gu, ' ').trim();
  const latitude = Number(lat);
  const longitude = Number(lng);
  const hasLatitude = lat !== undefined;
  const hasLongitude = lng !== undefined;
  if (hasLatitude !== hasLongitude || (hasLatitude && (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180))) {
    return res.status(400).json({ error: 'A valid latitude and longitude pair is required.' });
  }
  const requestedRadius = radius === undefined ? null : Number(radius);
  if (requestedRadius !== null && (!Number.isInteger(requestedRadius) || requestedRadius < 1 || requestedRadius > 10)) {
    return res.status(400).json({ error: 'Search radius must be between 1 and 10 kilometers.' });
  }
  const { data, error } = await db.rpc('search_public_listings', {
    p_category_id: category || null,
    p_status: status || null,
    p_condition: condition || null,
    p_barangay: barangay ? cleanText(barangay, 100) : null,
    p_search: normalizedSearch || null,
    p_lat: Number.isFinite(latitude) ? latitude : null,
    p_lng: Number.isFinite(longitude) ? longitude : null,
    p_radius: requestedRadius,
    p_owner_id: user?.id || null,
    p_sort: req.query.sort === 'nearest' ? 'nearest' : 'newest',
    p_limit: Math.min(Number(limit) || 30, 100),
    p_offset: Math.max(Number(offset) || 0, 0)
  });
  if (error) return res.status(500).json({ error: error.message });
  res.json((data || []).map((row) => row.listing));
});

app.get('/api/summary', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'A confirmed account is required.' });
  const db = getBearerClient(req);
  const [listings, proposals, transactions] = await Promise.all([
    db.from('listings').select('id,status', { count: 'exact' }).eq('owner_id', user.id),
    db.from('barter_proposals').select('id,status,receiver_id').or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`),
    db.from('transactions').select('id,status').or(`participant_a.eq.${user.id},participant_b.eq.${user.id}`)
  ]);
  const errors = [listings.error, proposals.error, transactions.error].filter(Boolean);
  if (errors.length) return res.status(500).json({ error: errors[0].message });
  res.json({
    activeListings: (listings.data || []).filter((item) => item.status === 'Available').length,
    pendingProposals: (proposals.data || []).filter((item) => item.status === 'Pending' && item.receiver_id === user.id).length,
    ongoingTransactions: (transactions.data || []).filter((item) => !['Completed', 'Cancelled'].includes(item.status)).length,
    completedTransactions: (transactions.data || []).filter((item) => item.status === 'Completed').length
  });
});

app.post('/api/listings', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const title = cleanText(req.body.title, 120);
  const description = cleanText(req.body.description, 3000);
  const desired = cleanText(req.body.desired_exchange, 500);
  if (!title || !description || !desired) {
    return res.status(400).json({ error: 'Title, description, and desired exchange are required.' });
  }
  const latitude = Number(req.body.latitude);
  const longitude = Number(req.body.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return res.status(400).json({ error: 'Approximate listing location is required.' });
  }
  const quantity = Number(req.body.quantity ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
    return res.status(400).json({ error: 'Quantity must be a positive whole number.' });
  }
  const db = getBearerClient(req);
  const { data, error } = await db.from('listings').insert([{
    owner_id: user.id,
    title,
    description,
    category_id: req.body.category_id || null,
    listing_type: req.body.listing_type === 'Service' ? 'Service' : 'Goods',
    condition: cleanText(req.body.condition, 30),
    quantity,
    desired_exchange: desired,
    exchange_conditions: cleanText(req.body.exchange_conditions, 500),
    barangay: cleanText(req.body.barangay, 100),
    latitude,
    longitude,
    status: 'Available'
  }]).select('id,owner_id,category_id,title,description,listing_type,condition,quantity,desired_exchange,exchange_conditions,barangay,status,created_at,updated_at,listing_images(*),wanted_items(*)').single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

app.patch('/api/listings/:id', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const allowed = ['title', 'description', 'category_id', 'listing_type', 'condition', 'quantity', 'desired_exchange', 'exchange_conditions', 'barangay', 'status', 'latitude', 'longitude'];
  const update = {};
  allowed.forEach((key) => {
    if (req.body[key] !== undefined) update[key] = typeof req.body[key] === 'string' ? cleanText(req.body[key], 3000) : req.body[key];
  });
  if (update.status && !['Available', 'Reserved', 'Archived'].includes(update.status)) {
    return res.status(400).json({ error: 'This listing status can only be changed by a barter transaction.' });
  }
  if (update.title !== undefined && !update.title) return res.status(400).json({ error: 'Listing title cannot be empty.' });
  if (update.description !== undefined && !update.description) return res.status(400).json({ error: 'Listing description cannot be empty.' });
  if (update.desired_exchange !== undefined && !update.desired_exchange) return res.status(400).json({ error: 'Desired exchange cannot be empty.' });
  if (update.quantity !== undefined && (!Number.isInteger(Number(update.quantity)) || Number(update.quantity) < 1 || Number(update.quantity) > 10000)) {
    return res.status(400).json({ error: 'Quantity must be a positive whole number.' });
  }
  const db = getBearerClient(req);
  const { error } = await db.rpc('update_owned_listing', { p_listing_id: req.params.id, p_payload: update });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ id: req.params.id, ...update });
});

app.delete('/api/listings/:id', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'A confirmed account is required.' });
  const db = getBearerClient(req);
  const { data: activeProposals, error: proposalError } = await db.from('barter_proposals')
    .select('id')
    .in('status', ['Pending', 'Counteroffered'])
    .or(`offered_listing_id.eq.${req.params.id},requested_listing_id.eq.${req.params.id}`);
  if (proposalError) return res.status(500).json({ error: proposalError.message });
  if (activeProposals?.length) return res.status(409).json({ error: 'This listing has an active barter proposal. Cancel or resolve it before deleting.' });
  const { error } = await db.from('listings').delete().eq('id', req.params.id).eq('owner_id', user.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).send();
});

app.post('/api/proposals', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const { offered_listing_id, requested_listing_id, message } = req.body;
  if (!offered_listing_id || !requested_listing_id) return res.status(400).json({ error: 'Both listings are required.' });
  const db = getBearerClient(req);
  const [offered, requested] = await Promise.all([
    db.from('listings').select('owner_id,status').eq('id', offered_listing_id).single(),
    db.from('listings').select('owner_id,status').eq('id', requested_listing_id).single()
  ]);
  if (offered.error || requested.error) return res.status(404).json({ error: 'Listing not found.' });
  if (offered.data.owner_id !== user.id) return res.status(403).json({ error: 'You can only offer one of your listings.' });
  if (requested.data.owner_id === user.id) return res.status(400).json({ error: 'You cannot propose a barter with your own listing.' });
  if (offered.data.status !== 'Available' || requested.data.status !== 'Available') return res.status(409).json({ error: 'One or both listings are unavailable.' });
  const { data, error } = await db.from('barter_proposals').insert([{
    sender_id: user.id,
    receiver_id: requested.data.owner_id,
    offered_listing_id,
    requested_listing_id,
    message: cleanText(message, 1000),
    status: 'Pending'
  }]).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

app.get('/api/proposals', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('barter_proposals')
    .select('*, offered_listing:listings!barter_proposals_offered_listing_id_fkey(id,title,description,listing_images(image_url)), requested_listing:listings!barter_proposals_requested_listing_id_fkey(id,title,description,listing_images(image_url)), sender:profiles!barter_proposals_sender_id_fkey(display_name,avatar_url), receiver:profiles!barter_proposals_receiver_id_fkey(display_name,avatar_url)')
    .or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.patch('/api/proposals/:id', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const status = cleanText(req.body.status, 30);
  if (!['Accepted', 'Rejected', 'Counteroffered', 'Cancelled'].includes(status)) {
    return res.status(400).json({ error: 'Invalid proposal status.' });
  }
  const db = getBearerClient(req);
  const { data: proposal, error: findError } = await db.from('barter_proposals').select('*').eq('id', req.params.id).single();
  if (findError) return res.status(404).json({ error: 'Proposal not found.' });
  if (proposal.sender_id !== user.id && proposal.receiver_id !== user.id) return res.status(403).json({ error: 'Not authorized.' });
  if (status === 'Cancelled' && proposal.sender_id !== user.id) {
    return res.status(403).json({ error: 'Only the sender can cancel this proposal.' });
  }
  if (proposal.status === 'Pending' && ['Accepted', 'Rejected', 'Counteroffered'].includes(status) && proposal.receiver_id !== user.id) {
    return res.status(403).json({ error: 'Only the receiver can respond to this proposal.' });
  }
  if (proposal.status === 'Counteroffered' && ['Accepted', 'Rejected'].includes(status) && proposal.counteroffer_by === user.id) {
    return res.status(403).json({ error: 'Only the other participant can respond to this counteroffer.' });
  }
  if (proposal.status !== 'Pending' && !(proposal.status === 'Counteroffered' && ['Accepted', 'Rejected', 'Cancelled'].includes(status))) {
    return res.status(409).json({ error: 'This proposal can no longer be changed.' });
  }
  if (status === 'Counteroffered' && !cleanText(req.body.counteroffer_message, 1000)) {
    return res.status(400).json({ error: 'A counteroffer message is required.' });
  }
  if (status === 'Accepted') {
    const { error } = await db.rpc('accept_barter_proposal', { p_proposal_id: req.params.id });
    if (error) return res.status(409).json({ error: error.message });
  } else {
    const { error } = await db.rpc('respond_to_barter_proposal', {
      p_proposal_id: req.params.id,
      p_status: status,
      p_counteroffer_message: status === 'Counteroffered' ? cleanText(req.body.counteroffer_message, 1000) : null
    });
    if (error) return res.status(409).json({ error: error.message });
  }
  const { data, error } = await db.from('barter_proposals').select('*').eq('id', req.params.id).single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.get('/api/transactions', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('transactions')
    .select('*, proposal:barter_proposals!transactions_proposal_id_fkey(id,offered_listing_id,requested_listing_id,offered_listing:listings!barter_proposals_offered_listing_id_fkey(title),requested_listing:listings!barter_proposals_requested_listing_id_fkey(title))')
    .or(`participant_a.eq.${user.id},participant_b.eq.${user.id}`)
    .order('updated_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.patch('/api/transactions/:id', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data: transaction, error: findError } = await db.from('transactions').select('*').eq('id', req.params.id).single();
  if (findError) return res.status(404).json({ error: 'Transaction not found.' });
  if (![transaction.participant_a, transaction.participant_b].includes(user.id)) return res.status(403).json({ error: 'Not authorized.' });
  let action;
  if (req.body.confirm_completion === true) action = 'confirm';
  else if (req.body.status === 'Cancelled') action = 'cancel';
  else if (req.body.status === 'Disputed') action = 'dispute';
  else if (req.body.meetup_date || req.body.meetup_location) action = 'schedule';
  else return res.status(400).json({ error: 'A supported transaction action is required.' });
  const { error } = await db.rpc('update_barter_transaction', {
    p_transaction_id: req.params.id,
    p_action: action,
    p_meetup_date: action === 'schedule' ? req.body.meetup_date : null,
    p_meetup_location: action === 'schedule' ? cleanText(req.body.meetup_location, 500) : null,
    p_meetup_notes: action === 'schedule' ? cleanText(req.body.meetup_notes, 1000) : null
  });
  if (error) return res.status(500).json({ error: error.message });
  const { data, error: refreshError } = await db.from('transactions').select('*').eq('id', req.params.id).single();
  if (refreshError) return res.status(500).json({ error: refreshError.message });
  res.json(data);
});

app.post('/api/reviews', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const { transaction_id, rating, comment } = req.body;
  if (!transaction_id || !Number.isInteger(Number(rating)) || Number(rating) < 1 || Number(rating) > 5) {
    return res.status(400).json({ error: 'A transaction and rating from 1 to 5 are required.' });
  }
  const db = getBearerClient(req);
  const { data: transaction, error } = await db.from('transactions').select('*').eq('id', transaction_id).eq('status', 'Completed').single();
  if (error) return res.status(404).json({ error: 'Completed transaction not found.' });
  if (![transaction.participant_a, transaction.participant_b].includes(user.id)) return res.status(403).json({ error: 'Only transaction participants may review.' });
  const reviewee = transaction.participant_a === user.id ? transaction.participant_b : transaction.participant_a;
  const { data, error: reviewError } = await db.from('reviews').insert([{
    transaction_id,
    reviewer_id: user.id,
    reviewee_id: reviewee,
    rating: Number(rating),
    comment: cleanText(comment, 1000)
  }]).select().single();
  if (reviewError) return res.status(500).json({ error: reviewError.message });
  res.status(201).json(data);
});

app.post('/api/reports', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const reason = cleanText(req.body.reason, 500);
  if (!reason) return res.status(400).json({ error: 'A report reason is required.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('reports').insert([{
    reporter_id: user.id,
    reported_user_id: req.body.reported_user_id || null,
    listing_id: req.body.listing_id || null,
    reason,
    status: 'Pending'
  }]).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

app.get('/api/profiles/me', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  const [reviews, transactions] = await Promise.all([
    db.from('reviews').select('rating').eq('reviewee_id', user.id),
    db.from('transactions').select('id').eq('status', 'Completed').or(`participant_a.eq.${user.id},participant_b.eq.${user.id}`)
  ]);
  if (reviews.error || transactions.error) return res.status(500).json({ error: reviews.error?.message || transactions.error.message });
  const ratings = reviews.data || [];
  res.json({
    ...(data || { id: user.id, email: user.email, display_name: user.email?.split('@')[0] }),
    average_rating: ratings.length ? Number((ratings.reduce((sum, review) => sum + review.rating, 0) / ratings.length).toFixed(1)) : null,
    total_reviews: ratings.length,
    completed_transactions: transactions.data?.length || 0
  });
});

app.get('/api/profiles/:id', async (req, res) => {
  const { data: profile, error } = await supabase.rpc('public_profile_summary', { p_profile_id: req.params.id });
  if (error) return res.status(500).json({ error: error.message });
  if (!profile) return res.status(404).json({ error: 'Profile not found.' });
  res.json(profile);
});

app.patch('/api/profiles/me', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const update = {};
  ['display_name', 'full_name', 'bio', 'city', 'barangay', 'avatar_url', 'preferred_radius'].forEach((key) => {
    if (req.body[key] !== undefined) update[key] = typeof req.body[key] === 'string' ? cleanText(req.body[key], key === 'bio' ? 1000 : 200) : req.body[key];
  });
  if (update.preferred_radius !== undefined && ![1, 3, 5, 10].includes(Number(update.preferred_radius))) {
    return res.status(400).json({ error: 'Preferred radius must be 1, 3, 5, or 10 kilometers.' });
  }
  if (update.preferred_radius !== undefined) update.preferred_radius = Number(update.preferred_radius);
  const { data, error } = await db.from('profiles').update(update).eq('id', user.id).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.get('/api/conversations', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('conversations')
    .select('*, participant_a_profile:profiles!conversations_participant_a_fkey(display_name,avatar_url), participant_b_profile:profiles!conversations_participant_b_fkey(display_name,avatar_url)')
    .or(`participant_a.eq.${user.id},participant_b.eq.${user.id}`)
    .order('updated_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.post('/api/conversations', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const otherId = cleanText(req.body.participant_id, 100);
  if (!otherId) return res.status(400).json({ error: 'Participant is required.' });
  const db = getBearerClient(req);
  const participantA = user.id < otherId ? user.id : otherId;
  const participantB = user.id < otherId ? otherId : user.id;
  let { data, error } = await db.from('conversations').select('*').eq('participant_a', participantA).eq('participant_b', participantB).maybeSingle();
  if (error) return res.status(500).json({ error: error.message });
  if (!data) {
    const created = await db.from('conversations').insert([{ participant_a: participantA, participant_b: participantB }]).select().single();
    data = created.data;
    if (created.error) return res.status(500).json({ error: created.error.message });
  }
  res.status(201).json(data);
});

app.get('/api/conversations/:id/messages', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data: conversation, error: conversationError } = await db.from('conversations').select('*').eq('id', req.params.id).single();
  if (conversationError) return res.status(404).json({ error: 'Conversation not found.' });
  if (![conversation.participant_a, conversation.participant_b].includes(user.id)) return res.status(403).json({ error: 'Not authorized.' });
  const { data, error } = await db.from('messages').select('*').eq('conversation_id', req.params.id).order('created_at');
  if (error) return res.status(500).json({ error: error.message });
  const { error: readError } = await db.from('messages').update({ read: true }).eq('conversation_id', req.params.id).neq('sender_id', user.id);
  if (readError) return res.status(500).json({ error: readError.message });
  res.json(data || []);
});

app.post('/api/conversations/:id/messages', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const body = cleanText(req.body.body, 2000);
  if (!body) return res.status(400).json({ error: 'Message cannot be empty.' });
  const db = getBearerClient(req);
  const { data: conversation, error: conversationError } = await db.from('conversations').select('*').eq('id', req.params.id).single();
  if (conversationError) return res.status(404).json({ error: 'Conversation not found.' });
  if (![conversation.participant_a, conversation.participant_b].includes(user.id)) return res.status(403).json({ error: 'Not authorized.' });
  const { data, error } = await db.from('messages').insert([{ conversation_id: req.params.id, sender_id: user.id, body }]).select().single();
  if (error) return res.status(500).json({ error: error.message });
  const { error: conversationUpdateError } = await db.from('conversations')
    .update({ updated_at: new Date().toISOString(), last_message: body })
    .eq('id', req.params.id);
  if (conversationUpdateError) return res.status(500).json({ error: conversationUpdateError.message });
  res.status(201).json(data);
});

app.get('/api/notifications', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('notifications').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100);
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.patch('/api/notifications/read-all', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { error } = await db.from('notifications').update({ read: true }).eq('user_id', user.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ success: true });
});

app.get('/api/admin/stats', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.rpc('get_barter_admin_stats');
  if (error) return res.status(error.message.includes('Administrator') ? 403 : 500).json({ error: error.message });
  res.json(data);
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});