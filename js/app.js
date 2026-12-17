/* Interface. Dépend de Core (logique pure) et DB (IndexedDB). */
(function () {
  'use strict';
  const C = self.Core;
  const DB = self.DB;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const euro0 = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

  const state = {
    view: 'saisie',
    today: C.todayISO(),
    expenses: [], categories: [], recurring: [],
    budgets: { total: null, byCat: {} },
    lastBackup: null, installedAt: null, backupSnooze: null,
    entry: { amount: '', categoryId: null, date: null, note: '' },
    hist: { month: C.todayISO().slice(0, 7), cat: '', q: '' },
    bilanMonth: C.todayISO().slice(0, 7),
    hiddenAt: 0,
  };

  // ---------- Accès aux catégories ----------
  const sortedCats = () => [...state.categories].sort((a, b) => a.order - b.order);
  const activeCats = () => sortedCats().filter((c) => !c.archived);
  const catById = (id) => state.categories.find((c) => c.id === id) || { id, name: 'Sans catégorie', emoji: '❔' };
  const curMonth = () => state.today.slice(0, 7);

  // ---------- Toast avec action (Annuler) ----------
  let toastTimer;
  function toast(msg, action, label) {
    const t = $('#toast');
    t.innerHTML = '<span>' + esc(msg) + '</span>' + (action ? '<button type="button">' + esc(label || 'Annuler') + '</button>' : '');
    t.classList.add('show');
    if (action) t.querySelector('button').onclick = async () => { hideToast(); await action(); };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 6000 : 2500);
  }
  function hideToast() { $('#toast').classList.remove('show'); }

  // ---------- Chargement ----------
  async function loadAll() {
    const [expenses, categories, recurring] = await Promise.all([DB.getAll('expenses'), DB.getAll('categories'), DB.getAll('recurring')]);
    state.expenses = expenses; state.categories = categories; state.recurring = recurring;
    state.budgets = await DB.getMeta('budgets', { total: null, byCat: {} });
    state.lastBackup = await DB.getMeta('lastBackup', null);
    state.installedAt = await DB.getMeta('installedAt', state.today);
    state.backupSnooze = await DB.getMeta('backupSnooze', null);
  }

  async function runRecurring() {
    const n = await DB.applyRecurring(state.today);
    if (n > 0) {
      state.expenses = await DB.getAll('expenses');
      state.recurring = await DB.getAll('recurring');
      toast(n === 1 ? '1 dépense récurrente ajoutée' : n + ' dépenses récurrentes ajoutées');
    }
    return n;
  }

  async function requestPersist() {
    try {
      if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
    } catch (e) { /* non bloquant */ }
  }

  function renderAll() {
    renderHeader(); renderEntry();
    if (state.view === 'historique') renderHistory();
    if (state.view === 'bilan') renderBilan();
    if (state.view === 'reglages') renderSettings();
  }

  // ---------- Navigation ----------
  function show(view) {
    state.view = view;
    document.body.dataset.view = view;
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    $$('.tabbar button').forEach((b) => b.setAttribute('aria-current', b.dataset.view === view ? 'page' : 'false'));
    hideToast();
    renderAll();
    $('#view-' + view).scrollTop = 0;
  }

  // =====================================================================
  // ÉCRAN 1 : SAISIE
  // =====================================================================
  function renderHeader() {
    const ym = curMonth();
    const monthTotal = C.sumCents(C.byMonth(state.expenses, ym));
    $('#mt-label').textContent = C.monthLabel(ym);
    $('#mt-amount').textContent = C.formatEuros(monthTotal);
    const ws = C.weekStart(state.today);
    const week = C.sumCents(state.expenses.filter((e) => e.date >= ws && e.date <= state.today));
    $('#wk-total').innerHTML = 'Cette semaine<br><strong>' + esc(C.formatEuros(week)) + '</strong>';

    // Rappel de sauvegarde (> 30 jours)
    const ref = state.lastBackup || state.installedAt || state.today;
    const age = C.daysBetween(ref, state.today);
    const snoozed = state.backupSnooze && C.daysBetween(state.backupSnooze, state.today) < 7;
    const showBanner = state.expenses.length > 0 && age > 30 && !snoozed;
    $('#backup-banner').hidden = !showBanner;
    if (showBanner) {
      $('#backup-banner-text').textContent = state.lastBackup
        ? '💾 Dernière sauvegarde il y a ' + age + ' jours. Touchez pour sauvegarder.'
        : '💾 Aucune sauvegarde encore. Touchez pour sauvegarder vos données.';
    }
  }

  function renderEntry() {
    const e = state.entry;
    $('#amount').textContent = e.amount || '0';
    $('#amount-wrap').classList.toggle('empty', !e.amount);
    $('#cat-grid').innerHTML = activeCats().map((c) =>
      '<button type="button" class="cat-btn" data-cat="' + esc(c.id) + '" aria-pressed="' + (c.id === e.categoryId) + '">' +
      '<span class="emo" aria-hidden="true">' + esc(c.emoji || '•') + '</span><span>' + esc(c.name).replace(/\//g, '/<wbr>') + '</span></button>').join('');
    const date = e.date || state.today;
    $('#date-label').textContent = date === state.today ? "Aujourd'hui" : C.dayLabel(date, state.today).replace(/^(\w+) /, (m) => m.slice(0, 3) + '. ');
    $('#date-chip').classList.toggle('custom', date !== state.today);
    $('#date-input').value = date;
    $('#date-input').max = state.today;
    if ($('#note-input').value !== e.note) $('#note-input').value = e.note;
    $('#save-btn').disabled = !canSave();
  }

  function canSave() {
    const a = C.parseAmount(state.entry.amount);
    return a > 0 && !!state.entry.categoryId && state.categories.some((c) => c.id === state.entry.categoryId);
  }

  function pressKey(key) {
    state.entry.amount = C.keypadInput(state.entry.amount, key);
    $('#amount').textContent = state.entry.amount || '0';
    $('#amount-wrap').classList.toggle('empty', !state.entry.amount);
    $('#save-btn').disabled = !canSave();
  }

  let saving = false;
  async function saveEntry() {
    if (!canSave() || saving) return;
    saving = true;
    try {
      const e = state.entry;
      const exp = {
        id: DB.uid(), amount: C.parseAmount(e.amount), categoryId: e.categoryId,
        date: e.date || state.today, note: e.note.trim(), createdAt: Date.now(),
      };
      await DB.put('expenses', exp);
      state.expenses.push(exp);
      // Formulaire vidé ; la date choisie est conservée pour enchaîner plusieurs dépenses du même jour.
      state.entry = { amount: '', categoryId: null, date: e.date, note: '' };
      renderHeader(); renderEntry();
      if (navigator.vibrate) navigator.vibrate(12);
      const cat = catById(exp.categoryId);
      toast(C.formatEuros(exp.amount) + ' · ' + cat.name + ' enregistré', async () => {
        await DB.del('expenses', exp.id);
        state.expenses = state.expenses.filter((x) => x.id !== exp.id);
        state.entry = { amount: C.centsToPlain(exp.amount).replace(/,00$/, ''), categoryId: exp.categoryId, date: exp.date === state.today ? null : exp.date, note: exp.note };
        renderAll();
        toast('Saisie annulée');
      });
      requestPersist();
    } catch (err) {
      toast("Erreur d'enregistrement : " + err.message);
    } finally { saving = false; }
  }

  function bindEntry() {
    $('#keypad').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) pressKey(b.dataset.key); });
    $('#cat-grid').addEventListener('click', (ev) => {
      const b = ev.target.closest('.cat-btn'); if (!b) return;
      state.entry.categoryId = state.entry.categoryId === b.dataset.cat ? null : b.dataset.cat;
      $$('.cat-btn').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.cat === state.entry.categoryId)));
      $('#save-btn').disabled = !canSave();
    });
    $('#date-input').addEventListener('change', (ev) => {
      const v = ev.target.value;
      state.entry.date = !v || v === state.today ? null : v;
      renderEntry();
    });
    $('#note-input').addEventListener('input', (ev) => { state.entry.note = ev.target.value; });
    $('#note-input').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.target.blur(); } });
    $('#save-btn').addEventListener('click', saveEntry);
    $('#backup-banner').addEventListener('click', () => show('reglages'));
    // Clavier physique (ordinateur)
    document.addEventListener('keydown', (ev) => {
      if (state.view !== 'saisie' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.target.matches('input, select, textarea') || $('#edit-dialog').open) return;
      if (/^\d$/.test(ev.key)) pressKey(ev.key);
      else if (ev.key === ',' || ev.key === '.') pressKey(',');
      else if (ev.key === 'Backspace') pressKey('back');
      else if (ev.key === 'Enter') saveEntry();
      else return;
      ev.preventDefault();
    });
  }

  // =====================================================================
  // ÉCRAN 2 : HISTORIQUE
  // =====================================================================
  function monthOptions() {
    const months = new Set(state.expenses.map((e) => e.date.slice(0, 7)));
    months.add(curMonth());
    return [...months].sort().reverse();
  }

  function renderHistory() {
    const h = state.hist;
    const ms = monthOptions();
    $('#h-month').innerHTML = '<option value="">Tous les mois</option>' +
      ms.map((m) => '<option value="' + m + '"' + (m === h.month ? ' selected' : '') + '>' + esc(C.monthLabel(m)) + '</option>').join('');
    if (!h.month) $('#h-month').value = '';
    $('#h-cat').innerHTML = '<option value="">Toutes catégories</option>' +
      sortedCats().map((c) => '<option value="' + esc(c.id) + '"' + (c.id === h.cat ? ' selected' : '') + '>' +
        esc((c.emoji ? c.emoji + ' ' : '') + c.name + (c.archived ? ' (archivée)' : '')) + '</option>').join('');

    let list = state.expenses;
    if (h.month) list = list.filter((e) => e.date.startsWith(h.month));
    if (h.cat) list = list.filter((e) => e.categoryId === h.cat);
    if (h.q.trim()) { const q = norm(h.q.trim()); list = list.filter((e) => norm(e.note).includes(q)); }

    $('#h-summary').textContent = list.length
      ? list.length + (list.length > 1 ? ' dépenses · ' : ' dépense · ') + C.formatEuros(C.sumCents(list))
      : '';
    if (!list.length) {
      $('#h-list').innerHTML = '<div class="empty-state">' + (state.expenses.length ? 'Aucune dépense ne correspond.' : 'Aucune dépense pour le moment.<br>Commencez par l’onglet Saisie.') + '</div>';
      return;
    }
    $('#h-list').innerHTML = C.groupByDay(list).map((g) =>
      '<div class="day"><div class="day-head"><span>' + esc(C.dayLabel(g.date, state.today)) + '</span><span>' + esc(C.formatEuros(g.total)) + '</span></div>' +
      '<div class="day-list">' + g.items.map((e) => {
        const c = catById(e.categoryId);
        return '<button type="button" class="exp" data-id="' + esc(e.id) + '"><span class="emo" aria-hidden="true">' + esc(c.emoji || '•') + '</span>' +
          '<span class="txt"><div class="cat">' + esc(c.name) + (e.recurringId ? ' <span class="muted small" title="Récurrente">↻</span>' : '') + '</div>' +
          (e.note ? '<div class="note">' + esc(e.note) + '</div>' : '') + '</span>' +
          '<span class="amt">' + esc(C.formatEuros(e.amount)) + '</span></button>';
      }).join('') + '</div></div>').join('');
  }

  function bindHistory() {
    $('#h-month').addEventListener('change', (e) => { state.hist.month = e.target.value; renderHistory(); });
    $('#h-cat').addEventListener('change', (e) => { state.hist.cat = e.target.value; renderHistory(); });
    $('#h-search').addEventListener('input', (e) => { state.hist.q = e.target.value; renderHistory(); });
    $('#h-list').addEventListener('click', (ev) => {
      const b = ev.target.closest('.exp'); if (!b) return;
      const exp = state.expenses.find((x) => x.id === b.dataset.id);
      if (exp) openEdit(exp);
    });
  }

  // ---------- Dialogue de modification ----------
  let editing = null;
  function openEdit(exp) {
    editing = exp;
    const cats = activeCats();
    if (!cats.some((c) => c.id === exp.categoryId)) cats.push(catById(exp.categoryId));
    $('#e-cat').innerHTML = cats.map((c) => '<option value="' + esc(c.id) + '">' + esc((c.emoji ? c.emoji + ' ' : '') + c.name) + '</option>').join('');
    $('#e-cat').value = exp.categoryId;
    $('#e-amount').value = C.centsToPlain(exp.amount);
    $('#e-date').value = exp.date;
    $('#e-note').value = exp.note || '';
    $('#e-error').hidden = true;
    $('#edit-dialog').showModal();
  }

  function replaceInState(exp) {
    const i = state.expenses.findIndex((x) => x.id === exp.id);
    if (i >= 0) state.expenses[i] = exp; else state.expenses.push(exp);
  }

  function bindEdit() {
    const dlg = $('#edit-dialog');
    $('#e-cancel').addEventListener('click', () => dlg.close());
    $('#edit-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const amount = C.parseAmount($('#e-amount').value);
      const date = $('#e-date').value;
      const err = !(amount > 0) ? 'Montant invalide (ex. 12,50).' : !/^\d{4}-\d{2}-\d{2}$/.test(date) ? 'Date invalide.' : '';
      if (err) { $('#e-error').textContent = err; $('#e-error').hidden = false; return; }
      const before = editing;
      const after = Object.assign({}, before, { amount, date, categoryId: $('#e-cat').value, note: $('#e-note').value.trim() });
      await DB.put('expenses', after);
      replaceInState(after);
      dlg.close(); renderAll();
      toast('Dépense modifiée', async () => { await DB.put('expenses', before); replaceInState(before); renderAll(); toast('Modification annulée'); });
    });
    $('#e-delete').addEventListener('click', async () => {
      const exp = editing;
      await DB.del('expenses', exp.id);
      state.expenses = state.expenses.filter((x) => x.id !== exp.id);
      dlg.close(); renderAll();
      toast('Dépense supprimée', async () => { await DB.put('expenses', exp); replaceInState(exp); renderAll(); toast('Dépense restaurée'); });
    });
  }

  // =====================================================================
  // ÉCRAN 3 : BILAN
  // =====================================================================
  function budgetBlock(st) {
    if (!st) return '';
    const lvl = st.level;
    const width = Math.min(100, st.pct);
    const rest = st.remaining >= 0 ? 'Reste ' + C.formatEuros(st.remaining) : 'Dépassé de ' + C.formatEuros(-st.remaining);
    return '<div class="bar ' + (lvl === 'ok' ? '' : lvl) + '" role="img" aria-label="' + st.pct + ' % du budget"><i style="width:' + width + '%"></i></div>' +
      '<div class="budget-line"><span>' + esc(C.formatEuros(st.spent)) + ' / ' + esc(C.formatEuros(st.budget)) + ' · <span class="lvl-' + lvl + '">' +
      String(st.pct).replace('.', ',') + ' %' + (lvl === 'over' ? ' ⚠️' : lvl === 'warn' ? ' ⚠' : '') + '</span></span><span class="lvl-' + lvl + '">' + esc(rest) + '</span></div>';
  }

  function renderBilan() {
    const ym = state.bilanMonth;
    const all = state.expenses;
    const monthExp = C.byMonth(all, ym);
    const d = C.monthDiff(all, ym);
    const prevLabel = C.monthLabel(C.addMonths(ym, -1)).split(' ')[0].toLowerCase();
    const maxMonth = [curMonth(), ...all.map((e) => e.date.slice(0, 7))].sort().pop();
    $('#b-month').textContent = C.monthLabel(ym);
    $('#b-next').disabled = ym >= maxMonth;

    let html = '';
    // Total + écart
    let delta;
    if (d.prev === 0 && d.cur === 0) delta = '<span class="muted">Aucune dépense</span>';
    else if (d.prev === 0) delta = '<span class="muted">Rien en ' + esc(prevLabel) + ' pour comparer</span>';
    else {
      const cls = d.diff > 0 ? 'delta-up' : d.diff < 0 ? 'delta-down' : 'muted';
      delta = '<span class="' + cls + '">' + (d.diff > 0 ? '▲ ' : d.diff < 0 ? '▼ ' : '') + esc(C.formatDelta(d.diff)) +
        ' (' + (d.pct > 0 ? '+' : '') + String(d.pct).replace('.', ',').replace('-', '−') + ' %)</span> <span class="muted">vs ' + esc(prevLabel) + '</span>';
    }
    const gst = C.budgetStatus(d.cur, state.budgets.total);
    html += '<div class="card' + (gst && gst.level !== 'ok' ? ' alert-' + gst.level : '') + '"><div class="muted small">Total du mois</div>' +
      '<div class="big-total">' + esc(C.formatEuros(d.cur)) + '</div><div class="small">' + delta + '</div>' +
      (gst ? '<div style="margin-top:10px"><div class="small muted">Budget global</div>' + budgetBlock(gst) + '</div>' : '') + '</div>';

    // Répartition par catégorie (+ budgets par catégorie)
    const brk = C.breakdown(monthExp);
    const byCat = state.budgets.byCat || {};
    for (const id of Object.keys(byCat)) {
      if (byCat[id] && !brk.some((b) => b.categoryId === id) && state.categories.some((c) => c.id === id && !c.archived)) brk.push({ categoryId: id, amount: 0, pct: 0 });
    }
    const maxAmt = Math.max(1, ...brk.map((b) => b.amount));
    html += '<div class="card"><h2>Par catégorie</h2>' + (brk.length ? brk.map((b) => {
      const c = catById(b.categoryId);
      const st = C.budgetStatus(b.amount, byCat[b.categoryId]);
      return '<div class="brk"><div class="brk-top"><span aria-hidden="true">' + esc(c.emoji || '•') + '</span><span class="name">' + esc(c.name) + '</span>' +
        '<span class="amt">' + esc(C.formatEuros(b.amount)) + '</span><span class="pct">' + String(b.pct).replace('.', ',') + ' %</span></div>' +
        (st ? budgetBlock(st) : '<div class="bar"><i style="width:' + (b.amount / maxAmt * 100) + '%"></i></div>') + '</div>';
    }).join('') : '<p class="muted small">Aucune dépense ce mois-ci.</p>') + '</div>';

    // Évolution 6 mois
    const six = C.lastMonthsTotals(all, ym, 6);
    const max6 = Math.max(1, ...six.map((m) => m.amount));
    html += '<div class="card"><h2>6 derniers mois</h2><div class="chart" role="img" aria-label="' +
      esc(six.map((m) => C.monthLabel(m.month) + ' : ' + C.formatEuros(m.amount)).join(', ')) + '">' +
      six.map((m) => '<div class="col' + (m.month === ym ? ' cur' : '') + '"><span class="val">' + esc(euro0.format(m.amount / 100)) + '</span>' +
        '<div class="b" style="height:' + (m.amount / max6 * 100 * 0.78) + '%"></div><span class="lbl">' + esc(C.monthLabel(m.month, true)) + '</span></div>').join('') +
      '</div>' + (() => {
        const used = six.filter((m) => m.amount);
        return used.length ? '<p class="muted small" style="margin:8px 0 0">Moyenne : ' + esc(C.formatEuros(Math.round(C.sumCents(used) / used.length))) +
          ' / mois' + (used.length < 6 ? ' (sur ' + used.length + ' mois avec dépenses)' : '') + '</p>' : '';
      })() + '</div>';

    if (!state.budgets.total && !Object.values(byCat).some(Boolean)) {
      html += '<p class="muted small" style="text-align:center">Astuce : définissez un budget mensuel dans Réglages.</p>';
    }
    $('#b-content').innerHTML = html;
  }

  function bindBilan() {
    $('#b-prev').addEventListener('click', () => { state.bilanMonth = C.addMonths(state.bilanMonth, -1); renderBilan(); });
    $('#b-next').addEventListener('click', () => { state.bilanMonth = C.addMonths(state.bilanMonth, 1); renderBilan(); });
    // Balayage horizontal pour changer de mois
    let x0 = null;
    const v = $('#view-bilan');
    v.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    v.addEventListener('touchend', (e) => {
      if (x0 == null) return;
      const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) < 70) return;
      if (dx > 0) $('#b-prev').click(); else if (!$('#b-next').disabled) $('#b-next').click();
    }, { passive: true });
  }

  // =====================================================================
  // RÉGLAGES
  // =====================================================================
  function renderSettings() {
    // Catégories
    const act = activeCats();
    $('#cat-list').innerHTML = act.map((c, i) =>
      '<li data-id="' + esc(c.id) + '"><input type="text" class="emoji-input" value="' + esc(c.emoji || '') + '" maxlength="4" aria-label="Emoji de ' + esc(c.name) + '" data-f="emoji">' +
      '<input type="text" class="name-input" value="' + esc(c.name) + '" maxlength="30" aria-label="Nom de la catégorie" data-f="name">' +
      '<button type="button" class="icon-btn" data-act="up" aria-label="Monter"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
      '<button type="button" class="icon-btn" data-act="down" aria-label="Descendre"' + (i === act.length - 1 ? ' disabled' : '') + '>↓</button>' +
      '<button type="button" class="icon-btn" data-act="archive" aria-label="Archiver ' + esc(c.name) + '" title="Archiver">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/></svg></button></li>').join('');
    const arch = sortedCats().filter((c) => c.archived);
    $('#archived-box').hidden = !arch.length;
    $('#cat-archived').innerHTML = arch.map((c) =>
      '<li data-id="' + esc(c.id) + '"><span class="grow">' + esc((c.emoji ? c.emoji + ' ' : '') + c.name) + '</span>' +
      '<button type="button" class="btn" data-act="restore">Restaurer</button></li>').join('');

    // Budgets
    const b = state.budgets;
    const val = (v) => (v ? C.centsToPlain(v) : '');
    $('#budget-form').innerHTML =
      '<div class="budget-row global"><label for="bud-total">Budget global</label><input type="text" inputmode="decimal" id="bud-total" data-cat="" placeholder="—" value="' + val(b.total) + '"></div>' +
      act.map((c) => '<div class="budget-row"><label for="bud-' + esc(c.id) + '">' + esc((c.emoji ? c.emoji + ' ' : '') + c.name) + '</label>' +
        '<input type="text" inputmode="decimal" id="bud-' + esc(c.id) + '" data-cat="' + esc(c.id) + '" placeholder="—" value="' + val((b.byCat || {})[c.id]) + '"></div>').join('');

    // Récurrences
    const recs = [...state.recurring].sort((a, z) => a.day - z.day);
    $('#rec-list').innerHTML = recs.length ? recs.map((r) => {
      const c = catById(r.categoryId);
      const next = r.active ? C.formatDateFR(C.occurrenceDate(r.nextMonth, r.day)) : null;
      return '<li data-id="' + esc(r.id) + '" class="' + (r.active ? '' : 'paused') + '"><div class="txt"><strong>' + esc(r.note || c.name) + '</strong> · ' + esc(C.formatEuros(r.amount)) +
        '<div class="muted small">' + esc((c.emoji || '') + ' ' + c.name) + ' · le ' + r.day + ' du mois' + (next ? ' · prochaine : ' + next : ' · en pause') + '</div></div>' +
        '<button type="button" class="btn" data-act="edit">Modifier</button>' +
        '<button type="button" class="btn" data-act="toggle">' + (r.active ? 'Pause' : 'Reprendre') + '</button>' +
        '<button type="button" class="icon-btn" data-act="delete" aria-label="Supprimer la récurrence">🗑</button></li>';
    }).join('') : '<li class="muted small">Aucune dépense récurrente.</li>';
    if (!$('#rec-id').value) fillRecForm(null);

    // Données
    $('#backup-info').textContent = state.lastBackup
      ? 'Dernière sauvegarde : ' + C.formatDateFR(state.lastBackup) + ' (il y a ' + C.daysBetween(state.lastBackup, state.today) + ' j).'
      : 'Aucune sauvegarde pour le moment. Gardez une copie hors du téléphone (iCloud Drive, Google Drive, e-mail à vous-même).';
    $('#backup-info').classList.toggle('error', !state.lastBackup || C.daysBetween(state.lastBackup, state.today) > 30);
    renderStorageInfo();
  }

  async function renderStorageInfo() {
    let s = 'Stockage : ';
    try {
      const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
      s += persisted ? 'persistant ✓ (le navigateur ne l’effacera pas)' : 'non garanti — installez l’app sur l’écran d’accueil et sauvegardez régulièrement';
    } catch (e) { s += 'inconnu'; }
    s += ' · ' + state.expenses.length + ' dépense' + (state.expenses.length > 1 ? 's' : '');
    $('#storage-info').textContent = s;
    let v = '';
    try { const keys = await caches.keys(); const k = keys.find((x) => x.startsWith('depenses-app-')); if (k) v = 'Version ' + k.replace('depenses-app-', ''); } catch (e) { /* */ }
    $('#version-info').textContent = v;
  }

  async function saveCategories(list) {
    await DB.putMany('categories', list);
    state.categories = await DB.getAll('categories');
    renderAll();
  }

  function fillRecForm(r) {
    const cats = activeCats();
    $('#rec-cat').innerHTML = cats.map((c) => '<option value="' + esc(c.id) + '">' + esc((c.emoji ? c.emoji + ' ' : '') + c.name) + '</option>').join('');
    $('#rec-day').innerHTML = Array.from({ length: 31 }, (_, i) => '<option value="' + (i + 1) + '">' + (i + 1) + '</option>').join('');
    $('#rec-id').value = r ? r.id : '';
    $('#rec-amount').value = r ? C.centsToPlain(r.amount) : '';
    if (r && !cats.some((c) => c.id === r.categoryId)) $('#rec-cat').insertAdjacentHTML('beforeend', '<option value="' + esc(r.categoryId) + '">' + esc(catById(r.categoryId).name) + '</option>');
    $('#rec-cat').value = r ? r.categoryId : (cats.find((c) => c.id === 'logement') || cats[0] || {}).id || '';
    $('#rec-day').value = String(r ? r.day : Number(state.today.slice(8)));
    $('#rec-note').value = r ? r.note || '' : '';
    $('#rec-start').value = state.today;
    $('#rec-start-field').hidden = !!r;
    $('#rec-cancel').hidden = !r;
    $('#rec-submit').textContent = r ? 'Enregistrer la modification' : 'Ajouter la récurrence';
  }

  function bindSettings() {
    // --- Catégories ---
    $('#cat-list').addEventListener('change', async (ev) => {
      const li = ev.target.closest('li'); const f = ev.target.dataset.f; if (!li || !f) return;
      const c = state.categories.find((x) => x.id === li.dataset.id);
      const v = ev.target.value.trim();
      if (f === 'name' && !v) { ev.target.value = c.name; return; }
      await saveCategories([Object.assign({}, c, { [f]: v })]);
      toast('Catégorie mise à jour');
    });
    $('#cat-list').addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-act]'); if (!b) return;
      const id = b.closest('li').dataset.id;
      const all = sortedCats();
      if (b.dataset.act === 'archive') {
        const c = all.find((x) => x.id === id);
        if (activeCats().length <= 1) { toast('Gardez au moins une catégorie active'); return; }
        await saveCategories([Object.assign({}, c, { archived: true })]);
        if (state.entry.categoryId === id) state.entry.categoryId = null;
        toast('« ' + c.name + ' » archivée', () => saveCategories([Object.assign({}, c, { archived: false })]));
        return;
      }
      // Réordonner parmi les actives, puis renuméroter toutes les catégories.
      const act = activeCats();
      const i = act.findIndex((x) => x.id === id);
      const j = b.dataset.act === 'up' ? i - 1 : i + 1;
      if (j < 0 || j >= act.length) return;
      [act[i], act[j]] = [act[j], act[i]];
      const ordered = act.concat(all.filter((x) => x.archived));
      await saveCategories(ordered.map((c, k) => Object.assign({}, c, { order: k })));
      const btn = $('#cat-list li[data-id="' + CSS.escape(id) + '"] button[data-act="' + b.dataset.act + '"]');
      if (btn && !btn.disabled) btn.focus();
    });
    $('#cat-archived').addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-act="restore"]'); if (!b) return;
      const c = state.categories.find((x) => x.id === b.closest('li').dataset.id);
      const maxOrder = Math.max(0, ...activeCats().map((x) => x.order));
      await saveCategories([Object.assign({}, c, { archived: false, order: maxOrder + 0.5 })]);
      toast('« ' + c.name + ' » restaurée');
    });
    $('#add-cat-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const name = $('#new-cat-name').value.trim(); if (!name) return;
      if (state.categories.some((c) => norm(c.name) === norm(name))) { toast('Cette catégorie existe déjà'); return; }
      const order = Math.max(-1, ...state.categories.map((c) => c.order)) + 1;
      await saveCategories([{ id: DB.uid(), name, emoji: $('#new-cat-emoji').value.trim() || '🏷️', order, archived: false }]);
      $('#new-cat-name').value = ''; $('#new-cat-emoji').value = '';
      toast('« ' + name + ' » ajoutée');
    });

    // --- Budgets ---
    $('#budget-form').addEventListener('change', async (ev) => {
      const inp = ev.target; if (!inp.matches('input')) return;
      const raw = inp.value.trim();
      const cents = raw === '' ? null : C.parseAmount(raw);
      if (raw !== '' && !(cents > 0)) { toast('Montant invalide'); inp.focus(); return; }
      const b = { total: state.budgets.total || null, byCat: Object.assign({}, state.budgets.byCat) };
      if (inp.dataset.cat) { if (cents) b.byCat[inp.dataset.cat] = cents; else delete b.byCat[inp.dataset.cat]; } else b.total = cents;
      await DB.setMeta('budgets', b);
      state.budgets = b;
      inp.value = cents ? C.centsToPlain(cents) : '';
      toast('Budget enregistré');
    });

    // --- Récurrences ---
    $('#rec-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const amount = C.parseAmount($('#rec-amount').value);
      if (!(amount > 0)) { toast('Montant invalide'); return; }
      const day = Number($('#rec-day').value);
      const id = $('#rec-id').value;
      const base = { amount, day, categoryId: $('#rec-cat').value, note: $('#rec-note').value.trim() };
      if (id) {
        const r = state.recurring.find((x) => x.id === id);
        await DB.put('recurring', Object.assign({}, r, base));
        toast('Récurrence modifiée (s’applique aux prochaines dépenses)');
      } else {
        const start = $('#rec-start').value || state.today;
        await DB.put('recurring', Object.assign({ id: DB.uid(), active: true, startDate: start, nextMonth: C.firstMonthFor(start, day), createdAt: Date.now() }, base));
      }
      $('#rec-id').value = '';
      state.recurring = await DB.getAll('recurring');
      const n = await runRecurring();
      if (!id && !n) toast('Récurrence ajoutée');
      renderAll();
    });
    $('#rec-cancel').addEventListener('click', () => { $('#rec-id').value = ''; fillRecForm(null); });
    $('#rec-list').addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-act]'); if (!b) return;
      const r = state.recurring.find((x) => x.id === b.closest('li').dataset.id);
      if (b.dataset.act === 'edit') { fillRecForm(r); $('#rec-amount').focus(); $('#rec-form').scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
      if (b.dataset.act === 'toggle') {
        const upd = Object.assign({}, r, { active: !r.active });
        // À la reprise, on ne rattrape pas les mois de pause.
        if (upd.active) { const first = C.firstMonthFor(state.today, r.day); if (first > upd.nextMonth) upd.nextMonth = first; }
        await DB.put('recurring', upd);
        state.recurring = await DB.getAll('recurring');
        await runRecurring();
        renderAll();
        return;
      }
      if (b.dataset.act === 'delete') {
        if (!confirm('Supprimer cette récurrence ? Les dépenses déjà ajoutées sont conservées.')) return;
        await DB.del('recurring', r.id);
        state.recurring = state.recurring.filter((x) => x.id !== r.id);
        if ($('#rec-id').value === r.id) $('#rec-id').value = '';
        renderAll();
        toast('Récurrence supprimée', async () => { await DB.put('recurring', r); state.recurring = await DB.getAll('recurring'); renderAll(); });
      }
    });

    // --- Données ---
    $('#btn-backup').addEventListener('click', async () => {
      const data = await DB.exportAll();
      const ok = await saveFile('sauvegarde-depenses-' + state.today + '.json', 'application/json', JSON.stringify(data, null, 1));
      if (ok) {
        await DB.setMeta('lastBackup', state.today);
        state.lastBackup = state.today;
        renderAll();
        toast('Sauvegarde créée (' + data.expenses.length + ' dépenses)');
      }
    });
    $('#btn-csv').addEventListener('click', async () => {
      if (!state.expenses.length) { toast('Aucune dépense à exporter'); return; }
      const csv = C.toCSV(state.expenses, (id) => catById(id).name);
      await saveFile('depenses-' + state.today + '.csv', 'text/csv;charset=utf-8', csv);
    });
    $('#restore-input').addEventListener('change', async (ev) => {
      const file = ev.target.files[0]; ev.target.value = '';
      if (!file) return;
      let data;
      try { data = JSON.parse(await file.text()); } catch (e) { alert('Fichier illisible : ce n’est pas un JSON valide.'); return; }
      const errs = C.validateBackup(data);
      if (errs.length) { alert('Restauration impossible :\n' + errs.join('\n')); return; }
      const when = data.exportedAt ? new Date(data.exportedAt).toLocaleDateString('fr-FR') : '?';
      const msg = 'Remplacer TOUTES les données actuelles (' + state.expenses.length + ' dépenses) par la sauvegarde du ' + when +
        ' (' + data.expenses.length + ' dépenses) ?\n\nLes données actuelles seront effacées. Conseil : faites d’abord une sauvegarde de l’état actuel.';
      if (!confirm(msg)) return;
      try {
        await DB.replaceAll(data);
        await loadAll();
        await runRecurring();
        state.entry = { amount: '', categoryId: null, date: null, note: '' };
        renderAll();
        toast('Données restaurées (' + data.expenses.length + ' dépenses)');
      } catch (e) { alert('Échec de la restauration, aucune donnée modifiée : ' + e.message); }
    });
  }

  /** Enregistre un fichier : feuille de partage sur mobile (Fichiers, Drive…), téléchargement sinon. */
  async function saveFile(name, type, content) {
    const blob = new Blob([content], { type });
    const coarse = matchMedia('(pointer: coarse)').matches;
    try {
      const file = new File([blob], name, { type });
      if (coarse && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
        return true;
      }
    } catch (e) {
      if (e.name === 'AbortError') return false; // partage annulé
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
  }

  // =====================================================================
  // Démarrage
  // =====================================================================
  async function onResume() {
    const t = C.todayISO();
    const away = Date.now() - state.hiddenAt;
    if (t !== state.today) {
      state.today = t;
      state.hist.month = t.slice(0, 7);
      state.bilanMonth = t.slice(0, 7);
    }
    if (away > 10 * 60 * 1000) state.entry.date = null; // retour à aujourd'hui après une absence
    await runRecurring();
    renderAll();
  }

  async function start() {
    $$('.tabbar button').forEach((b) => b.addEventListener('click', () => show(b.dataset.view)));
    bindEntry(); bindHistory(); bindEdit(); bindBilan(); bindSettings();
    try {
      await DB.init();
      await loadAll();
      await runRecurring();
    } catch (e) {
      document.body.insertAdjacentHTML('afterbegin', '<p class="error" style="padding:20px">Impossible d’ouvrir le stockage local : ' + esc(e.message) +
        '. En navigation privée, le stockage peut être désactivé.</p>');
      return;
    }
    renderAll();
    requestPersist();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') state.hiddenAt = Date.now(); else onResume();
    });
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) toast('Nouvelle version installée', () => location.reload(), 'Recharger');
    });
  }

  start();
  self.__app = { state, renderAll, loadAll, runRecurring }; // aide au débogage/tests
})();
