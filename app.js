(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = u => /^(https?:\/\/|data:image\/|blob:)/i.test(u || '') ? u : '';
const KIND = {restaurant:'Restaurant', snack:'Snack', food:'Food item', recipe:'Recipe'};
const VERDICT = {worth:'Worth every penny', fair:'Good for the price', deal:'Only on a deal', skip:'Skip it'};
const DIET = {vegetarian:'Vegetarian', vegan:'Vegan', ask:'Veggie if you ask'};
const cfg = window.WG_CONFIG || {};
const live = !!cfg.url;
const sb = live && window.supabase ? window.supabase.createClient(cfg.url, cfg.key) : null;

const S = {posts:[], comments:[], tips:window.WG_TIPS || [], people:[], invites:[], me:null, loaded:!live, failed:false,
  pick:null, f:{kind:'', healthy:false, q:''}};
const owner = () => S.me?.role === 'owner';
const person = id => S.people.find(p => p.id === id);
const byOwner = p => !p.author_id || person(p.author_id)?.role === 'owner';  // no author yet: added before the owner's login existed

/* ---------- data: Supabase when connected, this browser when not ---------- */
const KEY = 'wg-preview';
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({posts:S.posts, comments:S.comments, tips:S.tips})); } catch { toast('This device is out of preview space'); } };
const ok = r => { if (r.error) throw r.error; return r.data; };
const db = {
  async load() {
    if (!live) {
      S.me = {id:'me', name:'Tiki', role:'owner'}; S.people = [S.me]; S.posts = structuredClone(window.WG_POSTS || []);
      try { Object.assign(S, JSON.parse(localStorage.getItem(KEY)) || {}); } catch {}
      return;
    }
    if (!sb) throw new Error('offline');
    const [po, co, ti, pe] = (await Promise.all([
      sb.from('posts').select('*').order('created_at', {ascending:false}).limit(1000),
      sb.from('comments').select('*').order('created_at').limit(1000),
      sb.from('tips').select('*').order('sort').order('cuisine'),
      sb.from('profiles').select('id,name,role')])).map(ok);
    Object.assign(S, {posts:po, comments:co, tips:ti, people:pe});
    const {data:{session}} = await sb.auth.getSession();
    S.me = session ? person(session.user.id) || null : null;
    S.invites = owner() ? ok(await sb.from('invites').select('*').eq('role','member').is('used_at', null).order('created_at', {ascending:false})) : [];
  },
  async save(t, row, id) {
    if (live) { ok(id ? await sb.from(t).update(row).eq('id', id).select().single() : await sb.from(t).insert(row).select().single()); return db.load(); }
    if (id) Object.assign(S[t].find(x => x.id === id), row);
    else S[t][t === 'posts' ? 'unshift' : 'push']({id:'p' + Date.now(), author_id:'me', created_at:new Date().toISOString(), ...row});
    keep();
  },
  async del(t, id, col = 'id') {
    if (live) { const d = ok(await sb.from(t).delete().eq(col, id).select()); if (!d.length) throw new Error('Nothing was removed. You may not have permission.'); return db.load(); }
    S[t] = S[t].filter(x => x[col] !== id); keep();
  },
  async upload(file) {
    const img = file.type.startsWith('image/') && file.type !== 'image/gif' ? await shrink(file) : file;
    if (!live) { if (!img.type.startsWith('image/')) throw new Error('Videos work once the database is connected.');
      return new Promise((y, n) => { const r = new FileReader(); r.onload = () => y(r.result); r.onerror = n; r.readAsDataURL(img); }); }
    if (img.size > 50 * 1048576) throw new Error('That video is over 50 MB. Trim it and try again.');
    const ext = {'image/jpeg':'jpg','image/gif':'gif','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm'}[img.type];
    if (!ext) throw new Error('Use a photo, or an MP4, MOV or WebM video.');
    const path = `${S.me.id}/${crypto.randomUUID()}.${ext}`;
    ok(await sb.storage.from('media').upload(path, img, {contentType:img.type, cacheControl:'31536000'}));
    return sb.storage.from('media').getPublicUrl(path).data.publicUrl;
  }
};
// Re-drawing the photo shrinks it and drops hidden data like GPS location.
async function shrink(file) {
  let b; try { b = await createImageBitmap(file); } catch { throw new Error("This browser can't read that photo. Try a JPG."); }
  const k = Math.min(1, (live ? 1600 : 700) / Math.max(b.width, b.height));
  const c = Object.assign(document.createElement('canvas'), {width:Math.round(b.width * k), height:Math.round(b.height * k)});
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(b, 0, 0, c.width, c.height);
  return new Promise(y => c.toBlob(y, 'image/jpeg', .84));
}

/* ---------- pieces ---------- */
const isVid = u => /\.(mp4|mov|webm)$/i.test(u);
const mediaTag = (u, full, alt) => isVid(u) ? `<video src="${esc(safeUrl(u))}" ${full ? 'controls' : 'muted'} playsinline preload="metadata"></video>` : `<img src="${esc(safeUrl(u))}" alt="${esc(alt)}" loading="lazy">`;
const tags = p => `<div class="tags">${p.verdict ? `<span class="tag ${p.verdict}">${VERDICT[p.verdict]}</span>` : ''}${p.diet ? `<span class="tag">${DIET[p.diet]}</span>` : ''}${p.healthy ? '<span class="tag">Healthy</span>' : ''}</div>`;
const meta = p => [KIND[p.kind], p.cuisine, p.place, p.price].filter(Boolean).map(esc).join(', ');
const card = p => `<article class="item"><div class="pic">${p.media?.length ? mediaTag(p.media[0], false, p.title) : `<span aria-hidden="true">${esc(p.title)}</span>`}</div>
  <h3><a href="#/p/${p.id}">${esc(p.title)}</a></h3><p class="meta">${meta(p)}${byOwner(p) ? '' : `, from ${esc(person(p.author_id)?.name || 'the crew')}`}</p>
  ${p.body ? `<p class="cut">${esc(p.body)}</p>` : ''}${tags(p)}</article>`;
const ticket = t => `<article class="ticket"><div class="row1"><h3>${esc(t.cuisine)}</h3><b>Say this</b></div>
  <blockquote>“${esc(t.ask)}”</blockquote>
  ${t.local_phrase ? `<div class="loc"><strong>${esc(t.local_phrase)}</strong>${t.local_say ? `<span>${esc(t.local_say)}</span>` : ''}</div>` : ''}
  <dl>${t.watch_for ? `<div><dt>Watch for</dt><dd>${esc(t.watch_for)}</dd></div>` : ''}${t.easy_win ? `<div><dt>Easy win</dt><dd>${esc(t.easy_win)}</dd></div>` : ''}</dl>
  <div class="acts"><button class="lnk" data-do="copytip" data-id="${t.id}">Copy it</button>${owner() ? `<button class="lnk" data-do="edittip" data-id="${t.id}">Edit</button>` : ''}</div></article>`;
const empty = (h, p, b = '') => `<div class="empty"><h3>${h}</h3><p>${p}</p>${b}</div>`;
const addBtn = (label, kind = '', status = 'tried') => S.me ? `<button class="btn" data-do="add" data-kind="${kind}" data-status="${status}">${label}</button>` : '';
const waiting = () => S.failed ? empty("The picks didn't load", 'Check your connection, then try again.', '<button class="btn alt" data-do="retry">Try again</button>') : S.loaded ? '' : '<p class="meta">Loading the picks…</p>';

/* ---------- pages ---------- */
const mine = () => S.posts.filter(p => p.status === 'tried' && byOwner(p));
const wants = () => S.posts.filter(p => p.status === 'want' && byOwner(p));
const crew = () => S.posts.filter(p => !byOwner(p));
const wantRow = p => `<li><div><h3><a href="#/p/${p.id}">${esc(p.title)}</a></h3><p class="meta">${meta(p)}</p></div>${S.me?.id === p.author_id ? `<button class="btn alt" data-do="tried" data-id="${p.id}">I tried it</button>` : ''}</li>`;

const pages = {
  home() {
    const t = S.tips.find(x => x.id === S.pick) || S.tips[0], m = mine().slice(0, 6), w = wants().slice(0, 5);
    return `<div class="hero"><div class="hero-in"><div><h1>Eat vegetarian anywhere. Just ask.</h1>
      <p class="sub">Most kitchens can leave out the fish sauce. They just need to hear it. Pick what you're craving and show your server the ticket.</p>
      <div class="chips" role="group" aria-label="Cuisine">${S.tips.map(x => `<button class="chip" data-do="pick" data-id="${x.id}" aria-pressed="${x.id === t?.id}">${esc(x.cuisine)}</button>`).join('')}</div></div>
      <div aria-live="polite">${t ? ticket(t) : ''}</div></div></div>
      <section><div class="head"><div><h2>Tastes good, worth the money</h2><p>Food I actually tried, with what it cost.</p></div>${addBtn('Add a pick')}</div>
      ${waiting() || (m.length ? `<div class="grid">${m.map(card).join('')}</div>` : empty('First picks are on the way', S.me ? 'Add the last thing you ate that was worth the money.' : 'The tasting has started. Check back soon.', addBtn('Add your first pick')))}</section>
      <section><div class="head"><div><h2>On my list to try</h2></div>${owner() ? addBtn('Add to the list', '', 'want') : ''}</div>
      ${waiting() || (w.length ? `<ul class="list">${w.map(wantRow).join('')}</ul>` : empty('Nothing on the list yet', owner() ? 'Save a spot, a snack or a recipe so you remember it.' : 'New places and foods to try will show up here.'))}</section>`;
  },
  picks() {
    const f = S.f, chip = (v, l) => `<button class="chip" data-do="kind" data-id="${v}" aria-pressed="${f.kind === v}">${l}</button>`;
    return `<section><div class="head"><div><h1>My picks</h1><p>My recs only, no comments. Just what tasted good and what it cost.</p></div>${owner() ? addBtn('Add a pick', f.kind) : ''}</div>
      <div class="bar">${chip('', 'Everything')}${chip('restaurant', 'Restaurants')}${chip('snack', 'Snacks')}${chip('food', 'Food items')}${chip('recipe', 'Recipes')}<button class="chip" data-do="healthy" aria-pressed="${f.healthy}">Healthy</button>
      <input type="search" id="q" aria-label="Search picks" placeholder="Search picks" value="${esc(f.q)}"></div><div id="results">${results()}</div></section>`;
  },
  list() {
    const w = wants();
    return `<section><div class="head"><div><h1>To try</h1><p>Spots, snacks and recipes I haven't gotten to yet.</p></div>${owner() ? addBtn('Add to the list', '', 'want') : ''}</div>
      ${waiting() || (w.length ? `<ul class="list">${w.map(wantRow).join('')}</ul>` : empty('Nothing on the list yet', owner() ? 'Save something the next time a friend says "you have to try this."' : 'New places and foods to try will show up here.'))}</section>`;
  },
  veggie() {
    return `<section><div class="head"><div><h1>Order veggie anywhere</h1><p>One clear sentence fixes most menus. Read it out loud, or hand over your phone.</p></div>${owner() ? '<button class="btn" data-do="edittip">Add a cuisine</button>' : ''}</div></section><div class="tickets">${S.tips.map(ticket).join('')}</div>`;
  },
  crew() {
    const c = crew(), inv = S.invites;
    return `<section><div class="head"><div><h1>The crew</h1><p>Recs from people I trust. You can only get in with an invite.</p></div>${S.me && !owner() ? addBtn('Add a rec') : ''}</div>
      ${waiting() || (c.length ? `<div class="grid">${c.map(card).join('')}</div>` : empty('No crew recs yet', owner() ? 'Invite someone whose taste you trust. Their recs land here.' : 'Recs from invited friends will show up here.'))}</section>
      ${owner() ? `<section><div class="head"><div><h2>Invites</h2><p>Each link works once and lasts 14 days.</p></div><button class="btn" data-do="invite">Make an invite link</button></div>
      <ul class="list">${inv.map(i => `<li><div><h3>${esc(i.label || 'Invite')}</h3><p class="meta">${new Date(i.expires_at) < new Date() ? 'Expired' : 'Good until ' + new Date(i.expires_at).toLocaleDateString()}</p></div><div><button class="lnk" data-do="copyinvite" data-id="${i.code}">Copy link</button> &nbsp; <button class="lnk bad" data-do="delinvite" data-id="${i.code}">Cancel</button></div></li>`).join('')}
      ${S.people.filter(p => p.role === 'member').map(p => `<li><div><h3>${esc(p.name)}</h3><p class="meta">In the crew</p></div><button class="lnk bad" data-do="kick" data-id="${p.id}">Remove</button></li>`).join('')}</ul></section>` : ''}`;
  },
  p(id) {
    const p = S.posts.find(x => x.id === id);
    if (!p) return `<section>${waiting() || empty("That pick isn't here", 'It may have been taken down.', '<a class="btn alt" href="#/picks">See all picks</a>')}</section>`;
    const own = S.me?.id === p.author_id, cs = S.comments.filter(c => c.post_id === id);
    return `<section class="post"><h1>${esc(p.title)}</h1><p class="meta" style="margin-top:10px">${meta(p)}${byOwner(p) ? '' : `, from ${esc(person(p.author_id)?.name || 'the crew')}`}</p>${tags(p)}
      ${p.media?.length ? `<div class="media">${p.media.map(u => mediaTag(u, true, p.title)).join('')}</div>` : ''}
      ${p.body ? `<p class="txt">${esc(p.body)}</p>` : ''}${p.order_tip ? `<p class="say"><b>How to order it:</b> ${esc(p.order_tip)}</p>` : ''}
      ${p.ingredients ? `<h2>Ingredients</h2><p class="txt">${esc(p.ingredients)}</p>` : ''}${p.steps ? `<h2>How to make it</h2><p class="txt">${esc(p.steps)}</p>` : ''}
      <div class="acts">${safeUrl(p.link) ? `<a class="btn alt" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer nofollow">Open the link</a>` : ''}<button class="lnk" data-do="share" data-id="${id}">Copy link to this</button>
      ${own && p.status === 'want' ? `<button class="btn" data-do="tried" data-id="${id}">I tried it</button>` : ''}${own ? `<button class="lnk" data-do="caption" data-id="${id}">Copy Instagram caption</button><button class="lnk" data-do="edit" data-id="${id}">Edit</button>` : ''}${own || owner() ? `<button class="lnk bad" data-do="delpost" data-id="${id}">Delete</button>` : ''}</div>
      ${byOwner(p) ? '' : `<h2>Comments</h2>${cs.map(c => `<div class="cm"><b>${esc(person(c.author_id)?.name || 'Crew')}</b><p class="txt" style="margin:2px 0 0">${esc(c.body)}</p>${owner() || c.author_id === S.me?.id ? `<button class="lnk bad" data-do="delcomment" data-id="${c.id}">Delete comment</button>` : ''}</div>`).join('') || '<p class="meta" style="margin-top:8px">No comments yet.</p>'}
      ${S.me ? `<form data-form="comment" data-id="${id}" style="margin-top:18px"><label>Add a comment<textarea name="body" maxlength="1000" required></textarea></label><p class="err"></p><div><button class="btn">Post comment</button></div></form>` : ''}`}</section>`;
  },
  join(code) {
    return `<section class="post"><h1>You're invited</h1><p class="txt">Make a login and you can post your own recs.</p>
      <form data-form="join" data-id="${esc(code)}" style="margin-top:22px;max-width:420px"><label>Your name <small>Shown on your posts</small><input name="name" required maxlength="40" autocomplete="nickname"></label>
      <label>Email <small>Never shown on the site</small><input type="email" name="email" required autocomplete="email"></label><label>Password <small>At least 10 characters</small><input type="password" name="password" required minlength="10" autocomplete="new-password"></label>
      <p class="err"></p><div><button class="btn">Make my login</button></div></form></section>`;
  }
};
function results() {
  const f = S.f, q = f.q.trim().toLowerCase(), all = mine();
  const r = all.filter(p => (!f.kind || p.kind === f.kind) && (!f.healthy || p.healthy) && (!q || [p.title, p.place, p.cuisine, p.body, p.ingredients].join(' ').toLowerCase().includes(q)));
  return waiting() || (r.length ? `<div class="grid">${r.map(card).join('')}</div>` : all.length ? empty('Nothing matches', 'Try another filter or a shorter search.', '<button class="btn alt" data-do="clear">Clear filters</button>') : empty('First picks are on the way', owner() ? 'Add the last thing you ate that was worth the money.' : 'The tasting has started. Check back soon.'));
}

const NAV = [['picks','My picks'],['list','To try'],['veggie','Order veggie'],['crew','Crew']];
let lastPage;
function render() {
  const [, pg = '', arg = ''] = location.hash.split('/'), page = Object.hasOwn(pages, pg) ? pg : 'home';
  $('#nav').innerHTML = NAV.map(([k, l]) => `<a href="#/${k}" ${k === page ? 'aria-current="page"' : ''}>${l}</a>`).join('') + (S.me ? '<button class="btn" data-do="add">Add</button>' : '');
  $('#notice').innerHTML = live ? '' : '<p>Preview: what you add is saved only in this browser.</p>';
  $('#account').innerHTML = !live ? '' : S.me ? `<span>Signed in as ${esc(S.me.name)}</span> <button class="lnk" data-do="signout">Sign out</button>` : '<button class="lnk" data-do="signin">Crew sign in</button>';
  $('#main').innerHTML = pages[page](decodeURIComponent(arg));
  const p = page === 'p' && S.posts.find(x => x.id === arg);
  document.title = (p ? p.title + ' | ' : page === 'home' ? '' : (NAV.find(n => n[0] === page)?.[1] || 'Join') + ' | ') + 'WeGrubbinWeHungryyy';
  if (lastPage !== undefined && lastPage !== location.hash) { scrollTo(0, 0); $('#main').focus({preventScroll:true}); }
  lastPage = location.hash;
}
let tt; const toast = m => { $('#toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('#toast').textContent = '', 3500); };
const copy = async (t, m) => { try { await navigator.clipboard.writeText(t); toast(m); } catch { open(`<div class="in"><h2>Copy this</h2><textarea readonly style="margin:14px 0">${esc(t)}</textarea><button class="btn" data-do="close">Done</button></div>`); $('#dlg textarea').select(); } };
const say = e => /invite_invalid|Database error saving/i.test(e?.message) ? 'That invite was already used or has expired. Ask for a new one.' : /Invalid login/i.test(e?.message) ? "That email and password don't match." : /fetch|network|offline/i.test(e?.message) ? "Couldn't reach the site. Check your connection and try again." : e?.message || 'That didn\'t save. Try again.';

/* ---------- forms ---------- */
const dlg = $('#dlg');
const open = h => { dlg.innerHTML = h; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; };
const opts = (o, v, none) => `<option value="">${none}</option>` + Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
let media = [];
const thumbs = () => { const t = $('.thumbs', dlg); if (t) t.innerHTML = media.map((m, i) => `<button type="button" data-do="unmedia" data-id="${i}" aria-label="Remove photo ${i + 1}">${m.file ? (m.file.type.startsWith('image/') ? `<img src="${m.url}" alt="">` : `<video src="${m.url}" muted></video>`) : mediaTag(m.url, false, '')}</button>`).join(''); };
function postForm(p, id) {
  media = (p.media || []).map(url => ({url}));
  const i = (n, l, x = '') => `<label>${l}<input name="${n}" value="${esc(p[n])}" ${x}></label>`;
  open(`<form data-form="post" data-id="${id || ''}"><h2>${id ? 'Edit' : p.status === 'want' ? 'Add to the list' : 'Add a pick'}</h2>
    <div class="pair"><label>What is it<select name="kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Did you try it<select name="status"><option value="tried">Yes, tried it</option><option value="want" ${p.status === 'want' ? 'selected' : ''}>Not yet, on the list</option></select></label></div>
    ${i('title', 'Name', 'required maxlength="120"')}
    <label data-for="restaurant snack food"><span data-place></span><input name="place" value="${esc(p.place)}" maxlength="120"></label>
    <div class="pair">${i('cuisine', 'Cuisine', 'maxlength="60" placeholder="Thai"')}${i('price', 'Price', 'maxlength="40" placeholder="$12"')}</div>
    <div class="pair"><label data-tried>Worth the money?<select name="verdict">${opts(VERDICT, p.verdict, 'Not rated')}</select></label><label>Veggie?<select name="diet">${opts(DIET, p.diet, 'Not sure')}</select></label></div>
    <label class="ck"><input type="checkbox" name="healthy" ${p.healthy ? 'checked' : ''}>Healthy</label>
    <label>What to know<textarea name="body" maxlength="5000" placeholder="How it tasted, what to get, who told you about it">${esc(p.body)}</textarea></label>
    <label data-for="restaurant">How to order it veggie<textarea name="order_tip" maxlength="600" style="min-height:70px" placeholder="Ask for soy sauce instead of fish sauce">${esc(p.order_tip)}</textarea></label>
    <label data-for="recipe">Ingredients <small>One per line</small><textarea name="ingredients" maxlength="5000">${esc(p.ingredients)}</textarea></label>
    <label data-for="recipe">How to make it<textarea name="steps" maxlength="10000">${esc(p.steps)}</textarea></label>
    ${i('link', 'Link <small>Website, map or Instagram post</small>', 'type="url" maxlength="600" placeholder="https://"')}
    <label>Photos and videos <small>Up to 10. The first one is the cover.</small><input type="file" name="files" accept="image/*,video/mp4,video/quicktime,video/webm" multiple></label><div class="thumbs"></div>
    <p class="err"></p><div class="acts" style="margin:0"><button class="btn">Save</button><button type="button" class="lnk" data-do="close">Cancel</button></div></form>`);
  thumbs(); syncForm();
}
function syncForm() {
  const f = $('form[data-form=post]', dlg); if (!f) return;
  f.querySelectorAll('[data-for]').forEach(e => e.hidden = !e.dataset.for.split(' ').includes(f.kind.value));
  $('[data-place]', f).textContent = f.kind.value === 'restaurant' ? 'City or neighborhood' : 'Brand or store';
  $('[data-tried]', f).hidden = f.status.value === 'want';
}
function tipForm(t = {}) {
  const a = (n, l, r) => `<label>${l}<textarea name="${n}" maxlength="400" style="min-height:64px" ${r || ''}>${esc(t[n])}</textarea></label>`;
  open(`<form data-form="tip" data-id="${t.id || ''}"><h2>${t.id ? 'Edit ' + esc(t.cuisine) : 'Add a cuisine'}</h2><label>Cuisine<input name="cuisine" required maxlength="60" value="${esc(t.cuisine)}"></label>
    ${a('ask', 'What to say', 'required')}${a('local_phrase', 'In their language')}${a('local_say', 'How to say it')}${a('watch_for', 'Watch for')}${a('easy_win', 'Easy win')}
    <p class="err"></p><div class="acts" style="margin:0"><button class="btn">Save</button><button type="button" class="lnk" data-do="close">Cancel</button>${t.id ? `<button type="button" class="lnk bad" data-do="deltip" data-id="${t.id}">Delete</button>` : ''}</div></form>`);
}
const caption = p => [p.title + (p.place ? `, ${p.place}` : ''), [p.price, VERDICT[p.verdict]].filter(Boolean).join('. '), p.body, p.order_tip && `How to order it: ${p.order_tip}`,
  ['wegrubbinwehungryyy', p.diet === 'vegan' ? 'vegan' : p.diet && 'vegetarian', p.healthy && 'healthyfood', p.cuisine && p.cuisine.toLowerCase().replace(/[^a-z0-9]/g, '') + 'food', p.kind === 'recipe' && 'recipe'].filter(Boolean).map(x => '#' + x).join(' ')].filter(Boolean).join('\n\n');
const link = h => location.href.split('#')[0] + '#/' + h;
const sure = (q, act, id, b) => open(`<div class="in"><h2>${q}</h2><p style="margin:10px 0 18px">This can't be undone.</p><button class="btn" data-do="${act}" data-id="${esc(id)}" data-yes="1">${b}</button> &nbsp; <button class="lnk" data-do="close">Keep it</button></div>`);

const acts = {
  pick: id => { S.pick = id; const x = $('.chips').scrollLeft; render(); $('.chips').scrollLeft = x; $(`.chip[data-id="${CSS.escape(id)}"]`)?.focus({preventScroll:true}); },
  kind: id => { S.f.kind = id; render(); }, healthy: () => { S.f.healthy = !S.f.healthy; render(); }, clear: () => { S.f = {kind:'', healthy:false, q:''}; render(); },
  retry: () => boot(), close: () => dlg.close(),
  add: (_, d) => postForm({kind:d.kind || 'restaurant', status:d.status || 'tried'}),
  edit: id => postForm(S.posts.find(p => p.id === id), id),
  tried: id => postForm({...S.posts.find(p => p.id === id), status:'tried'}, id),
  unmedia: i => { media.splice(+i, 1); thumbs(); },
  edittip: id => tipForm(S.tips.find(t => t.id === id)),
  copytip: id => { const t = S.tips.find(x => x.id === id); return copy([t.ask, t.local_phrase].filter(Boolean).join('\n'), 'Copied'); },
  share: id => copy(link('p/' + id), 'Link copied'), caption: id => copy(caption(S.posts.find(p => p.id === id)), 'Caption copied'),
  copyinvite: id => copy(link('join/' + id), 'Invite link copied'),
  invite: () => live ? open('<form data-form="invite"><h2>Make an invite link</h2><label>Who is it for<input name="label" maxlength="60" required></label><p class="err"></p><div><button class="btn">Make the link</button></div></form>') : toast('Invites work once the database is connected'),
  delinvite: async id => { await db.del('invites', id, 'code'); render(); toast('Invite canceled'); },
  kick: async (id, d) => { if (!d.yes) return sure('Remove them and all their posts?', 'kick', id, 'Remove'); await db.del('profiles', id); dlg.close(); render(); toast('Removed'); },
  delpost: async (id, d) => { if (!d.yes) return sure('Delete this post?', 'delpost', id, 'Delete');
    const files = (S.posts.find(p => p.id === id)?.media || []); await db.del('posts', id);
    if (live && files.length) await sb.storage.from('media').remove(files.map(u => u.split('/media/')[1]).filter(Boolean));
    dlg.close(); location.hash = '#/picks'; render(); toast('Deleted'); },
  delcomment: async id => { await db.del('comments', id); render(); toast('Comment deleted'); },
  deltip: async (id, d) => { if (!d.yes) return sure('Delete this cuisine?', 'deltip', id, 'Delete'); await db.del('tips', id); dlg.close(); render(); toast('Deleted'); },
  signin: () => open('<form data-form="signin"><h2>Crew sign in</h2><label>Email<input type="email" name="email" required autocomplete="email"></label><label>Password<input type="password" name="password" required autocomplete="current-password"></label><p class="err"></p><div class="acts" style="margin:0"><button class="btn">Sign in</button><button type="button" class="lnk" data-do="close">Cancel</button></div></form>'),
  signout: async () => { await sb.auth.signOut(); await db.load(); render(); toast('Signed out'); }
};
const forms = {
  async post(f, id) {
    const d = new FormData(f), g = n => (d.get(n) || '').trim() || null, kind = d.get('kind'), urls = [];
    for (const m of media) { if (m.file) { m.url = await db.upload(m.file); delete m.file; } urls.push(m.url); }
    const row = {kind, status:d.get('status'), title:g('title'), place:kind === 'recipe' ? null : g('place'), cuisine:g('cuisine'), price:g('price'), verdict:d.get('status') === 'want' ? null : g('verdict'), diet:g('diet'),
      healthy:d.has('healthy'), body:g('body'), order_tip:kind === 'restaurant' ? g('order_tip') : null, ingredients:kind === 'recipe' ? g('ingredients') : null, steps:kind === 'recipe' ? g('steps') : null, link:g('link'), media:urls};
    const was = id && S.posts.find(p => p.id === id);
    if (row.status === 'tried' && was?.status === 'want') row.created_at = new Date().toISOString();
    await db.save('posts', row, id); dlg.close();
    const h = id ? '#/p/' + id : row.status === 'want' ? '#/list' : owner() ? '#/picks' : '#/crew';
    S.f = {kind:'', healthy:false, q:''}; if (location.hash !== h) location.hash = h; render(); toast('Saved');
  },
  async tip(f, id) { const row = Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, v.trim()])); await db.save('tips', row, id); dlg.close(); render(); toast('Saved'); },
  async comment(f, id) { await db.save('comments', {post_id:id, body:f.body.value.trim()}); render(); toast('Comment posted'); },
  async invite(f) { const r = ok(await sb.from('invites').insert({label:f.label.value.trim()}).select().single()); await db.load(); dlg.close(); render(); await copy(link('join/' + r.code), 'Invite link copied'); },
  async signin(f) { ok(await sb.auth.signInWithPassword({email:f.email.value, password:f.password.value})); await db.load(); dlg.close(); render(); toast('Signed in'); },
  async join(f, code) {
    if (!live) throw new Error('Invites work once the database is connected.');
    const r = ok(await sb.auth.signUp({email:f.email.value, password:f.password.value, options:{data:{name:f.name.value, invite_code:code}}}));
    if (!r.session) throw new Error('Check your email to finish, then sign in.');
    await db.load(); location.hash = '#/'; render(); toast("You're in");
  }
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-do]'); if (!b) return;
  try { await acts[b.dataset.do](b.dataset.id, b.dataset); } catch (x) { console.error(x); toast(say(x)); }
});
document.addEventListener('submit', async e => {
  const f = e.target; if (!f.dataset.form) return; e.preventDefault();
  const b = $('.btn', f), l = b.textContent, er = $('.err', f); er.textContent = ''; b.disabled = true; b.textContent = 'Working…';
  try { await forms[f.dataset.form](f, f.dataset.id); } catch (x) { console.error(x); er.textContent = say(x); er.scrollIntoView({block:'nearest'}); }
  finally { b.disabled = false; b.textContent = l; }
});
document.addEventListener('change', e => {
  if (e.target.name === 'files') { for (const file of e.target.files) if (media.length < 10) media.push({file, url:URL.createObjectURL(file)}); e.target.value = ''; thumbs(); }
  else if (e.target.closest('form[data-form=post]')) syncForm();
});
document.addEventListener('input', e => { if (e.target.id === 'q') { S.f.q = e.target.value; $('#results').innerHTML = results(); } });
addEventListener('hashchange', render);
async function boot() { S.failed = false; S.loaded = !live; render(); try { await db.load(); S.loaded = true; } catch (x) { console.error(x); S.failed = true; } render(); }
boot();
})();
