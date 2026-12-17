/* Tests de la logique et du stockage. Ouvrir tests/tests.html via un serveur local. */
(async function () {
  const C = self.Core;
  const results = [];
  const eq = (name, got, exp) => {
    const ok = JSON.stringify(got) === JSON.stringify(exp);
    results.push({ name, ok, detail: ok ? '' : 'obtenu ' + JSON.stringify(got) + ' / attendu ' + JSON.stringify(exp) });
  };
  const NB = ' '; // espace fine insécable (milliers)
  const NBE = ' €';

  // ---------- Montants ----------
  eq('formatEuros 123456', C.formatEuros(123456), '1' + NB + '234,56' + NBE);
  eq('formatEuros 0', C.formatEuros(0), '0,00' + NBE);
  eq('formatEuros 5', C.formatEuros(5), '0,05' + NBE);
  eq('formatEuros 1 000 000,00', C.formatEuros(100000000), '1' + NB + '000' + NB + '000,00' + NBE);
  eq('parseAmount "12,5"', C.parseAmount('12,5'), 1250);
  eq('parseAmount "12.50"', C.parseAmount('12.50'), 1250);
  eq('parseAmount "1 234,56 €"', C.parseAmount('1 234,56 €'), 123456);
  eq('parseAmount "0,1"+"0,2" sans erreur flottante', C.parseAmount('0,1') + C.parseAmount('0,2'), 30);
  eq('parseAmount "19,99" (piège flottant)', C.parseAmount('19,99'), 1999);
  eq('parseAmount "4,35"', C.parseAmount('4,35'), 435);
  eq('parseAmount invalide "abc"', C.parseAmount('abc'), null);
  eq('parseAmount trop de décimales', C.parseAmount('1,234'), null);
  eq('parseAmount ","', C.parseAmount(','), null);
  eq('centsToPlain', [C.centsToPlain(5), C.centsToPlain(123456), C.centsToPlain(100)], ['0,05', '1234,56', '1,00']);
  let s = ''; for (const k of ['0', '0', '1', '2', ',', '5', '0', '9']) s = C.keypadInput(s, k);
  eq('pavé : zéros de tête, 2 décimales max', s, '12,50');
  eq('pavé : virgule initiale', C.keypadInput('', ','), '0,');
  eq('pavé : double virgule ignorée', C.keypadInput('3,', ','), '3,');
  eq('pavé : retour arrière', C.keypadInput('12,5', 'back'), '12,');
  eq('pavé : limite 7 chiffres', C.keypadInput('1234567', '8'), '1234567');

  // ---------- Dates locales ----------
  eq('todayISO heure locale à 00:30', C.todayISO(new Date(2026, 0, 1, 0, 30)), '2026-01-01');
  eq('todayISO heure locale à 23:59', C.todayISO(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
  eq('formatDateFR', C.formatDateFR('2026-03-07'), '07/03/2026');
  eq('addMonths', [C.addMonths('2026-12', 1), C.addMonths('2026-01', -1), C.addMonths('2026-05', 14)], ['2027-01', '2025-12', '2027-07']);
  eq('daysInMonth fév. 2024/2026', [C.daysInMonth(2024, 2), C.daysInMonth(2026, 2)], [29, 28]);
  eq('weekStart (lundi) d’un jeudi', C.weekStart('2026-12-17'), '2026-12-14');
  eq('weekStart d’un dimanche', C.weekStart('2026-12-20'), '2026-12-14');
  eq('weekStart d’un lundi', C.weekStart('2026-12-14'), '2026-12-14');
  eq('weekStart à cheval sur deux mois', C.weekStart('2027-01-01'), '2026-12-28');
  eq('daysBetween (passage heure d’été)', C.daysBetween('2026-03-28', '2026-03-30'), 2);
  eq('dayLabel', [C.dayLabel('2026-12-17', '2026-12-17'), C.dayLabel('2026-12-16', '2026-12-17'), C.dayLabel('2026-12-14', '2026-12-17')], ["Aujourd'hui", 'Hier', 'Lundi 14/12/2026']);
  eq('monthLabel', C.monthLabel('2026-02'), 'Février 2026');

  // ---------- Récurrences ----------
  const rec = { id: 'r1', amount: 75000, categoryId: 'logement', note: 'Loyer', day: 31, active: true, nextMonth: '2026-01' };
  let r = C.dueOccurrences(rec, '2026-04-15');
  eq('jour 31 -> dernier jour du mois', r.expenses.map((e) => e.date), ['2026-01-31', '2026-02-28', '2026-03-31']);
  eq('pointeur avancé au mois non échu', r.nextMonth, '2026-04');
  eq('ids déterministes', r.expenses.map((e) => e.id), ['rec-r1-2026-01', 'rec-r1-2026-02', 'rec-r1-2026-03']);
  eq('relance immédiate : rien de neuf', C.dueOccurrences(Object.assign({}, rec, { nextMonth: r.nextMonth }), '2026-04-15').expenses.length, 0);
  eq('année bissextile : 29/02/2028', C.dueOccurrences(Object.assign({}, rec, { nextMonth: '2028-02' }), '2028-03-01').expenses.map((e) => e.date), ['2028-02-29']);
  eq('occurrence le jour même incluse', C.dueOccurrences(Object.assign({}, rec, { day: 15, nextMonth: '2026-04' }), '2026-04-15').expenses.length, 1);
  eq('en pause : rien', C.dueOccurrences(Object.assign({}, rec, { active: false }), '2026-04-15').expenses.length, 0);
  eq('firstMonthFor : jour pas encore passé', C.firstMonthFor('2026-12-17', 20), '2026-12');
  eq('firstMonthFor : jour déjà passé', C.firstMonthFor('2026-12-17', 5), '2027-01');
  eq('firstMonthFor : début le 31/01, jour 30 -> février', C.firstMonthFor('2026-01-31', 30), '2026-02');

  // ---------- Agrégats / budgets ----------
  const ex = [
    { id: 1, amount: 1000, categoryId: 'a', date: '2026-11-03' },
    { id: 2, amount: 3000, categoryId: 'a', date: '2026-12-01' },
    { id: 3, amount: 1000, categoryId: 'b', date: '2026-12-31' },
    { id: 4, amount: 333, categoryId: 'c', date: '2026-12-15' },
  ];
  eq('total du mois', C.sumCents(C.byMonth(ex, '2026-12')), 4333);
  eq('écart mois précédent', C.monthDiff(ex, '2026-12'), { cur: 4333, prev: 1000, diff: 3333, pct: 333.3 });
  eq('écart sans mois précédent', C.monthDiff(ex, '2026-11').pct, null);
  eq('répartition', C.breakdown(C.byMonth(ex, '2026-12')).map((b) => [b.categoryId, b.amount, b.pct]), [['a', 3000, 69.2], ['b', 1000, 23.1], ['c', 333, 7.7]]);
  eq('6 derniers mois', C.lastMonthsTotals(ex, '2026-12', 6).map((m) => m.month + ':' + m.amount).join(' '), '2026-07:0 2026-08:0 2026-09:0 2026-10:0 2026-11:1000 2026-12:4333');
  eq('budget 79 % ok', C.budgetStatus(7900, 10000).level, 'ok');
  eq('budget 80 % alerte', C.budgetStatus(8000, 10000).level, 'warn');
  eq('budget 100 % dépassé', C.budgetStatus(10000, 10000).level, 'over');
  eq('budget reste', C.budgetStatus(12550, 10000).remaining, -2550);
  eq('pas de budget', C.budgetStatus(100, null), null);
  eq('groupByDay trié desc', C.groupByDay(C.byMonth(ex, '2026-12')).map((g) => g.date + '=' + g.total), ['2026-12-31=1000', '2026-12-15=333', '2026-12-01=3000']);

  // ---------- CSV ----------
  const csv = C.toCSV([
    { amount: 123456, categoryId: 'a', date: '2026-12-05', note: 'Dîner; "chez Léa"' },
    { amount: 5, categoryId: 'b', date: '2026-01-02', note: '=1+1' },
  ], (id) => ({ a: 'Restos/sorties', b: 'Autre' }[id]));
  eq('CSV : BOM UTF-8', csv.charCodeAt(0), 0xfeff);
  eq('CSV : contenu', csv.slice(1).split('\r\n'), [
    'Date;Montant (€);Catégorie;Note',
    "02/01/2026;0,05;Autre;'=1+1",
    '05/12/2026;1234,56;Restos/sorties;"Dîner; ""chez Léa"""',
    '',
  ]);
  const bytes = new TextEncoder().encode(csv);
  eq('CSV : octets BOM EF BB BF', [bytes[0], bytes[1], bytes[2]], [0xef, 0xbb, 0xbf]);

  // ---------- Validation sauvegarde ----------
  eq('sauvegarde valide', C.validateBackup({ format: C.BACKUP_FORMAT, categories: [], expenses: [{ id: 'x', amount: 1, date: '2026-01-01' }], recurring: [] }), []);
  eq('fichier étranger refusé', C.validateBackup({ foo: 1 }).length, 1);
  eq('montant non entier refusé', C.validateBackup({ format: C.BACKUP_FORMAT, categories: [], expenses: [{ id: 'x', amount: 1.5, date: '2026-01-01' }], recurring: [] }).length, 1);

  // ---------- IndexedDB (base de test séparée) ----------
  try {
    await new Promise((res) => { const d = indexedDB.deleteDatabase(DB.DB_NAME); d.onsuccess = d.onerror = d.onblocked = res; });
    await DB.init();
    eq('IDB : 10 catégories par défaut', (await DB.getAll('categories')).length, 10);
    await DB.init();
    eq('IDB : init idempotent', (await DB.getAll('categories')).length, 10);
    await DB.put('recurring', { id: 'loyer', amount: 75000, categoryId: 'logement', note: 'Loyer', day: 31, active: true, nextMonth: '2026-09' });
    await DB.put('recurring', { id: 'netflix', amount: 1399, categoryId: 'abonnements', note: 'Netflix', day: 5, active: true, nextMonth: '2026-12' });
    // Deux ouvertures "simultanées" (deux onglets) : aucune duplication.
    const [n1, n2] = await Promise.all([DB.applyRecurring('2026-12-17'), DB.applyRecurring('2026-12-17')]);
    const n3 = await DB.applyRecurring('2026-12-17');
    const all = await DB.getAll('expenses');
    eq('IDB : récurrences après plusieurs semaines sans ouvrir', n1 + n2 + n3, 4);
    eq('IDB : dates générées', all.map((e) => e.date).sort(), ['2026-09-30', '2026-10-31', '2026-11-30', '2026-12-05']);
    eq('IDB : montants en centimes entiers', all.every((e) => Number.isInteger(e.amount)), true);
    // Suppression manuelle d'une occurrence : elle ne revient pas.
    await DB.del('expenses', 'rec-loyer-2026-10');
    eq('IDB : occurrence supprimée non recréée', await DB.applyRecurring('2026-12-20'), 0);
    eq('IDB : décembre loyer le 31', await DB.applyRecurring('2026-12-31'), 1);

    // Export / import
    await DB.setMeta('budgets', { total: 150000, byCat: { courses: 40000 } });
    const backup = await DB.exportAll();
    const json = JSON.parse(JSON.stringify(backup));
    eq('Export : valide', C.validateBackup(json), []);
    eq('Export : contenu', [json.expenses.length, json.categories.length, json.recurring.length, json.settings.budgets.total], [4, 10, 2, 150000]);
    await DB.put('expenses', { id: 'tmp', amount: 999, categoryId: 'autre', date: '2026-12-01' });
    await DB.replaceAll(json);
    const after = await DB.getAll('expenses');
    eq('Import : restauration exacte (dépense ajoutée entre-temps effacée)', after.map((e) => e.id).sort(), json.expenses.map((e) => e.id).sort());
    eq('Import : budgets restaurés', (await DB.getMeta('budgets')).byCat.courses, 40000);
    eq('Import : pointeurs de récurrence conservés (pas de doublon)', await DB.applyRecurring('2026-12-31'), 0);
    // Import invalide : transaction annulée, rien d'effacé
    let failed = false;
    try { await DB.replaceAll({ categories: [], expenses: [{ amount: 1 }], recurring: [] }); } catch (e) { failed = true; }
    eq('Import invalide : échec', failed, true);
    eq('Import invalide : données intactes', (await DB.getAll('expenses')).length, 4);
  } catch (e) {
    results.push({ name: 'IndexedDB', ok: false, detail: e && e.message });
  }

  const ko = results.filter((r) => !r.ok);
  document.getElementById('sum').innerHTML = '<span class="' + (ko.length ? 'ko' : 'ok') + '">' + (results.length - ko.length) + ' / ' + results.length + ' tests réussis</span>';
  document.getElementById('out').innerHTML = results.map((r) => '<li class="' + (r.ok ? 'ok' : 'ko') + '">' + (r.ok ? '✓ ' : '✗ ') + r.name.replace(/</g, '&lt;') + (r.detail ? ' — ' + r.detail.replace(/</g, '&lt;') : '') + '</li>').join('');
  self.__testResults = { total: results.length, failed: ko };
})();
