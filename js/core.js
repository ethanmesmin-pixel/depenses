/* Logique pure, sans accès au DOM ni à la base : testable isolément.
   Montants : centimes entiers. Dates : chaînes 'AAAA-MM-JJ' en heure locale. */
(function (root) {
  'use strict';

  // ---------- Montants ----------
  const euroFmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

  /** 123456 -> "1 234,56 €" (espaces insécables normalisées en espace fine insécable) */
  function formatEuros(cents) {
    return euroFmt.format((cents || 0) / 100).replace(/[  ]/g, ' ').replace(/ €/, ' €');
  }

  /** Montant signé pour les écarts : "+12,00 €" / "−3,50 €" */
  function formatDelta(cents) {
    if (cents === 0) return formatEuros(0);
    return (cents > 0 ? '+' : '−') + formatEuros(Math.abs(cents));
  }

  /** Centimes -> "1234,56" (sans séparateur de milliers, pour CSV/saisie) */
  function centsToPlain(cents) {
    const neg = cents < 0;
    const a = Math.abs(cents);
    return (neg ? '-' : '') + Math.floor(a / 100) + ',' + String(a % 100).padStart(2, '0');
  }

  /** "12,5" / "12.50" / "1 234,56" -> 1250 / 1250 / 123456 ; null si invalide. Sans flottants. */
  function parseAmount(str) {
    if (str == null) return null;
    const s = String(str).replace(/[\s  €]/g, '').replace('.', ',');
    const m = /^(\d{0,9})(?:,(\d{0,2}))?$/.exec(s);
    if (!m || (m[1] === '' && !m[2])) return null;
    const euros = parseInt(m[1] || '0', 10);
    const dec = (m[2] || '').padEnd(2, '0');
    return euros * 100 + parseInt(dec, 10);
  }

  /** Pavé numérique : applique une touche à la saisie en cours. */
  function keypadInput(current, key) {
    let s = current || '';
    if (key === 'back') return s.slice(0, -1);
    if (key === ',') {
      if (s.includes(',')) return s;
      return (s === '' ? '0' : s) + ',';
    }
    if (!/^\d$/.test(key)) return s;
    const [ent, dec] = s.split(',');
    if (dec !== undefined) {
      if (dec.length >= 2) return s;
      return s + key;
    }
    if (ent === '0') return key;           // pas de zéros de tête
    if (ent.length >= 7) return s;          // max 9 999 999 €
    return s + key;
  }

  // ---------- Dates (locales, jamais via toISOString) ----------
  const pad = (n) => String(n).padStart(2, '0');

  function toISODate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function todayISO(now) { return toISODate(now || new Date()); }
  function parseISODate(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function formatDateFR(s) { const [y, m, d] = s.split('-'); return d + '/' + m + '/' + y; }
  function monthKey(s) { return s.slice(0, 7); }               // 'AAAA-MM'
  function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); } // m : 1..12

  function addMonths(ym, n) {
    let [y, m] = ym.split('-').map(Number);
    const t = y * 12 + (m - 1) + n;
    return Math.floor(t / 12) + '-' + pad((t % 12) + 1);
  }

  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

  const MOIS_COURTS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

  function monthLabel(ym, short) {
    const [y, m] = ym.split('-').map(Number);
    if (short) return MOIS_COURTS[m - 1];
    const name = MOIS[m - 1];
    return name.charAt(0).toUpperCase() + name.slice(1) + ' ' + y;
  }

  function dayLabel(s, today) {
    if (s === today) return "Aujourd'hui";
    const t = parseISODate(today); t.setDate(t.getDate() - 1);
    if (s === toISODate(t)) return 'Hier';
    const d = parseISODate(s);
    return JOURS[d.getDay()].replace(/^./, (c) => c.toUpperCase()) + ' ' + formatDateFR(s);
  }

  /** Lundi de la semaine contenant la date (semaine commençant le lundi). */
  function weekStart(s) {
    const d = parseISODate(s);
    const offset = (d.getDay() + 6) % 7; // lundi = 0
    d.setDate(d.getDate() - offset);
    return toISODate(d);
  }

  // ---------- Récurrences ----------
  /** Date d'occurrence pour un mois donné ; si le jour n'existe pas, dernier jour du mois. */
  function occurrenceDate(ym, day) {
    const [y, m] = ym.split('-').map(Number);
    return ym + '-' + pad(Math.min(day, daysInMonth(y, m)));
  }

  /**
   * Calcule les dépenses à créer pour une récurrence, jusqu'à aujourd'hui inclus.
   * rec.nextMonth = premier mois pas encore généré ('AAAA-MM').
   * Renvoie { expenses, nextMonth } ; les id sont déterministes (aucun doublon possible).
   */
  function dueOccurrences(rec, today) {
    const out = [];
    let ym = rec.nextMonth;
    if (!rec.active || !ym) return { expenses: out, nextMonth: ym };
    let guard = 0;
    while (guard++ < 600) {
      const date = occurrenceDate(ym, rec.day);
      if (date > today) break;
      if (!rec.endMonth || ym <= rec.endMonth) {
        out.push({
          id: 'rec-' + rec.id + '-' + ym,
          amount: rec.amount,
          categoryId: rec.categoryId,
          note: rec.note || '',
          date,
          recurringId: rec.id,
          createdAt: Date.now(),
        });
      }
      ym = addMonths(ym, 1);
    }
    return { expenses: out, nextMonth: ym };
  }

  /** Premier mois à générer pour une nouvelle récurrence démarrant à startDate. */
  function firstMonthFor(startDate, day) {
    const ym = monthKey(startDate);
    return occurrenceDate(ym, day) >= startDate ? ym : addMonths(ym, 1);
  }

  // ---------- Agrégats ----------
  function sumCents(list) { return list.reduce((s, e) => s + e.amount, 0); }

  function byMonth(expenses, ym) { return expenses.filter((e) => e.date.startsWith(ym)); }

  function totalsByCategory(expenses) {
    const map = new Map();
    for (const e of expenses) map.set(e.categoryId, (map.get(e.categoryId) || 0) + e.amount);
    return map;
  }

  /** Répartition triée : [{categoryId, amount, pct}] ; pct arrondi à 0,1 près. */
  function breakdown(expenses) {
    const total = sumCents(expenses);
    return [...totalsByCategory(expenses)]
      .map(([categoryId, amount]) => ({ categoryId, amount, pct: total ? Math.round((amount * 1000) / total) / 10 : 0 }))
      .sort((a, b) => b.amount - a.amount);
  }

  /** Écart avec le mois précédent. pct = null si mois précédent à zéro. */
  function monthDiff(expenses, ym) {
    const cur = sumCents(byMonth(expenses, ym));
    const prev = sumCents(byMonth(expenses, addMonths(ym, -1)));
    return { cur, prev, diff: cur - prev, pct: prev ? Math.round(((cur - prev) * 1000) / prev) / 10 : null };
  }

  function lastMonthsTotals(expenses, ym, n) {
    const res = [];
    for (let i = n - 1; i >= 0; i--) {
      const k = addMonths(ym, -i);
      res.push({ month: k, amount: sumCents(byMonth(expenses, k)) });
    }
    return res;
  }

  /** Budget : statut 'ok' | 'warn' (>= 80 %) | 'over' (>= 100 %). */
  function budgetStatus(spent, budget) {
    if (!budget) return null;
    const ratio = spent / budget;
    return {
      spent, budget, remaining: budget - spent,
      pct: Math.round(ratio * 1000) / 10,
      level: ratio >= 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok',
    };
  }

  function groupByDay(expenses) {
    const map = new Map();
    const sorted = [...expenses].sort((a, b) => (a.date === b.date ? (b.createdAt || 0) - (a.createdAt || 0) : a.date < b.date ? 1 : -1));
    for (const e of sorted) {
      if (!map.has(e.date)) map.set(e.date, []);
      map.get(e.date).push(e);
    }
    return [...map].map(([date, items]) => ({ date, items, total: sumCents(items) }));
  }

  // ---------- Export CSV (Excel FR) ----------
  function csvCell(v) {
    let s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;              // pas de formule involontaire
    if (/[;"\r\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function toCSV(expenses, catName) {
    const rows = [['Date', 'Montant (€)', 'Catégorie', 'Note']];
    const sorted = [...expenses].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (const e of sorted) rows.push([formatDateFR(e.date), centsToPlain(e.amount), catName(e.categoryId), e.note || '']);
    // Les montants sont émis bruts (déjà sans caractère spécial) pour qu'Excel les lise comme nombres.
    return '﻿' + rows.map((r, i) => r.map((c, j) => (i > 0 && j === 1 ? c : csvCell(c))).join(';')).join('\r\n') + '\r\n';
  }

  // ---------- Sauvegarde JSON ----------
  const BACKUP_FORMAT = 'depenses-backup';

  function validateBackup(obj) {
    const errs = [];
    if (!obj || obj.format !== BACKUP_FORMAT) errs.push("Ce fichier n'est pas une sauvegarde de cette application.");
    else {
      if (!Array.isArray(obj.categories)) errs.push('Catégories manquantes.');
      if (!Array.isArray(obj.expenses)) errs.push('Dépenses manquantes.');
      if (!Array.isArray(obj.recurring)) errs.push('Récurrences manquantes.');
      for (const e of obj.expenses || []) {
        if (!Number.isInteger(e.amount) || !/^\d{4}-\d{2}-\d{2}$/.test(e.date) || e.id == null) { errs.push('Dépense invalide : ' + JSON.stringify(e).slice(0, 80)); break; }
      }
    }
    return errs;
  }

  function daysBetween(a, b) {
    return Math.round((parseISODate(b) - parseISODate(a)) / 86400000);
  }

  const api = {
    formatEuros, formatDelta, centsToPlain, parseAmount, keypadInput,
    toISODate, todayISO, parseISODate, formatDateFR, monthKey, daysInMonth, addMonths, monthLabel, dayLabel, weekStart,
    occurrenceDate, dueOccurrences, firstMonthFor,
    sumCents, byMonth, totalsByCategory, breakdown, monthDiff, lastMonthsTotals, budgetStatus, groupByDay,
    csvCell, toCSV, BACKUP_FORMAT, validateBackup, daysBetween,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Core = api;
})(typeof self !== 'undefined' ? self : this);
