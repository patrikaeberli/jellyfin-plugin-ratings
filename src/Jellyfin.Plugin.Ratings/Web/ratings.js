/*
 * Bewertungen – Web-Teil
 *  - Detailseite: Schnitt, Anzahl, eigene Bewertung + Button "Bewerten"
 *  - Popup nach dem Schauen (Film ab 90 %, Serie nach der letzten Folge)
 *  - Reihe "Empfehlungen" zuoberst auf der Startseite
 *  - Kachel "Empfehlungen" unter My Media (Admins: zusätzlich Aufräum-Liste)
 * Sterne 0.5–5. Bedienung: Maus/Touch (linke/rechte Sternhälfte), ←/→, Ziffern 1–5, Enter.
 */
(function () {
    'use strict';
    if (window.__ratingsPlugin) return;
    window.__ratingsPlugin = true;

    const DISMISS_KEY = 'rt_dismissed';
    const origFetch = window.fetch.bind(window);
    let settings = null;          // vom Server: welche Funktionen aktiv sind
    let settingsUser = null;

    /* ---------- API ---------- */

    function client() {
        const ac = window.ApiClient;
        return ac && ac.accessToken && ac.accessToken() ? ac : null;
    }

    async function request(path, method, body) {
        const ac = client();
        const res = await origFetch(ac.getUrl(path), {
            method: method || 'GET',
            headers: { 'Content-Type': 'application/json', Authorization: 'MediaBrowser Token="' + ac.accessToken() + '"' },
            body: body ? JSON.stringify(body) : undefined,
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const t = await res.text();
        return t ? JSON.parse(t) : null;
    }
    const api = (path, method, body) => request('Ratings/' + path, method, body);

    async function loadSettings() {
        const uid = client().getCurrentUserId();
        if (settings && settingsUser === uid) return settings;
        settings = await api('Settings');
        settingsUser = uid;
        return settings;
    }

    /* ---------- Helfer ---------- */

    function el(tag, attrs, ...children) {
        const e = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs || {})) {
            if (v == null || v === false) continue;
            if (k === 'class') e.className = v;
            else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
            else e.setAttribute(k, v === true ? '' : v);
        }
        for (const c of children.flat()) if (c != null && c !== false) e.append(c instanceof Node ? c : String(c));
        return e;
    }

    function toast(text, ok) {
        const t = el('div', { class: 'rt-toast' + (ok ? ' ok' : '') }, text);
        document.body.append(t);
        setTimeout(() => t.remove(), 3000);
    }

    const fmt = (n) => (Math.round(n * 10) / 10).toString().replace('.', '.');
    const activePage = () => document.querySelector('.page:not(.hide)[data-role="page"]') || document.querySelector('.page:not(.hide)');
    const hashParam = (name) => new URLSearchParams((location.hash.split('?')[1] || '')).get(name);
    const openItem = (id) => { location.hash = '#/details?id=' + id + '&serverId=' + client().serverId(); };
    const imgUrl = (id, h) => client().getUrl('Items/' + id + '/Images/Primary', { fillHeight: h, quality: 90 });

    function dismissed() { try { return JSON.parse(localStorage.getItem(DISMISS_KEY) || '[]'); } catch (e) { return []; } }
    function dismiss(id) { try { localStorage.setItem(DISMISS_KEY, JSON.stringify(dismissed().filter((x) => x !== id).concat(id).slice(-500))); } catch (e) { /* egal */ } }

    /* ---------- Sterne-Anzeige (nur lesen) ---------- */

    function starsView(value) {
        const wrap = el('span', { class: 'rt-stars-view' });
        for (let i = 1; i <= 5; i++) {
            const fill = Math.max(0, Math.min(1, value - (i - 1)));
            wrap.append(el('span', { class: 'rt-star' }, '★', el('span', { class: 'rt-star-fill', style: 'width:' + fill * 100 + '%' }, '★')));
        }
        return wrap;
    }

    /* ---------- Sterne-Eingabe (0.5er-Schritte) ---------- */

    function starsInput(initial, onCommit) {
        let value = initial || 0;
        const label = el('div', { class: 'rt-value' });
        const stars = el('div', { class: 'rt-stars-input', tabindex: '0', role: 'slider', 'aria-valuemin': '0.5', 'aria-valuemax': '5' });

        function paint(v) {
            stars.replaceChildren(...[1, 2, 3, 4, 5].map((i) => {
                const fill = Math.max(0, Math.min(1, v - (i - 1)));
                const s = el('span', { class: 'rt-star big' }, '★', el('span', { class: 'rt-star-fill', style: 'width:' + fill * 100 + '%' }, '★'));
                s.addEventListener('mousemove', (e) => paint(starAt(i, e)));
                s.addEventListener('click', (e) => { set(starAt(i, e)); });
                return s;
            }));
            label.textContent = v ? fmt(v) + ' / 5' : 'Noch keine Bewertung';
            stars.setAttribute('aria-valuenow', String(v));
        }
        // linke Hälfte = x.5, rechte Hälfte = ganzer Stern
        const starAt = (i, e) => {
            const r = e.currentTarget.getBoundingClientRect();
            return e.clientX - r.left < r.width / 2 ? i - 0.5 : i;
        };
        function set(v) { value = Math.max(0.5, Math.min(5, v)); paint(value); }

        stars.addEventListener('mouseleave', () => paint(value));
        stars.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); set((value || 0) + 0.5); }
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); set((value || 1) - 0.5); }
            else if (/^[1-5]$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); set(Number(e.key)); }
            else if (e.key === 'Enter' && value) { e.preventDefault(); e.stopPropagation(); onCommit(value); }
        });
        paint(value);
        return { node: el('div', { class: 'rt-input-wrap' }, stars, label), focus: () => stars.focus(), get: () => value };
    }

    /* ---------- Bewerten-Dialog ---------- */

    function openRateDialog(itemId, title, mine, afterPlayback) {
        if (document.querySelector('.rt-overlay')) return Promise.resolve(null);
        return new Promise((resolve) => {
            const close = (result) => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(result); };
            const onKey = (e) => { if (e.key === 'Escape' || e.key === 'Backspace' || e.key === 'BrowserBack') { e.preventDefault(); e.stopPropagation(); later(); } };
            const later = () => { if (afterPlayback) dismiss(itemId); close(null); };

            async function save(v) {
                try {
                    const r = await api('Items/' + itemId, 'POST', { stars: v });
                    toast('Bewertet mit ' + fmt(v) + ' ★', true);
                    close(r);
                } catch (e) { toast('Fehler beim Speichern: ' + e.message, false); }
            }

            const input = starsInput(mine, save);
            const overlay = el('div', { class: 'rt-overlay', onclick: (e) => { if (e.target === overlay) later(); } },
                el('div', { class: 'rt-dialog' },
                    el('div', { class: 'rt-head' }, afterPlayback ? 'Wie hat es dir gefallen?' : 'Bewerten'),
                    el('div', { class: 'rt-title' }, title),
                    input.node,
                    el('div', { class: 'rt-hint' }, 'Klick auf die linke Sternhälfte = halber Stern · ← → · 1–5 · Enter'),
                    el('div', { class: 'rt-actions' },
                        el('button', { class: 'rt-btn primary', type: 'button', onclick: () => input.get() && save(input.get()) }, 'Speichern'),
                        mine ? el('button', {
                            class: 'rt-btn', type: 'button',
                            onclick: async () => { const r = await api('Items/' + itemId, 'DELETE'); toast('Bewertung entfernt', true); close(r); },
                        }, 'Entfernen') : null,
                        el('button', { class: 'rt-btn', type: 'button', onclick: later }, afterPlayback ? 'Später' : 'Abbrechen'))));
            document.body.append(overlay);
            document.addEventListener('keydown', onKey, true);
            setTimeout(input.focus, 50);
        });
    }

    /* ---------- Detailseite ---------- */

    const notRateable = new Set();
    let detailBusy = false;

    async function injectDetail(force) {
        if (!/^#\/details/i.test(location.hash) || detailBusy) return;
        const id = hashParam('id');
        const page = activePage();
        if (!id || !page || notRateable.has(id)) return;
        const existing = page.querySelector('.rt-detail') || document.querySelector('.rt-float');
        if (existing && existing.dataset.item === id && !force) return;

        detailBusy = true;
        try {
            const info = await api('Items/' + id);
            document.querySelectorAll('.rt-detail, .rt-float').forEach((n) => n.remove());
            if (!info.Rateable) { notRateable.add(id); return; }

            const box = el('div', { class: 'rt-detail', 'data-item': id },
                info.Count ? starsView(info.Average) : null,
                el('span', { class: 'rt-detail-text' },
                    info.Count ? `${fmt(info.Average)} · ${info.Count} ${info.Count === 1 ? 'Bewertung' : 'Bewertungen'}` : 'Noch nicht bewertet',
                    info.Mine ? ` · deine: ${fmt(info.Mine)}` : ''),
                el('button', {
                    class: 'rt-btn small', type: 'button',
                    title: info.By ? info.By.map((b) => `${b.UserName}: ${fmt(b.Stars)}`).join('\n') : null,
                    onclick: async (e) => {
                        e.stopPropagation();
                        const r = await openRateDialog(id, info.Name, info.Mine, false);
                        if (r) injectDetail(true);
                    },
                }, info.Mine ? '★ Ändern' : '★ Bewerten'));

            const anchor = page.querySelector('.itemMiscInfo-primary') || page.querySelector('.nameContainer') || page.querySelector('.detailPagePrimaryContainer');
            if (anchor) anchor.after(box);
            else { box.className = 'rt-detail rt-float'; document.body.append(box); }   // Fallback: schwebend unten rechts
        } catch (e) {
            console.warn('[Bewertungen]', e);
        } finally {
            detailBusy = false;
        }
    }

    /* ---------- Popup nach dem Schauen ---------- */

    async function onPlaybackStopped(report) {
        try {
            const s = await loadSettings();
            if (!s.PopupEnabled || !report.ItemId) return;
            const ac = client();
            const uid = ac.getCurrentUserId();
            const item = await ac.getItem(uid, report.ItemId);
            const done = (item.UserData && item.UserData.Played)
                || (item.RunTimeTicks && (report.PositionTicks || 0) >= item.RunTimeTicks * 0.9);
            if (!done) return;

            let targetId = null;
            if (item.Type === 'Movie') targetId = item.Id;
            else if (item.Type === 'Episode' && item.SeriesId) {
                const eps = await request('Shows/' + item.SeriesId + '/Episodes?userId=' + uid);
                const regular = (eps.Items || []).filter((e) => e.ParentIndexNumber !== 0);
                const last = regular[regular.length - 1];
                if (!last || last.Id !== item.Id) return;          // nur nach der letzten Folge
                targetId = item.SeriesId;
            }
            if (!targetId || dismissed().includes(targetId)) return;

            const info = await api('Items/' + targetId);
            if (!info.Rateable || info.Mine) return;
            await openRateDialog(targetId, info.Name, null, true);
            injectDetail(true);
        } catch (e) {
            console.warn('[Bewertungen] Popup', e);
        }
    }

    // Wiedergabe-Stopp-Meldungen von jellyfin-web mitlesen
    window.fetch = function (input, init) {
        try {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
            if (method === 'POST' && /\/Sessions\/Playing\/Stopped/i.test(url) && init && typeof init.body === 'string') {
                const report = JSON.parse(init.body);
                setTimeout(() => onPlaybackStopped(report), 1500);
            }
        } catch (e) { /* ignorieren */ }
        return origFetch(input, init);
    };

    /* ---------- Karten (Reihe + Liste) ---------- */

    function recCard(r) {
        return el('div', { class: 'rt-card', tabindex: '0', onclick: () => { closeOverlay(); openItem(r.Id); },
            onkeydown: (e) => { if (e.key === 'Enter') { closeOverlay(); openItem(r.Id); } } },
            el('div', { class: 'rt-card-img', style: `background-image:url("${imgUrl(r.Id, 360)}")` },
                el('span', { class: 'rt-badge' }, '★ ' + fmt(r.Average))),
            el('div', { class: 'rt-card-title' }, r.Name),
            el('div', { class: 'rt-card-meta' }, [r.Type, r.Year].filter(Boolean).join(' · ')));
    }

    function closeOverlay() { document.querySelectorAll('.rt-list-overlay').forEach((n) => n.remove()); }

    /* ---------- Reihe "Empfehlungen" zuoberst ---------- */

    let rowCache = { at: 0, data: null };
    let rowBusy = false;

    async function injectRow() {
        const page = activePage();
        if (!page || !(page.id === 'indexPage' || page.classList.contains('homePage'))) return;
        if (page.querySelector('.rt-row') || rowBusy) return;
        const container = page.querySelector('.homeSectionsContainer') || page.querySelector('.sections');
        if (!container) return;

        rowBusy = true;
        try {
            if (!rowCache.data || Date.now() - rowCache.at > 60000) {
                rowCache = { at: Date.now(), data: await api('Recommendations?limit=30') };
            }
            if (page.querySelector('.rt-row') || !rowCache.data.length) return;
            container.prepend(el('div', { class: 'verticalSection rt-row' },
                el('h2', { class: 'sectionTitle sectionTitle-cards padded-left' }, 'Empfehlungen'),
                el('div', { class: 'rt-scroller padded-left padded-right' }, rowCache.data.map(recCard))));
        } catch (e) {
            console.warn('[Bewertungen] Reihe', e);
        } finally {
            rowBusy = false;
        }
    }

    /* ---------- Kachel "Empfehlungen" + Listen-Fenster ---------- */

    async function openListOverlay() {
        if (document.querySelector('.rt-list-overlay')) return;
        const s = await loadSettings();
        const body = el('div', { class: 'rt-grid' }, el('div', { class: 'rt-meta' }, 'Lädt…'));
        const tabs = el('div', { class: 'rt-tabs' });
        const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey, true); };
        const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
        const overlay = el('div', { class: 'rt-overlay rt-list-overlay', onclick: (e) => { if (e.target === overlay) close(); } },
            el('div', { class: 'rt-dialog wide' },
                el('div', { class: 'rt-head row' }, 'Empfehlungen', el('button', { class: 'rt-x', type: 'button', onclick: close }, '✕')),
                tabs, body));
        document.body.append(overlay);
        document.addEventListener('keydown', onKey, true);

        async function showRecs() {
            const list = await api('Recommendations?limit=100');
            body.className = 'rt-grid';
            body.replaceChildren(...(list.length ? list.map(recCard)
                : [el('div', { class: 'rt-meta' }, 'Noch keine Empfehlungen – bewertet ein paar Filme!')]));
        }

        // Admins: alle bewerteten Titel, schlechteste zuerst, mit Grösse
        async function showCleanup() {
            const list = await api('Overview');
            const gb = (b) => b >= 1e12 ? (b / 1e12).toFixed(2) + ' TB' : (b / 1e9).toFixed(1) + ' GB';
            const limit = s.MinAverage;
            const bad = list.filter((x) => x.Average <= 2);
            body.className = 'rt-table';
            body.replaceChildren(
                el('div', { class: 'rt-meta' }, `${list.length} bewertete Titel · ${bad.length} mit ≤ 2 ★ (${gb(bad.reduce((a, x) => a + x.SizeBytes, 0))})`),
                ...list.map((x) => el('div', { class: 'rt-trow' + (x.Average <= 2 ? ' bad' : x.Average > limit ? ' good' : '') },
                    el('span', { class: 'rt-tavg' }, '★ ' + fmt(x.Average)),
                    el('span', { class: 'rt-tname', title: x.Path || '', onclick: () => { close(); openItem(x.Id); } },
                        x.Name, x.Year ? ` (${x.Year})` : '', el('span', { class: 'rt-meta' }, ' · ' + x.Type)),
                    el('span', { class: 'rt-meta' }, x.By.map((b) => `${b.UserName} ${fmt(b.Stars)}`).join(', ')),
                    el('span', { class: 'rt-tsize' }, x.SizeBytes ? gb(x.SizeBytes) : '–'))));
        }

        const mkTab = (label, fn, active) => el('button', {
            class: 'rt-tab' + (active ? ' active' : ''), type: 'button',
            onclick: (e) => { tabs.querySelectorAll('.rt-tab').forEach((t) => t.classList.remove('active')); e.currentTarget.classList.add('active'); fn().catch((err) => body.replaceChildren(el('div', { class: 'rt-meta' }, 'Fehler: ' + err.message))); },
        }, label);
        if (s.IsAdmin) tabs.append(mkTab('Empfehlungen', showRecs, true), mkTab('Aufräumen (schlechteste zuerst)', showCleanup));
        showRecs().catch((err) => body.replaceChildren(el('div', { class: 'rt-meta' }, 'Fehler: ' + err.message)));
    }

    function injectTile() {
        const page = activePage();
        if (!page || !(page.id === 'indexPage' || page.classList.contains('homePage'))) return;
        const first = page.querySelector('.itemsContainer .card[data-type="CollectionFolder"], .itemsContainer .card[data-type="UserView"]');
        if (!first || first.parentElement.querySelector('.rt-tile')) return;

        const tile = first.cloneNode(true);
        for (const n of [tile, ...tile.querySelectorAll('*')]) {
            for (const a of [...n.attributes]) if (a.name.startsWith('data-') || a.name === 'href') n.removeAttribute(a.name);
        }
        tile.classList.add('rt-tile');
        tile.querySelectorAll('.cardOverlayContainer, .cardIndicators').forEach((n) => n.remove());
        const img = tile.querySelector('.cardImageContainer');
        if (img) {
            img.classList.remove('lazy');
            img.removeAttribute('style');
            img.classList.add('rt-tile-img');
            img.replaceChildren(el('span', { class: 'rt-tile-text' }, 'Empfehlungen'));
        }
        const text = tile.querySelector('.cardText bdi') || tile.querySelector('.cardText');
        if (text) text.textContent = 'Empfehlungen';
        tile.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openListOverlay(); }, true);
        tile.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); openListOverlay(); } }, true);
        first.parentElement.append(tile);
    }

    /* ---------- Styles ---------- */

    document.head.append(el('style', {}, `
.rt-star{position:relative;display:inline-block;color:rgba(255,255,255,.25);line-height:1}
.rt-star-fill{position:absolute;left:0;top:0;overflow:hidden;color:#f5c518;white-space:nowrap}
.rt-star.big{font-size:2.6em;cursor:pointer;padding:0 .04em}
.rt-stars-view{font-size:1.15em;margin-right:.35em}
.rt-stars-input{display:inline-flex;outline:none;border-radius:8px;padding:.1em .2em}
.rt-stars-input:focus{box-shadow:0 0 0 2px #00a4dc}
.rt-input-wrap{text-align:center;margin:.6em 0}
.rt-value{opacity:.8;margin-top:.2em;font-size:1.1em}
.rt-detail{display:flex;align-items:center;flex-wrap:wrap;gap:.4em;margin:.7em 0}
.rt-detail-text{opacity:.85}
.rt-float{position:fixed;right:1.2em;bottom:1.2em;z-index:9999;background:rgba(20,20,22,.92);padding:.6em .9em;border-radius:10px;box-shadow:0 4px 20px rgba(0,0,0,.5);margin:0}
.rt-overlay{position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.75);display:flex;justify-content:center;align-items:flex-start;padding:8vh 1em;overflow:auto}
.rt-dialog{background:#1c1c1e;color:#eee;border-radius:12px;width:min(440px,100%);padding:1.3em 1.5em;box-shadow:0 10px 40px rgba(0,0,0,.6);text-align:center}
.rt-dialog.wide{width:min(980px,100%);text-align:left}
.rt-head{font-size:1.3em;font-weight:600;margin-bottom:.4em}
.rt-head.row{display:flex;justify-content:space-between;align-items:center}
.rt-x{background:none;border:0;color:#aaa;font-size:1.2em;cursor:pointer}
.rt-title{font-size:1.1em;opacity:.9}
.rt-hint{opacity:.5;font-size:.8em;margin-top:.3em}
.rt-actions{display:flex;gap:.5em;justify-content:center;margin-top:1em;flex-wrap:wrap}
.rt-btn{background:#333;color:#eee;border:0;border-radius:6px;padding:.55em 1.1em;cursor:pointer;font-size:.95em}
.rt-btn.small{padding:.35em .8em;font-size:.85em}
.rt-btn.primary{background:#00a4dc;color:#fff}
.rt-btn:focus{outline:2px solid #00a4dc}
.rt-toast{position:fixed;bottom:2em;left:50%;transform:translateX(-50%);z-index:100000;background:#444;color:#fff;padding:.8em 1.4em;border-radius:6px;box-shadow:0 4px 20px rgba(0,0,0,.5)}
.rt-toast.ok{background:#2e7d32}
.rt-scroller{display:flex;gap:1em;overflow-x:auto;padding-bottom:.6em;scroll-snap-type:x proximity}
.rt-card{flex:none;width:150px;cursor:pointer;scroll-snap-align:start;outline:none}
.rt-card:focus .rt-card-img,.rt-card:hover .rt-card-img{box-shadow:0 0 0 3px #00a4dc}
.rt-card-img{position:relative;width:100%;aspect-ratio:2/3;background:#2a2a2d center/cover no-repeat;border-radius:6px}
.rt-badge{position:absolute;top:.4em;right:.4em;background:rgba(0,0,0,.75);color:#f5c518;font-weight:700;font-size:.85em;padding:.15em .45em;border-radius:5px}
.rt-card-title{margin-top:.4em;font-size:.9em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rt-card-meta,.rt-meta{opacity:.6;font-size:.8em}
.rt-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:1em;margin-top:.8em}
.rt-grid .rt-card{width:auto}
.rt-tabs{display:flex;gap:.4em;margin:.4em 0 .6em}
.rt-tab{background:#2a2a2d;color:#ccc;border:0;border-radius:5px;padding:.45em .9em;cursor:pointer}
.rt-tab.active{background:#00a4dc;color:#fff}
.rt-table{margin-top:.6em}
.rt-trow{display:grid;grid-template-columns:4.2em 1fr auto 6em;gap:.8em;align-items:center;padding:.45em .3em;border-bottom:1px solid #2c2c2e}
.rt-trow.bad .rt-tavg{color:#ff6b6b}
.rt-trow.good .rt-tavg{color:#7bd17f}
.rt-tavg{font-weight:700;color:#f5c518}
.rt-tname{cursor:pointer}
.rt-tname:hover{text-decoration:underline}
.rt-tsize{text-align:right;opacity:.8}
.rt-tile-img{background:linear-gradient(135deg,#f5a623,#e5484d)!important;display:flex!important;align-items:center;justify-content:center}
.rt-tile-text{color:#fff;font-size:2.4em;font-weight:700;text-shadow:0 2px 8px rgba(0,0,0,.5)}
`));

    /* ---------- Hauptschleife ---------- */

    let t = null;
    async function tick() {
        if (!client()) return;
        let s;
        try { s = await loadSettings(); } catch (e) { return; }
        injectDetail(false);
        if (s.RowEnabled) injectRow();
        if (s.TileEnabled) injectTile();
    }
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(tick, 300); })
        .observe(document.body, { childList: true, subtree: true });
    window.addEventListener('hashchange', () => { clearTimeout(t); t = setTimeout(tick, 300); });
})();
