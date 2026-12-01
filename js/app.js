/* Smart Stock — 入出庫の記録と在庫集計（データはブラウザの localStorage に保存） */
(function () {
  'use strict';

  const KEY = 'smartstock.records.v1';
  const PERSON_KEY = 'smartstock.person';
  const LOW_STOCK = 3; // この数以下で「残りわずか」

  /* ---------- 保存まわり ---------- */
  function safeGet(key) {
    try { return localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }

  function seed() {
    const t = (d) => new Date(Date.now() - d * 86400000).toISOString().slice(0, 10);
    return [
      { type: 'in',  date: t(20), customer: '本社倉庫', maker: 'パナソニック', model: 'WTF4088', name: 'スイッチ', qty: 20, person: '山田' },
      { type: 'in',  date: t(18), customer: '本社倉庫', maker: '未来工業', model: 'SBP-1', name: 'スライドボックス', qty: 10, person: '山田' },
      { type: 'in',  date: t(15), customer: '大阪支社', maker: 'オムロン', model: 'G2R-1-S', name: 'リレー', qty: 5, person: '佐藤' },
      { type: 'out', date: t(10), customer: 'A工業 様', maker: 'パナソニック', model: 'WTF4088', name: 'スイッチ', qty: 6, person: '佐藤' },
      { type: 'out', date: t(7),  customer: 'Bビル 様', maker: 'オムロン', model: 'G2R-1-S', name: 'リレー', qty: 3, person: '山田' },
      { type: 'out', date: t(3),  customer: 'C邸 様',  maker: '未来工業', model: 'SBP-1', name: 'スライドボックス', qty: 10, person: '佐藤' },
    ].map((r, i) => ({ id: i + 1, createdAt: Date.now() - (20 - i) * 1000, ...r }));
  }

  function load() {
    const raw = safeGet(KEY);
    if (raw == null) {
      const data = seed();
      safeSet(KEY, JSON.stringify(data));
      return data;
    }
    try {
      const data = JSON.parse(raw);
      return Array.isArray(data) ? data : [];
    } catch (e) { return []; }
  }

  function save(records) {
    return safeSet(KEY, JSON.stringify(records));
  }

  function addRecord(rec) {
    const records = load();
    const id = records.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    records.push({ id, createdAt: Date.now(), ...rec });
    return save(records);
  }

  function deleteRecord(id) {
    return save(load().filter((r) => r.id !== id));
  }

  /* ---------- 集計 ---------- */
  const itemKey = (r) => [r.maker, r.model].map((s) => String(s).trim().toLowerCase()).join('\u0000');

  function inventory(records) {
    const map = new Map();
    records
      .slice()
      .sort((a, b) => (a.date + a.createdAt).localeCompare(b.date + b.createdAt))
      .forEach((r) => {
        const k = itemKey(r);
        const item = map.get(k) || { maker: r.maker, model: r.model, name: r.name, stock: 0, inQty: 0, outQty: 0, lastDate: '' };
        if (r.type === 'in') { item.stock += r.qty; item.inQty += r.qty; }
        else { item.stock -= r.qty; item.outQty += r.qty; }
        if (r.name) item.name = r.name;
        if (r.date > item.lastDate) item.lastDate = r.date;
        map.set(k, item);
      });
    return [...map.values()].sort((a, b) => a.maker.localeCompare(b.maker, 'ja') || a.model.localeCompare(b.model, 'ja'));
  }

  function stockStatus(n) {
    if (n <= 0) return { cls: 'is-out', label: '在庫切れ' };
    if (n <= LOW_STOCK) return { cls: 'is-low', label: '残りわずか' };
    return { cls: 'is-ok', label: '在庫あり' };
  }

  /* ---------- 小物 ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 10);
  };
  const fmtDate = (s) => (s ? s.replace(/-/g, '/') : '—');
  const norm = (s) => String(s ?? '').toLowerCase().normalize('NFKC');
  const matches = (q, fields) => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    const hay = norm(fields.join(' '));
    return words.every((w) => hay.includes(w));
  };

  function toast(message, kind = 'ok') {
    let el = $('.toast');
    if (!el) {
      el = document.createElement('div');
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.dataset.kind = kind;
    el.classList.add('is-shown');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('is-shown'), 2600);
  }

  function warnIfNoStorage() {
    if (!safeSet('smartstock.ping', '1')) {
      const n = document.createElement('p');
      n.className = 'notice';
      n.textContent = 'このブラウザではデータを保存できません（プライベートモードなど）。ページを閉じると入力内容は消えます。';
      $('main').prepend(n);
    }
  }

  /* ---------- 共通：ナビの現在地 ---------- */
  function markNav() {
    const page = document.body.dataset.page;
    document.querySelectorAll('.nav a').forEach((a) => {
      if (a.dataset.page === page) a.setAttribute('aria-current', 'page');
    });
  }

  /* ---------- 在庫一覧 ---------- */
  function pageIndex() {
    const q = $('#q');
    const filter = $('#filter');
    const body = $('#stock-body');
    const empty = $('#stock-empty');

    function render() {
      const records = load();
      const items = inventory(records);
      $('#sum-items').textContent = items.length;
      $('#sum-low').textContent = items.filter((i) => i.stock > 0 && i.stock <= LOW_STOCK).length;
      $('#sum-out').textContent = items.filter((i) => i.stock <= 0).length;
      $('#sum-qty').textContent = items.reduce((s, i) => s + Math.max(i.stock, 0), 0).toLocaleString();

      const f = filter.value;
      const rows = items.filter((i) => {
        if (f === 'low' && !(i.stock > 0 && i.stock <= LOW_STOCK)) return false;
        if (f === 'out' && i.stock > 0) return false;
        return matches(q.value, [i.maker, i.model, i.name]);
      });

      body.innerHTML = rows.map((i) => {
        const st = stockStatus(i.stock);
        const outLink = i.stock > 0
          ? `<a class="btn btn-sm btn-out" href="use.html?maker=${encodeURIComponent(i.maker)}&model=${encodeURIComponent(i.model)}">出庫</a>`
          : '';
        return `<tr class="${st.cls}">
          <td data-label="メーカー">${esc(i.maker)}</td>
          <td data-label="型番"><span class="mono">${esc(i.model)}</span></td>
          <td data-label="機器名">${esc(i.name) || '—'}</td>
          <td data-label="在庫数" class="num"><span><span class="stock">${i.stock.toLocaleString()}</span> <span class="badge">${st.label}</span></span></td>
          <td data-label="入庫 / 出庫" class="num muted">${i.inQty} / ${i.outQty}</td>
          <td data-label="最終更新">${fmtDate(i.lastDate)}</td>
          <td class="actions"><a class="btn btn-sm btn-ghost" href="add.html?maker=${encodeURIComponent(i.maker)}&model=${encodeURIComponent(i.model)}">入庫</a>${outLink}</td>
        </tr>`;
      }).join('');

      empty.hidden = rows.length > 0;
      empty.textContent = items.length === 0
        ? 'まだ在庫がありません。「入庫」から登録してください。'
        : '条件に合う品目がありません。';
    }

    q.addEventListener('input', render);
    filter.addEventListener('change', render);
    render();
  }

  /* ---------- 入庫・出庫フォーム共通 ---------- */
  function fillDatalists(records) {
    const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ja'));
    const set = (id, values) => {
      const dl = document.getElementById(id);
      if (dl) dl.innerHTML = values.map((v) => `<option value="${esc(v)}">`).join('');
    };
    set('dl-maker', uniq(records.map((r) => r.maker)));
    set('dl-model', uniq(records.map((r) => r.model)));
    set('dl-name', uniq(records.map((r) => r.name)));
    set('dl-customer', uniq(records.map((r) => r.customer)));
    set('dl-person', uniq(records.map((r) => r.person)));
  }

  function setupForm(type) {
    const form = $('#entry-form');
    const params = new URLSearchParams(location.search);
    const records = load();
    fillDatalists(records);

    form.date.value = today();
    form.person.value = safeGet(PERSON_KEY) || '';
    if (params.get('maker')) form.maker.value = params.get('maker');
    if (params.get('model')) form.model.value = params.get('model');

    const hint = $('#stock-hint');
    function findItem() {
      const k = itemKey({ maker: form.maker.value, model: form.model.value });
      return inventory(load()).find((i) => itemKey(i) === k);
    }
    function updateHint() {
      const item = findItem();
      if (item && !form.name.value) form.name.value = item.name || '';
      if (!form.maker.value.trim() || !form.model.value.trim()) {
        hint.textContent = '';
        hint.className = 'hint';
        return;
      }
      if (!item) {
        hint.textContent = type === 'in' ? '新しい品目として登録されます。' : 'この品目は在庫に登録されていません。';
        hint.className = type === 'in' ? 'hint' : 'hint is-error';
        return;
      }
      const st = stockStatus(item.stock);
      hint.textContent = `現在の在庫：${item.stock} 個（${st.label}）`;
      hint.className = `hint ${st.cls}`;
      if (type === 'out') form.qty.max = Math.max(item.stock, 0);
    }
    ['input', 'change'].forEach((ev) => {
      form.maker.addEventListener(ev, updateHint);
      form.model.addEventListener(ev, updateHint);
    });
    updateHint();

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const rec = {
        type,
        date: form.date.value,
        customer: form.customer.value.trim(),
        maker: form.maker.value.trim(),
        model: form.model.value.trim(),
        name: form.name.value.trim(),
        qty: parseInt(form.qty.value, 10),
        person: form.person.value.trim(),
      };
      if (!(rec.qty > 0)) { toast('個数は1以上で入力してください。', 'error'); form.qty.focus(); return; }

      if (type === 'out') {
        const item = findItem();
        if (!item) { toast('在庫にない品目は出庫できません。', 'error'); form.model.focus(); return; }
        if (rec.qty > item.stock) {
          toast(`在庫が足りません（現在 ${item.stock} 個）。`, 'error');
          form.qty.focus();
          return;
        }
        rec.maker = item.maker; rec.model = item.model; // 表記ゆれをそろえる
      } else {
        const item = findItem();
        if (item) { rec.maker = item.maker; rec.model = item.model; }
      }

      if (!addRecord(rec)) { toast('保存できませんでした。', 'error'); return; }
      safeSet(PERSON_KEY, rec.person);
      toast(`${rec.model} を ${rec.qty} 個${type === 'in' ? '入庫' : '出庫'}しました。`);

      // 次の入力に備えて、日付・入力者・客先は残す
      const keep = { date: form.date.value, person: form.person.value, customer: form.customer.value };
      form.reset();
      form.date.value = keep.date; form.person.value = keep.person; form.customer.value = keep.customer;
      fillDatalists(load());
      updateHint();
      form.maker.focus();
    });
  }

  /* ---------- 履歴 ---------- */
  function pageHistory() {
    const q = $('#q');
    const typeSel = $('#type');
    const from = $('#from');
    const to = $('#to');
    const body = $('#history-body');
    const empty = $('#history-empty');
    let current = [];

    function render() {
      current = load()
        .filter((r) => (typeSel.value === 'all' || r.type === typeSel.value)
          && (!from.value || r.date >= from.value)
          && (!to.value || r.date <= to.value)
          && matches(q.value, [r.customer, r.maker, r.model, r.name, r.person]))
        .sort((a, b) => (b.date + String(b.createdAt).padStart(15, '0')).localeCompare(a.date + String(a.createdAt).padStart(15, '0')));

      body.innerHTML = current.map((r) => `<tr>
          <td data-label="日付">${fmtDate(r.date)}</td>
          <td data-label="区分"><span class="tag tag-${r.type}">${r.type === 'in' ? '入庫' : '出庫'}</span></td>
          <td data-label="${r.type === 'in' ? '支社/客先' : '使用客先'}">${esc(r.customer)}</td>
          <td data-label="メーカー">${esc(r.maker)}</td>
          <td data-label="型番"><span class="mono">${esc(r.model)}</span></td>
          <td data-label="機器名">${esc(r.name) || '—'}</td>
          <td data-label="個数" class="num ${r.type === 'in' ? 'plus' : 'minus'}">${r.type === 'in' ? '+' : '−'}${r.qty}</td>
          <td data-label="入力者">${esc(r.person)}</td>
          <td class="actions"><button type="button" class="btn btn-sm btn-ghost btn-danger" data-del="${r.id}">削除</button></td>
        </tr>`).join('');

      empty.hidden = current.length > 0;
      $('#count').textContent = `${current.length} 件`;
    }

    body.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del]');
      if (!btn) return;
      const id = Number(btn.dataset.del);
      const rec = load().find((r) => r.id === id);
      if (!rec) return;
      if (rec.type === 'in') {
        const item = inventory(load()).find((i) => itemKey(i) === itemKey(rec));
        if (item && item.stock - rec.qty < 0) {
          toast('この入庫を消すと在庫がマイナスになるため削除できません。', 'error');
          return;
        }
      }
      if (!confirm(`${fmtDate(rec.date)} の${rec.type === 'in' ? '入庫' : '出庫'}（${rec.model} × ${rec.qty}）を削除しますか？`)) return;
      deleteRecord(id);
      toast('削除しました。');
      render();
    });

    $('#csv').addEventListener('click', () => {
      const head = ['日付', '区分', '客先', 'メーカー', '型番', '機器名', '個数', '入力者'];
      const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const lines = [head, ...current.map((r) => [r.date, r.type === 'in' ? '入庫' : '出庫', r.customer, r.maker, r.model, r.name, r.qty, r.person])]
        .map((row) => row.map(cell).join(','));
      const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `smartstock_履歴_${today()}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });

    [q, typeSel, from, to].forEach((el) => el.addEventListener('input', render));
    $('#clear').addEventListener('click', () => { q.value = ''; typeSel.value = 'all'; from.value = ''; to.value = ''; render(); });
    render();
  }

  /* ---------- 起動 ---------- */
  document.addEventListener('DOMContentLoaded', () => {
    markNav();
    warnIfNoStorage();
    const page = document.body.dataset.page;
    if (page === 'index') pageIndex();
    if (page === 'add') setupForm('in');
    if (page === 'use') setupForm('out');
    if (page === 'history') pageHistory();
  });
})();
