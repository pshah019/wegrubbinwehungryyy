# WeGrubbinWeHungryyy

Food that tastes good and is worth the money, plus how to order vegetarian anywhere.

Plain HTML, CSS and JavaScript. There is no build step: Vercel serves these files as they are and redeploys on every push to `main`.

| File | What it does |
| --- | --- |
| `index.html`, `style.css`, `app.js` | The site |
| `tips.js` | Starter veggie guide, shown while the database loads |
| `config.js` | Supabase address and public key (safe to be public) |
| `supabase/schema.sql` | Tables, access rules and photo storage |

## Who can do what

- Anyone can read.
- Only people with a one-time invite link can make a login.
- Crew members can post, and comment on each other's posts.
- Nobody can comment on the owner's posts. The database blocks it, not just the page.
