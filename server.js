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
  const { category, status, search, barangay, limit = 30 } = req.query;
  let query = supabase.from('listings').select('*, listing_images(*), categories(name), wanted_items(*)');
  if (category) query = query.eq('category_id', category);
  if (status) query = query.eq('status', status);
  if (barangay) query = query.eq('barangay', barangay);
  if (search) query = query.or(`title.ilike.%${cleanText(search, 100)}%,description.ilike.%${cleanText(search, 100)}%`);
  const { data, error } = await query.order('created_at', { ascending: false }).limit(Math.min(Number(limit) || 30, 100));
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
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
  if (!req.body.latitude || !req.body.longitude) {
    return res.status(400).json({ error: 'Approximate listing location is required.' });
  }
  const db = getBearerClient(req);
  const { data, error } = await db.from('listings').insert([{
    owner_id: user.id,
    title,
    description,
    category_id: req.body.category_id || null,
    listing_type: req.body.listing_type === 'Service' ? 'Service' : 'Goods',
    condition: cleanText(req.body.condition, 30),
    quantity: Math.max(1, Number(req.body.quantity) || 1),
    desired_exchange: desired,
    exchange_conditions: cleanText(req.body.exchange_conditions, 500),
    barangay: cleanText(req.body.barangay, 100),
    latitude: Number(req.body.latitude),
    longitude: Number(req.body.longitude),
    status: 'Available'
  }]).select('*, listing_images(*), wanted_items(*)').single();
  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json(data);
});

app.patch('/api/listings/:id', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const allowed = ['title', 'description', 'category_id', 'condition', 'quantity', 'desired_exchange', 'exchange_conditions', 'barangay', 'status'];
  const update = {};
  allowed.forEach((key) => {
    if (req.body[key] !== undefined) update[key] = typeof req.body[key] === 'string' ? cleanText(req.body[key], 3000) : req.body[key];
  });
  const db = getBearerClient(req);
  const { data, error } = await db.from('listings').update(update).eq('id', req.params.id).eq('owner_id', user.id).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.delete('/api/listings/:id', requireAuth, async (req, res) => {
  const db = getBearerClient(req);
  const { error } = await db.from('listings').delete().eq('id', req.params.id);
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
  const { data, error } = await db.from('barter_proposals').select('*').or(`sender_id.eq.${user.id},receiver_id.eq.${user.id}`).order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data || []);
});

app.patch('/api/proposals/:id', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const status = cleanText(req.body.status, 30);
  if (!['Accepted', 'Rejected', 'Counteroffered', 'Cancelled', 'Expired'].includes(status)) {
    return res.status(400).json({ error: 'Invalid proposal status.' });
  }
  const db = getBearerClient(req);
  const { data: proposal, error: findError } = await db.from('barter_proposals').select('*').eq('id', req.params.id).single();
  if (findError) return res.status(404).json({ error: 'Proposal not found.' });
  if (proposal.sender_id !== user.id && proposal.receiver_id !== user.id) return res.status(403).json({ error: 'Not authorized.' });
  if (status === 'Accepted' && proposal.receiver_id !== user.id) return res.status(403).json({ error: 'Only the receiver can accept.' });
  const { data, error } = await db.from('barter_proposals').update({ status, updated_at: new Date().toISOString() }).eq('id', req.params.id).select().single();
  if (error) return res.status(500).json({ error: error.message });
  if (status === 'Accepted') {
    const { data: existing } = await db.from('transactions').select('id').eq('proposal_id', req.params.id).maybeSingle();
    if (!existing) {
      await db.from('transactions').insert([{
        proposal_id: req.params.id,
        participant_a: proposal.sender_id,
        participant_b: proposal.receiver_id,
        status: 'Awaiting Meetup'
      }]);
      await db.from('listings').update({ status: 'Pending Exchange' }).in('id', [proposal.offered_listing_id, proposal.requested_listing_id]);
    }
  }
  res.json(data);
});

app.get('/api/transactions', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('transactions').select('*').or(`participant_a.eq.${user.id},participant_b.eq.${user.id}`).order('updated_at', { ascending: false });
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
  const update = {};
  if (req.body.meetup_date) update.meetup_date = req.body.meetup_date;
  if (req.body.meetup_location) update.meetup_location = cleanText(req.body.meetup_location, 500);
  if (req.body.meetup_notes) update.meetup_notes = cleanText(req.body.meetup_notes, 1000);
  if (req.body.status && ['Meetup Scheduled', 'Awaiting Confirmation', 'Cancelled', 'Disputed'].includes(req.body.status)) update.status = req.body.status;
  if (req.body.confirm_completion === true) {
    update[`confirmed_by_${transaction.participant_a === user.id ? 'a' : 'b'}`] = true;
  }
  update.updated_at = new Date().toISOString();
  const { data, error } = await db.from('transactions').update(update).eq('id', req.params.id).select().single();
  if (error) return res.status(500).json({ error: error.message });
  if (data.confirmed_by_a && data.confirmed_by_b) {
    await db.from('transactions').update({ status: 'Completed', updated_at: new Date().toISOString() }).eq('id', req.params.id);
    const { data: proposal } = await db.from('barter_proposals').select('offered_listing_id,requested_listing_id').eq('id', data.proposal_id).single();
    if (proposal) await db.from('listings').update({ status: 'Exchanged' }).in('id', [proposal.offered_listing_id, proposal.requested_listing_id]);
  }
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
  res.json(data || { id: user.id, email: user.email, display_name: user.email?.split('@')[0] });
});

app.patch('/api/profiles/me', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const update = {};
  ['display_name', 'full_name', 'bio', 'city', 'barangay', 'avatar_url', 'preferred_radius'].forEach((key) => {
    if (req.body[key] !== undefined) update[key] = typeof req.body[key] === 'string' ? cleanText(req.body[key], key === 'bio' ? 1000 : 200) : req.body[key];
  });
  const { data, error } = await db.from('profiles').upsert([{ id: user.id, email: user.email, ...update }], { onConflict: 'id' }).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.get('/api/conversations', requireAuth, async (req, res) => {
  const user = await authUser(req);
  if (!user) return res.status(401).json({ error: 'Invalid or expired session.' });
  const db = getBearerClient(req);
  const { data, error } = await db.from('conversations').select('*').or(`participant_a.eq.${user.id},participant_b.eq.${user.id}`).order('updated_at', { ascending: false });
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
  await db.from('messages').update({ read: true }).eq('conversation_id', req.params.id).neq('sender_id', user.id);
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
  await db.from('conversations').update({ updated_at: new Date().toISOString(), last_message: body }).eq('id', req.params.id);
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
  const { data: profile } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (profile?.role !== 'Admin') return res.status(403).json({ error: 'Administrator access required.' });
  const [users, listings, proposals, transactions, reports] = await Promise.all([
    db.from('profiles').select('id', { count: 'exact', head: true }),
    db.from('listings').select('id', { count: 'exact', head: true }),
    db.from('barter_proposals').select('id', { count: 'exact', head: true }).eq('status', 'Pending'),
    db.from('transactions').select('id', { count: 'exact', head: true }).eq('status', 'Completed'),
    db.from('reports').select('id', { count: 'exact', head: true }).eq('status', 'Pending')
  ]);
  res.json({
    users: users.count || 0,
    listings: listings.count || 0,
    pendingProposals: proposals.count || 0,
    completedTransactions: transactions.count || 0,
    pendingReports: reports.count || 0
  });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});