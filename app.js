(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl = u => /^(https?:\/\/|data:image\/|blob:|[\w-]+\.webp$)/i.test(u || '') ? u : '';
const KIND = {restaurant:'Restaurant', snack:'Snack', food:'Food', recipe:'Recipe'};
const VERDICT = {worth:'Worth every penny', fair:'Good for the price', deal:'Only on a deal', skip:'Skip it'};
const DIET = {vegetarian:'Vegetarian', vegan:'Vegan', ask:'Vegetarian if you ask'};
const cfg = window.WG_CONFIG || {};
const live = !!cfg.url;
const sb = live && window.supabase ? window.supabase.createClient(cfg.url, cfg.key) : null;

const S = {posts:[], comments:[], tips:[], people:[], invites:[], inbox:[], me:null, loaded:!live, failed:false,
  q:'', healthy:false};
const owner = () => S.me?.role === 'owner';
const person = id => S.people.find(p => p.id === id);
const byOwner = p => !p.initials && (!p.author_id || person(p.author_id)?.role === 'owner');  // no author yet: added before the owner's login existed

/* ---------- data: Supabase when connected, this browser when not ---------- */
const KEY = 'wg-preview-2';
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
      sb.from('tips').select('*').order('created_at', {ascending:false}),
      sb.from('profiles').select('id,name,role')])).map(ok);
    Object.assign(S, {posts:po, comments:co, tips:ti, people:pe});
    const {data:{session}} = await sb.auth.getSession();
    S.me = session ? person(session.user.id) || null : null;
    S.invites = owner() ? ok(await sb.from('invites').select('*').eq('role','member').is('used_at', null).order('created_at', {ascending:false})) : [];
    S.inbox = owner() ? ok(await sb.from('submissions').select('*').order('created_at')) : [];
    await Promise.all(S.inbox.filter(x => x.photo).map(async x => { x.url = (await sb.storage.from('inbox').createSignedUrl(x.photo, 3600)).data?.signedUrl; }));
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
const mediaTag = (u, full, alt) => isVid(u) ? `<video src="${esc(safeUrl(u))}" ${full ? 'controls' : 'muted'} playsinline preload="metadata"></video>` : `<img src="${esc(safeUrl(u))}" alt="${esc(alt)}">`;
const pic = p => p.media?.length ? mediaTag(p.media[0], false, p.title) : `<span class="blank ${p.kind}" aria-hidden="true">${KIND[p.kind]}</span>`;
const by = p => p.initials ? p.initials : byOwner(p) ? '' : person(p.author_id)?.name || 'Crew';
const facts = p => { const r = [['Price', p.price], ['Worth it?', VERDICT[p.verdict]], [p.kind === 'restaurant' ? 'Where' : 'Brand', p.place], ['Cuisine', p.cuisine], ['Diet', [DIET[p.diet], p.healthy && 'Healthy'].filter(Boolean).join(', ')], ['Where to buy', p.stores], ['Recommend', p.recommend && "Yes, I'd send you here"], ['Heard from', p.status === 'want' && p.rec_by], ['From', by(p)]].filter(x => x[1]);
  return r.length ? `<dl>${r.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''; };
const feature = p => `<article class="feature"><a class="pic" href="#/p/${p.id}" tabindex="-1" aria-hidden="true">${pic(p)}${p.media?.[0] === 'nuggets.webp' ? '<small>Drawing for now, real photo coming</small>' : ''}</a><div class="info"><h2><a href="#/p/${p.id}">${esc(p.title)}</a></h2>
  ${p.body ? `<p class="txt">${esc(p.body)}</p>` : ''}${facts(p)}${!p.stores && safeUrl(p.link) ? `<a class="btn" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer nofollow">${p.kind === 'restaurant' ? 'See the place' : p.kind === 'recipe' ? 'See the original' : 'See it online'}</a>` : ''}</div></article>`;
const card = p => `<article class="card"><div class="pic">${pic(p)}</div><h3><a href="#/p/${p.id}">${esc(p.title)}</a></h3><p><span>${esc(by(p) ? 'From ' + by(p) : p.place || p.cuisine || KIND[p.kind])}</span><span>${esc(p.price)}</span></p></article>`;
const addBtn = (label, kind = '', status = 'tried') => `<button class="btn" data-do="add" data-kind="${kind}" data-status="${status}">${label}</button>`;
const nothing = b => `<div class="nothing"><p>Nothing here yet</p>${b || ''}</div>`;
const waiting = () => S.failed ? `<div class="nothing"><p>This didn't load</p><button class="btn" data-do="retry">Try again</button></div>` : S.loaded ? '' : '<div class="nothing"><p>Loading</p></div>';

/* ---------- pages ---------- */
const mine = k => S.posts.filter(p => p.status === 'tried' && byOwner(p) && (!k || p.kind === k));
const wants = () => S.posts.filter(p => p.status === 'want' && byOwner(p));
const others = (k, st = 'tried') => S.posts.filter(p => p.status === st && !byOwner(p) && (!k || p.kind === k));
const fromOthers = l => l.length ? `<section class="others"><h2>From other people</h2><div class="grid">${l.map(card).join('')}</div></section>` : '';
const crew = () => S.posts.filter(p => !byOwner(p));
const TABS = [['', 'All', () => [...mine(), ...others()]], ['restaurant', 'Restaurants', () => [...mine('restaurant'), ...others('restaurant'), ...wants().filter(p => p.kind === 'restaurant')]], ['snack', 'Snacks', () => [...mine('snack'), ...others('snack')]], ['food', 'Food', () => [...mine('food'), ...others('food')]], ['recipe', 'Recipes', () => [...mine('recipe'), ...others('recipe')]], ['try', 'To try', () => [...wants(), ...others('', 'want')]], ['crew', 'Crew', () => [...crew(), ...S.inbox]], ['tips', 'Tips', () => S.tips]];
const show = l => { const q = S.q.trim().toLowerCase(), r = l.filter(p => (!S.healthy || p.healthy) && (!q || [p.title, p.place, p.cuisine, p.body, p.ingredients].join(' ').toLowerCase().includes(q)));
  return r.length ? feature(r[0]) + (r.length > 1 ? `<div class="grid">${r.slice(1).map(card).join('')}</div>` : '') : '<div class="nothing"><p>No matches</p><button class="btn" data-do="clear">Clear search</button></div>'; };
const picks = k => () => { const l = mine(k), o = fromOthers(others(k)); return waiting() || (l.length ? `${l.length > 5 ? `<div class="find"><input type="search" id="q" aria-label="Search" placeholder="Search" value="${esc(S.q)}"><label class="ck"><input type="checkbox" id="healthy" ${S.healthy ? 'checked' : ''}>Healthy only</label></div>` : ''}<div id="results">${show(l)}</div>` : o ? '' : nothing()) + o; };
const wantList = w => `<ul class="list">${w.map(p => `<li><h3><a href="#/p/${p.id}">${esc(p.title)}</a></h3><p>${esc([p.kind !== 'restaurant' && KIND[p.kind], p.place, p.rec_by && 'Recommended by ' + p.rec_by].filter(Boolean).join(', '))}</p>${S.me?.id === p.author_id ? `<button class="btn" data-do="tried" data-id="${p.id}">I tried it</button>` : ''}</li>`).join('')}</ul>`;
const pages = {
  '': picks(''), restaurant() {
    const l = mine('restaurant'), row = (h, items, body, st) => `<section class="sec"><div><h2>${h}</h2>${owner() && st ? `<button class="lnk" data-do="add" data-kind="restaurant" data-status="${st}">Add one</button>` : ''}</div>${items.length ? body(items) : '<p class="none">Nothing here yet</p>'}</section>`;
    const cards = x => `<div class="grid">${x.map(card).join('')}</div>`;
    return waiting() || row("Places I've been", l.filter(p => !p.recommend), cards, 'tried') + row("Places I'd recommend", l.filter(p => p.recommend), cards, 'rec') + row('On my list for next time', wants().filter(p => p.kind === 'restaurant'), wantList, 'want') + (others('restaurant').length ? row('From other people', others('restaurant'), cards, '') : '');
  }, snack: picks('snack'), food: picks('food'), recipe: picks('recipe'),
  try() { const w = wants(); return waiting() || (w.length ? wantList(w) : others('', 'want').length ? '' : nothing()) + fromOthers(others('', 'want')); },
  tips() { return waiting() || (S.tips.length ? `<ul class="tips">${S.tips.map(t => `<li><h3>${esc(t.title)}</h3><div><p class="txt">${esc(t.body)}</p>${t.phrase ? `<p class="phrase">${esc(t.phrase)}</p>` : ''}${t.initials ? `<p class="by">From ${esc(t.initials)}</p>` : ''}${owner() ? `<button class="lnk" data-do="edittip" data-id="${t.id}">Edit</button>` : ''}</div></li>`).join('')}</ul>` : '') + (S.tips.length ? '' : nothing()); },
  crew() {
    const c = crew(), w = waiting(), ppl = S.people.filter(p => p.role === 'member'); if (w) return w;
    const box = S.inbox.length ? `<section class="inbox"><h2>Waiting for your OK</h2><ul class="list">${S.inbox.map(x => `<li><div class="sub">${x.url ? `<a href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener"><img src="${esc(safeUrl(x.url))}" alt="Photo sent by ${esc(x.initials)}"></a>` : ''}<div><h3>${esc(x.title)}</h3><p class="txt">${esc(x.body)}</p></div></div><p>${x.kind === 'tip' ? 'Tip' : KIND[x.kind]}${x.status === 'want' ? ', to try' : ''}, from ${esc(x.initials)}</p><span><button class="btn" data-do="approve" data-id="${x.id}">Post it</button> <button class="lnk bad" data-do="reject" data-id="${x.id}">Delete</button></span></li>`).join('')}</ul></section>` : '';
    return box + (c.length ? show(c) : box ? '' : nothing(owner() ? '<button class="btn" data-do="invite">Invite someone</button>' : ''))
      + (owner() && (c.length || S.invites.length || ppl.length) ? `<section class="people"><h2>People</h2><ul class="list">${S.invites.map(i => `<li><h3>${esc(i.label || 'Invite')}</h3><p>${new Date(i.expires_at) < new Date() ? 'Invite expired' : 'Invited, link good until ' + new Date(i.expires_at).toLocaleDateString()}</p><span><button class="lnk" data-do="copyinvite" data-id="${i.code}">Copy link</button> <button class="lnk bad" data-do="delinvite" data-id="${i.code}">Cancel</button></span></li>`).join('')}${ppl.map(p => `<li><h3>${esc(p.name)}</h3><p>Can post</p><button class="lnk bad" data-do="kick" data-id="${p.id}">Remove</button></li>`).join('')}</ul><button class="btn" data-do="invite">Invite someone</button></section>` : '');
  },
  p(id) {
    const p = S.posts.find(x => x.id === id);
    if (!p) return waiting() || '<div class="nothing"><p>This one is gone</p><a class="btn" href="#/">See everything</a></div>';
    const own = S.me?.id === p.author_id, cs = S.comments.filter(c => c.post_id === id);
    return `<div class="post">${feature(p)}
      ${p.media?.length > 1 ? `<div class="media">${p.media.slice(1).map(u => mediaTag(u, true, p.title)).join('')}</div>` : ''}${p.media?.length && isVid(p.media[0]) ? `<div class="media">${mediaTag(p.media[0], true, p.title)}</div>` : ''}
      <div class="cols">${p.order_tip ? `<div><h3>Ordering tip</h3><p class="txt">${esc(p.order_tip)}</p></div>` : ''}${p.ingredients ? `<div><h3>Ingredients</h3><p class="txt">${esc(p.ingredients)}</p></div>` : ''}${p.steps ? `<div><h3>How to make it</h3><p class="txt">${esc(p.steps)}</p></div>` : ''}</div>
      <div class="acts"><button class="lnk" data-do="share" data-id="${id}">Copy link</button>${own ? `${p.status === 'want' && !p.initials ? `<button class="lnk" data-do="tried" data-id="${id}">I tried it</button>` : ''}${p.initials ? '' : `<button class="lnk" data-do="caption" data-id="${id}">Copy Instagram caption</button>`}<button class="lnk" data-do="edit" data-id="${id}">Edit</button>` : ''}${own || owner() ? `<button class="lnk bad" data-do="delpost" data-id="${id}">Delete</button>` : ''}</div>
      ${byOwner(p) || p.initials ? '' : `<section class="people"><h2>Comments</h2>${cs.map(c => `<div class="cm"><b>${esc(person(c.author_id)?.name || 'Crew')}</b><p class="txt">${esc(c.body)}</p>${owner() || c.author_id === S.me?.id ? `<button class="lnk bad" data-do="delcomment" data-id="${c.id}">Delete</button>` : ''}</div>`).join('')}
      ${S.me ? `<form data-form="comment" data-id="${id}"><label>Add a comment<textarea name="body" maxlength="1000" required></textarea></label><p class="err"></p><div><button class="btn">Post comment</button></div></form>` : cs.length ? '' : '<p>No comments yet</p>'}</section>`}</div>`;
  },
  join(code) {
    return `<form class="join" data-form="join" data-id="${esc(code)}"><h2>You're invited. Make your login.</h2><label>Your name <small>Shown on your posts</small><input name="name" required maxlength="40" autocomplete="nickname"></label>
      <label>Email <small>Never shown on the site</small><input type="email" name="email" required autocomplete="email"></label><label>Password <small>At least 10 characters</small><input type="password" name="password" required minlength="10" autocomplete="new-password"></label>
      <p class="err"></p><div><button class="btn">Make my login</button></div></form>`;
  }
};
const route = () => { const [, pg = '', arg = ''] = location.hash.split('/'); return [Object.hasOwn(pages, pg) ? pg : '', decodeURIComponent(arg)]; };
let last;
function render() {
  const [pg, arg] = route(), p = pg === 'p' && S.posts.find(x => x.id === arg), tab = TABS.find(t => t[0] === pg);
  document.body.classList.toggle('inner', !tab);
  $('#tabs').innerHTML = TABS.map(([k, l, n]) => { const c = n().length; return `<a href="#/${k}" ${tab && k === pg ? 'aria-current="page"' : ''} class="${c ? '' : 'zero'}">${l}${c && k ? `<sup>${c}</sup>` : ''}</a>`; }).join('');
  $('#me').innerHTML = S.loaded ? '<button class="btn plus" data-do="add" aria-label="Add a post" title="Add a post"><svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true"><path d="M10 2v16M2 10h16" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg></button>' : '';
  $('#account').innerHTML = !live ? 'Preview. What you add stays in this browser.' : S.me ? `${esc(S.me.name)} <button class="lnk" data-do="signout">Sign out</button>` : '<button class="lnk" data-do="signin">Sign in</button>';
  $('#main').innerHTML = pages[pg](arg);
  document.title = (p ? p.title + ' | ' : tab?.[0] ? tab[1] + ' | ' : '') + 'WeGrubbinWeHungryyy';
  if (last !== undefined && last !== location.hash) { S.q = ''; if (!tab || scrollY > $('.bar').offsetTop) scrollTo(0, tab ? $('.bar').offsetTop : 0); $('#main').focus({preventScroll:true}); }
  last = location.hash; fit();
}
// The name always fills the full width of the screen.
function fit() {
  const m = $('.mark'); if (document.body.classList.contains('inner')) { m.querySelectorAll('span').forEach(s => s.style.fontSize = ''); return; }
  const stacked = innerWidth < 700, sp = [...m.children], w = m.clientWidth; sp.forEach(s => s.style.fontSize = '100px');
  const ws = sp.map(s => s.getBoundingClientRect().width), one = ws[0] + ws[1];
  sp.forEach((s, i) => s.style.fontSize = (w / (stacked ? ws[i] : one) * 99.4).toFixed(2) + 'px');
}
addEventListener('resize', fit); document.fonts?.ready.then(fit); document.fonts?.addEventListener?.('loadingdone', fit);
let tt; const toast = m => { $('#toast').textContent = m; clearTimeout(tt); tt = setTimeout(() => $('#toast').textContent = '', 3500); };
const copy = async (t, m) => { try { await navigator.clipboard.writeText(t); toast(m); } catch { open(`<div class="in"><h2>Copy this</h2><textarea readonly style="margin:14px 0">${esc(t)}</textarea><button class="btn" data-do="close">Done</button></div>`); $('#dlg textarea').select(); } };
const say = e => /row-level security/i.test(e?.message) ? 'Too many posts are waiting right now. Try again later.' : /invite_invalid|Database error saving/i.test(e?.message) ? 'That invite was already used or has expired. Ask for a new one.' : /Invalid login/i.test(e?.message) ? "That email and password don't match." : /fetch|network|offline/i.test(e?.message) ? "Couldn't reach the site. Check your connection and try again." : e?.message || 'That didn\'t save. Try again.';

/* ---------- forms ---------- */
const dlg = $('#dlg');
const open = h => { dlg.innerHTML = h; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; };
const opts = (o, v, none) => `<option value="">${none}</option>` + Object.entries(o).map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
let media = [];
const thumbs = () => { const t = $('.thumbs', dlg); if (t) t.innerHTML = media.map((m, i) => `<button type="button" data-do="unmedia" data-id="${i}" aria-label="Remove photo ${i + 1}">${m.file ? (m.file.type.startsWith('image/') ? `<img src="${m.url}" alt="">` : `<video src="${m.url}" muted></video>`) : mediaTag(m.url, false, '')}</button>`).join(''); };
function postForm(p, id) {
  media = (p.media || []).map(url => ({url}));
  const i = (n, l, x = '') => `<label>${l}<input name="${n}" value="${esc(p[n])}" ${x}></label>`;
  open(`<form data-form="post" data-id="${id || ''}"><h2>${id ? 'Edit' : 'Add something'}</h2>
    <div class="pair"><label>What is it<select name="kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${k === p.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Did you try it<select name="status"><option value="tried">Yes, tried it</option><option value="want" ${p.status === 'want' ? 'selected' : ''}>Not yet, on the list</option></select></label></div>
    ${i('title', 'Name', 'required maxlength="120"')}
    <label data-for="restaurant snack food"><span data-place></span><input name="place" value="${esc(p.place)}" maxlength="120"></label>
    <div class="pair">${i('cuisine', 'Cuisine', 'maxlength="60" ')}${i('price', 'Price', 'maxlength="40" placeholder="$12"')}</div>
    <div class="pair"><label data-tried>Worth the money?<select name="verdict">${opts(VERDICT, p.verdict, 'Not rated')}</select></label><label>Diet<select name="diet">${opts(DIET, p.diet, 'Not sure')}</select></label></div>
    <label class="ck" data-for="restaurant" data-when="tried"><input type="checkbox" name="recommend" ${p.recommend ? 'checked' : ''}>I'd recommend this place</label>
    <label data-when="want">Who recommended it <small>Optional, shows on the site</small><input name="rec_by" maxlength="60" value="${esc(p.rec_by)}"></label>
    <label class="ck"><input type="checkbox" name="healthy" ${p.healthy ? 'checked' : ''}>Healthy</label>
    <label>What to know<textarea name="body" maxlength="5000" placeholder="How it tasted, what to get, who told you about it">${esc(p.body)}</textarea></label>
    <label data-for="restaurant">Ordering tip<textarea name="order_tip" maxlength="600" style="min-height:70px" placeholder="Anything worth asking for">${esc(p.order_tip)}</textarea></label>
    <label data-for="recipe">Ingredients <small>One per line</small><textarea name="ingredients" maxlength="5000">${esc(p.ingredients)}</textarea></label>
    <label data-for="recipe">How to make it<textarea name="steps" maxlength="10000">${esc(p.steps)}</textarea></label>
    <label data-for="snack food">Where to buy <small>Store chains, separated by commas</small><input name="stores" value="${esc(p.stores)}" maxlength="400" placeholder="Target, Safeway"></label>
    ${i('link', 'Link <small>Website, map or Instagram post</small>', 'type="url" maxlength="600" placeholder="https://"')}
    <label>Photos and videos <small>Up to 10. The first one is the cover.</small><input type="file" name="files" accept="image/*,video/mp4,video/quicktime,video/webm" multiple></label><div class="thumbs"></div>
    <p class="err"></p><div class="acts" style="margin:0"><button class="btn">Save</button><button type="button" class="lnk" data-do="close">Cancel</button></div></form>`);
  thumbs(); syncForm();
}
const clearInbox = async x => { if (x.photo) await sb.storage.from('inbox').remove([x.photo]); await db.del('submissions', x.id); };
function guestForm() {
  const pg = route()[0], k = pg === 'tips' ? 'tip' : pg === 'try' ? 'want' : KIND[pg] ? pg : 'restaurant'; media = [];
  open(`<form data-form="guest"><h2>Post something good</h2>
    <label>What is it<select name="kind">${Object.entries({...KIND, want:'Something to try', tip:'Tip'}).map(([v, l]) => `<option value="${v}" ${v === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Name of it<input name="title" required maxlength="80"></label>
    <label>Your words<textarea name="body" required maxlength="1000" placeholder="What makes it good"></textarea></label>
    <label data-photo>Photo <small>Optional. Only one you took yourself.</small><input type="file" name="photo" accept="image/*"></label>
    <label>Sign it with your initials <small>2 to 4 letters, shown on your post</small><input name="initials" required minlength="2" maxlength="4" pattern="[A-Za-z]{2,4}" title="2 to 4 letters" autocomplete="off" autocapitalize="characters" class="ini"></label>
    <p class="err"></p><div class="acts"><button class="btn">Send it</button><button type="button" class="lnk" data-do="close">Cancel</button></div><small>It shows up once the owner OKs it.</small></form>`);
  syncGuest();
}
const syncGuest = () => { const f = $('form[data-form=guest]', dlg); if (f) $('[data-photo]', f).hidden = f.kind.value === 'tip'; };
function syncForm() {
  const f = $('form[data-form=post]', dlg); if (!f) return;
  f.querySelectorAll('[data-for],[data-when]').forEach(e => e.hidden = !!(e.dataset.for && !e.dataset.for.split(' ').includes(f.kind.value)) || !!(e.dataset.when && e.dataset.when !== f.status.value));
  $('[data-place]', f).textContent = f.kind.value === 'restaurant' ? 'City or neighborhood' : 'Brand or store';
  $('[data-tried]', f).hidden = f.status.value === 'want';
}
function tipForm(t = {}) {
  open(`<form data-form="tip" data-id="${t.id || ''}"><h2>${t.id ? 'Edit tip' : 'Add a tip'}</h2><label>Title<input name="title" required maxlength="80" value="${esc(t.title)}"></label>
    <label>The tip<textarea name="body" required maxlength="1000">${esc(t.body)}</textarea></label><label>What to say <small>Optional, in any language</small><input name="phrase" maxlength="300" value="${esc(t.phrase)}"></label>
    <p class="err"></p><div class="acts"><button class="btn">Save</button><button type="button" class="lnk" data-do="close">Cancel</button>${t.id ? `<button type="button" class="lnk bad" data-do="deltip" data-id="${t.id}">Delete</button>` : ''}</div></form>`);
}
const caption = p => [p.title + (p.place ? `, ${p.place}` : ''), [p.price, VERDICT[p.verdict]].filter(Boolean).join('. '), p.body, p.order_tip && `Ordering tip: ${p.order_tip}`,
  ['wegrubbinwehungryyy', p.diet === 'vegan' ? 'vegan' : p.diet && 'vegetarian', p.healthy && 'healthyfood', p.cuisine && p.cuisine.toLowerCase().replace(/[^a-z0-9]/g, '') + 'food', p.kind === 'recipe' && 'recipe'].filter(Boolean).map(x => '#' + x).join(' ')].filter(Boolean).join('\n\n');
const link = h => location.href.split('#')[0] + '#/' + h;
const sure = (q, act, id, b) => open(`<div class="in"><h2>${q}</h2><p style="margin:10px 0 18px">This can't be undone.</p><button class="btn" data-do="${act}" data-id="${esc(id)}" data-yes="1">${b}</button> &nbsp; <button class="lnk" data-do="close">Keep it</button></div>`);

const acts = {
  clear: () => { S.q = ''; S.healthy = false; render(); },
  approve: async (id, d) => {
    const x = S.inbox.find(i => i.id === id), b = document.querySelector(`[data-do=approve][data-id="${id}"]`); b.disabled = true; let media = [];
    try {
      if (x.kind === 'tip') ok(await sb.from('tips').insert({title:x.title, body:x.body, initials:x.initials}).select().single());
      else { if (x.photo) media = [await db.upload(new File([ok(await sb.storage.from('inbox').download(x.photo))], x.photo, {type:'image/jpeg'}))];
        ok(await sb.from('posts').insert({kind:x.kind, status:x.status, title:x.title, body:x.body, initials:x.initials, media}).select().single()); }
    } catch (e) { b.disabled = false; throw e; }
    await clearInbox(x); render(); toast('Posted'); },
  reject: async (id, d) => { if (!d.yes) return sure('Delete this without posting it?', 'reject', id, 'Delete'); await clearInbox(S.inbox.find(i => i.id === id)); dlg.close(); render(); toast('Deleted'); },
  retry: () => boot(), close: () => dlg.close(),
  add: (_, d) => !S.me ? guestForm() : route()[0] === 'tips' && owner() && !d.kind ? tipForm() : postForm({recommend:d.status === 'rec', kind:d.kind || (KIND[route()[0]] ? route()[0] : 'restaurant'), status:(d.status === 'rec' ? 'tried' : d.status) || (route()[0] === 'try' ? 'want' : 'tried')}),
  edit: id => postForm(S.posts.find(p => p.id === id), id),
  tried: id => postForm({...S.posts.find(p => p.id === id), status:'tried', recommend:false}, id),
  unmedia: i => { media.splice(+i, 1); thumbs(); },
  edittip: id => tipForm(S.tips.find(t => t.id === id)),
  share: id => copy(link('p/' + id), 'Link copied'), caption: id => copy(caption(S.posts.find(p => p.id === id)), 'Caption copied'),
  copyinvite: id => copy(link('join/' + id), 'Invite link copied'),
  invite: () => live ? open('<form data-form="invite"><h2>Make an invite link</h2><label>Who is it for<input name="label" maxlength="60" required></label><p class="err"></p><div><button class="btn">Make the link</button></div></form>') : toast('Invites work once the database is connected'),
  delinvite: async id => { await db.del('invites', id, 'code'); render(); toast('Invite canceled'); },
  kick: async (id, d) => { if (!d.yes) return sure('Remove them and all their posts?', 'kick', id, 'Remove'); await db.del('profiles', id); dlg.close(); render(); toast('Removed'); },
  delpost: async (id, d) => { if (!d.yes) return sure('Delete this post?', 'delpost', id, 'Delete');
    const files = (S.posts.find(p => p.id === id)?.media || []); await db.del('posts', id);
    if (live && files.length) await sb.storage.from('media').remove(files.map(u => u.split('/media/')[1]).filter(Boolean));
    dlg.close(); location.hash = '#/'; render(); toast('Deleted'); },
  delcomment: async id => { await db.del('comments', id); render(); toast('Comment deleted'); },
  deltip: async (id, d) => { if (!d.yes) return sure('Delete this tip?', 'deltip', id, 'Delete'); await db.del('tips', id); dlg.close(); render(); toast('Deleted'); },
  signin: () => open('<form data-form="signin"><h2>Sign in</h2><label>Email<input type="email" name="email" required autocomplete="email"></label><label>Password<input type="password" name="password" required autocomplete="current-password"></label><p class="err"></p><div class="acts" style="margin:0"><button class="btn">Sign in</button><button type="button" class="lnk" data-do="close">Cancel</button></div></form>'),
  signout: async () => { await sb.auth.signOut(); await db.load(); render(); toast('Signed out'); }
};
const forms = {
  async guest(f) {
    if (!sb) throw new Error('offline');
    const v = f.kind.value, file = v !== 'tip' && f.photo.files[0]; let photo = null;
    if (file) { if (!file.type.startsWith('image/')) throw new Error('Pick a photo, not a video or file.');
      photo = crypto.randomUUID() + '.jpg'; ok(await sb.storage.from('inbox').upload(photo, await shrink(file), {contentType:'image/jpeg'})); }
    ok(await sb.from('submissions').insert({kind:v === 'want' ? 'food' : v, status:v === 'want' ? 'want' : 'tried', title:f.title.value.trim(), body:f.body.value.trim(), initials:f.initials.value.toUpperCase(), photo}));
    open('<div class="in"><h2>Got it, thanks!</h2><p style="margin:10px 0 18px">Your post goes up once the owner OKs it.</p><button class="btn" data-do="close">Done</button></div>');
  },
  async post(f, id) {
    const d = new FormData(f), g = n => (d.get(n) || '').trim() || null, kind = d.get('kind'), urls = [];
    for (const m of media) { if (m.file) { m.url = await db.upload(m.file); delete m.file; } urls.push(m.url); }
    const row = {kind, status:d.get('status'), title:g('title'), place:kind === 'recipe' ? null : g('place'), cuisine:g('cuisine'), price:g('price'), verdict:d.get('status') === 'want' ? null : g('verdict'), diet:g('diet'),
      healthy:d.has('healthy'), recommend:kind === 'restaurant' && d.get('status') === 'tried' && d.has('recommend'), rec_by:g('rec_by'), body:g('body'), order_tip:kind === 'restaurant' ? g('order_tip') : null, ingredients:kind === 'recipe' ? g('ingredients') : null, steps:kind === 'recipe' ? g('steps') : null, link:g('link'), stores:['snack', 'food'].includes(kind) ? g('stores') : null, media:urls};
    const was = id && S.posts.find(p => p.id === id);
    if (row.status === 'tried' && was?.status === 'want') row.created_at = new Date().toISOString();
    await db.save('posts', row, id); dlg.close();
    const h = id ? '#/p/' + id : !owner() ? '#/crew' : row.status === 'want' && kind !== 'restaurant' ? '#/try' : '#/' + kind;
    S.q = ''; S.healthy = false; if (location.hash !== h) location.hash = h; render(); toast('Saved');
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
  else if (e.target.closest('form[data-form=post]')) syncForm(); else syncGuest();
});
document.addEventListener('input', e => { if (e.target.id === 'q') S.q = e.target.value; else if (e.target.id === 'healthy') S.healthy = e.target.checked; else return; $('#results').innerHTML = show(mine(route()[0])); });
addEventListener('hashchange', render);
$('#more').addEventListener('click', e => { e.preventDefault(); const d = $('#disclaimer'); d.scrollIntoView(); d.focus({preventScroll:true}); });
async function boot() { S.failed = false; S.loaded = !live; render(); try { await db.load(); S.loaded = true; } catch (x) { console.error(x); S.failed = true; } render(); }
boot();
})();
